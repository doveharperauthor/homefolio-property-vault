// DovePress export engine — EPUB 3 + ebook PDF, all client-side.
// EPUB: built with JSZip, valid EPUB 3 structure.
// PDF and EPUB embed the selected open fonts shipped in public/fonts/.
// No bleed, no crop marks — ebook only.

import JSZip from 'jszip';
import { jsPDF } from 'jspdf';
import type { AppState, BookPart, Chapter, ThemeSettings, CoverImage } from './types';
import {
  withEffectiveFrontMatter,
  orderedMatter,
  seriesPage,
  activeSeries,
  sortSeriesBooks,
  type MatterPage,
} from './frontMatter';
import { FONT_FILES } from './fontCatalog';
import { DEFAULT_THEMES, resolveThemeId, resolveSubheadStyle, resolveHeadingImage } from './themes';
import { getFlourishSvg, renderFlourishToDataUrl } from './flourishes';
import { markdownToHtmlInline, parseInlineFormatting, extractInlineImageTokens, parseInlineImageToken, splitContentBlocks } from './markdownInline';
import { collectReferencedImageIds } from './imageReferences';
import { parseContentBlocks } from './narrativeBlocks';
import { plainTitle } from './chapterFormat';
import { isSceneBreakLine } from './chapterDetector';
import { getImageDataUrl, getImageRecord } from './imageStorage';

const IMAGE_EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

function sanitizeImageManifestId(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]/g, '-');
}

// Resolves a cover's displayable data: URL regardless of whether the binary
// lives in image storage (current shape) or still as an inline dataUrl
// (legacy / migration-failed fallback). Never throws — a missing/unreadable
// stored record simply falls back to any inline dataUrl, then to null.
async function resolveCoverDataUrl(cover: CoverImage | null): Promise<string | null> {
  if (!cover) return null;
  if (cover.imageId) {
    const resolved = await getImageDataUrl(cover.imageId);
    if (resolved) return resolved;
  }
  return cover.dataUrl ?? null;
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

export type TrimSize = '5x8' | '5.5x8.5' | '6x9';

export const TRIM_SIZES: Record<TrimSize, { label: string; wPt: number; hPt: number }> = {
  '5x8': { label: '5 × 8 in', wPt: 360, hPt: 576 },
  '5.5x8.5': { label: '5.5 × 8.5 in', wPt: 396, hPt: 612 },
  '6x9': { label: '6 × 9 in', wPt: 432, hPt: 648 },
};

export function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'book'
  );
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const URL_DETECT_RE = /https?:\/\/[^\s<>"']+/g;

function stripUrlTail(raw: string): { url: string; tail: string } {
  let url = raw;
  let tail = '';
  while (url.length > 0 && '.,;:!?)'.indexOf(url.charAt(url.length - 1)) !== -1) {
    tail = url.charAt(url.length - 1) + tail;
    url = url.slice(0, -1);
  }
  return { url, tail };
}

export function splitUrlSegments(text: string): Array<{ text: string; url: string | null }> {
  const out: Array<{ text: string; url: string | null }> = [];
  const push = (t: string, url: string | null) => {
    if (t) out.push({ text: t, url });
  };
  const re = new RegExp(URL_DETECT_RE.source, 'g');
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const raw = m[0];
    const { url, tail } = stripUrlTail(raw);
    if (!/^https?:\/\/\S+$/.test(url)) continue;
    push(text.slice(last, m.index), null);
    push(url, url);
    push(tail, null);
    last = m.index + raw.length;
  }
  push(text.slice(last), null);
  return out;
}

export function linkifyHtml(text: string): string {
  return splitUrlSegments(text)
    .map((s) =>
      s.url
        ? '<a href="' + escapeXml(s.url) + '">' + escapeXml(s.text) + '</a>'
        : escapeXml(s.text),
    )
    .join('');
}

/** Non-link matter text: bare-URL linkification + inline Markdown (unchanged path). */
function matterPlainInlineHtml(text: string): string {
  return splitUrlSegments(text)
    .map((s) =>
      s.url
        ? '<a href="' + escapeXml(s.url) + '">' + escapeXml(s.text) + '</a>'
        : markdownToHtmlInline(s.text),
    )
    .join('');
}

/** Inline Markdown for matter text; markdown links win over bare-URL splitting. */
function matterInlineHtml(text: string): string {
  const re = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
  const out: string[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    out.push(matterPlainInlineHtml(text.slice(last, m.index)));
    out.push('<a href="' + escapeXml(m[2]!) + '">' + markdownToHtmlInline(m[1]!) + '</a>');
    last = m.index + m[0].length;
  }
  out.push(matterPlainInlineHtml(text.slice(last)));
  return out.join('');
}

export function splitParagraphs(content: string): string[] {
  return content
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
}

export function isSceneBreak(paragraph: string): boolean {
  return isSceneBreakLine(paragraph);
}

interface CoverParts {
  mime: string;
  ext: string;
  base64: string;
}

import { logger } from './logger';
import {
  ERR_EXPORT_NO_CONTENT,
  ERR_EXPORT_MARGIN_OVERFLOW,
  ERR_EXPORT_FONT_UNAVAILABLE,
  ERR_EXPORT_NO_THEME,
  ERR_EXPORT_EPUB_FOLDER,
  ERR_EXPORT_SERIES,
} from './errors';

function parseCover(dataUrl: string): CoverParts | null {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(dataUrl);
  if (!m?.[1] || !m[2]) return null;
  const ext = m[1] === 'image/png' ? 'png' : m[1] === 'image/webp' ? 'webp' : 'jpg';
  return { mime: m[1], ext, base64: m[2] };
}

function base64ToUint8(base64: string): Uint8Array {
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function activeTheme(state: AppState): ThemeSettings {
  const resolvedId = resolveThemeId(state.activeThemeId);
  return (
    state.themes.find((t) => t.id === resolvedId) ??
    state.themes.find((t) => t.id === 'modern-minimal') ??
    state.themes[0] ??
    DEFAULT_THEMES.find((t) => t.id === 'modern-minimal') ??
    (() => { throw ERR_EXPORT_NO_THEME(); })()
  );
}

function bookTitle(state: AppState): string {
  return state.frontMatter.title?.trim() || 'Untitled';
}

function bookAuthor(state: AppState): string {
  return (
    state.frontMatter.penName?.trim() ||
    state.frontMatter.author?.trim() ||
    'Author'
  );
}

function sortedChapters(state: AppState): Chapter[] {
  return [...state.chapters].sort((a, b) => a.order - b.order);
}

/** A chapter belongs in a table of contents unless explicitly excluded. */
export function isTocChapter(chapter: Chapter): boolean {
  return chapter.includeInToc !== false;
}

// ---------------------------------------------------------------------------
// EPUB 3
// ---------------------------------------------------------------------------

function epubCss(theme: ThemeSettings, fontCss: string): string {
  const s2 = resolveSubheadStyle(theme, 2);
  const s3 = resolveSubheadStyle(theme, 3);
  return [
    fontCss,
    'body { font-family: "' + theme.bodyFont + '", serif; font-size: ' + theme.bodyFontSize + 'px; line-height: ' + theme.lineSpacing + '; color: ' + theme.textColor + '; }',
    'h1 { font-family: "' + theme.headingFont + '", serif; font-size: ' + theme.headingFontSize + 'px; text-align: ' + (theme.chapterHeadingStyle === 'left' ? 'left' : 'center') + '; line-height: 1.2; margin: 1.5em 0; }',
    '.chapter-number { font-family: "' + theme.headingFont + '", serif; font-size: ' + theme.headingFontSize * 0.55 + 'px; text-align: ' + (theme.chapterHeadingStyle === 'left' ? 'left' : 'center') + '; margin: 0 0 0.5em 0; letter-spacing: 0.15em; }',
    'p { margin: ' + (theme.paragraphIndent ? '0' : '0 0 0.9em 0') + '; text-indent: ' + (theme.paragraphIndent ? '1.5em' : '0') + '; }',
    'p.first { text-indent: 0; }',
    theme.dropCaps
      ? 'p.dropcap::first-letter { font-size: 3.2em; float: left; line-height: 0.85; padding-right: 0.1em; font-weight: bold; }'
      : '',
    theme.firstLineSmallCaps ? 'p.first::first-line { font-variant: small-caps; letter-spacing: 0.05em; }' : '',
    '.scene-break { text-align: center; margin: 1.5em 0; letter-spacing: 0.3em; opacity: 0.7; }',
    '.epigraph { text-align: center; font-style: italic; margin: 0 0 1em 0; text-indent: 0; }',
    '.subtitle { text-align: center; font-style: italic; margin: 0 0 1.5em 0; text-indent: 0; }',
    '.title-page { text-align: center; margin-top: 20%; }',
    '.title-page h1 { font-size: 2em; }',
    '.dedication { text-align: center; font-style: italic; margin-top: 30%; }',
    '.copyright { font-size: 0.85em; }',
    'pre.code { font-family: "Courier New", Courier, monospace; font-size: 0.85em; line-height: 1.35; white-space: pre-wrap; overflow-wrap: anywhere; text-align: left; text-indent: 0; margin: 1em 0; padding: 0.5em 0.8em; border: 1px solid currentColor; }',
    'figure { margin: 1.5em 0; text-align: center; }',
    'figure.fig-center { text-align: center; }',
    'figure.fig-left { float: left; margin: 0.5em 1.2em 0.5em 0; max-width: 45%; }',
    'figure.fig-right { float: right; margin: 0.5em 0 0.5em 1.2em; max-width: 45%; }',
    'figure.fig-full { width: 100%; margin: 2em 0; }',
    'figure img { max-width: 100%; height: auto; }',
    'figcaption { font-size: 0.8em; font-style: italic; margin-top: 0.4em; }',
    'figure.fig-scene { text-align: center; margin: 1.5em 0; }',
    'figure.fig-scene img { max-width: 160px; height: auto; }',
    'figure.chapter-banner { margin: 0 0 1em 0; text-align: center; }',
    'figure.chapter-banner-spot img { max-width: 140px; height: auto; }',
    'figure.chapter-banner-full img { width: 100%; max-height: 180px; object-fit: cover; }',
    '.image-missing { border: 1px solid currentColor; padding: 1em; text-align: center; font-style: italic; margin: 1.5em 0; }',
    'img.cover { max-width: 100%; max-height: 100%; }',
    '.halftitle { text-align: center; margin-top: 35vh; text-transform: uppercase; letter-spacing: 0.08em; }',
    '.halftitle h1 { font-size: 2em; }',
    '.part-page { break-before: always; page-break-before: always; text-align: center; margin-top: 30vh; }',
    '.part-roman { font-family: monospace; letter-spacing: 0.3em; text-transform: uppercase; margin: 0 0 1em 0; }',
    '.part-title { font-size: 1.8em; font-weight: bold; margin: 0 0 0.5em 0; }',
    '.part-subtitle { font-style: italic; margin: 0; }',
    'h2.subhead { font-family: "' + s2.fontFamily + '", serif; font-size: ' + String(Math.round((s2.sizePx / theme.bodyFontSize) * 10000) / 10000) + 'em; text-align: ' + s2.align + '; margin: 1.8em 0 0.6em 0; page-break-after: avoid; break-after: avoid;' + (s2.smallCaps ? ' font-variant: small-caps; letter-spacing: 0.05em;' : '') + ' }',
    'h3.subhead-3 { font-family: "' + s3.fontFamily + '", serif; font-size: ' + String(Math.round((s3.sizePx / theme.bodyFontSize) * 10000) / 10000) + 'em; font-style: italic; text-align: ' + s3.align + '; margin: 1.8em 0 0.6em 0; page-break-after: avoid; break-after: avoid;' + (s3.smallCaps ? ' font-variant: small-caps; letter-spacing: 0.05em;' : '') + ' }',
    theme.justifyText === false ? 'body, p { text-align: left !important; }' : '',
    // The blanket rule above also left-aligns centered items (it beats their
    // own rules via !important), so re-center them after it. The chapter
    // number keeps the theme's own alignment, not a fixed value.
    theme.justifyText === false
      ? '.scene-break, .title-page p, .dedication p, .epigraph, .epigraph p, .subtitle, .part-roman, .part-subtitle, .image-missing p { text-align: center !important; }'
      : '',
    theme.justifyText === false
      ? '.chapter-number { text-align: ' + (theme.chapterHeadingStyle === 'left' ? 'left' : 'center') + ' !important; }'
      : '',
    '.verse { margin: 1.5em 0; text-align: center; }',
    '.verse .stanza { display: inline-block; text-align: left; margin-bottom: 1em; text-indent: -1.5em; padding-left: 1.5em; }',
    'blockquote.letter { margin: 1.5em 1.5em; padding: 0.8em 1.2em; border-left: 2px solid #666; font-style: italic; }',
    '.chat-thread { margin: 1.5em auto; max-width: 90%; }',
    '.chat-bubble { margin: 0.4em 0; padding: 0.4em 0.8em; max-width: 75%; word-break: break-word; }',
    '.chat-in { float: left; clear: both; border: 1px solid #444; }',
    '.chat-out { float: right; clear: both; background: #eee; border: 1px solid #444; }',
    '.chat-thread::after { content: ""; display: table; clear: both; }',
    'blockquote.epigraph { margin: 1.5em 1.5em; padding-left: 1em; border-left: 2px solid #888; }',
    'blockquote.epigraph cite { display: block; text-align: right; margin-top: 0.5em; font-size: 0.85em; font-style: normal; }',
  ]
    .filter(Boolean)
    .join('\n');
}

export function chapterXhtml(
  chapter: Chapter,
  theme: ThemeSettings,
  index: number,
  images: Map<string, string | null> = new Map(),
  flourishHref: string | null = null,
): string {
  const lines = chapterHeadingLines(
    chapter.title,
    index + 1,
    theme.chapterNumberFormat ?? 'words-title',
  );
  const banner = resolveHeadingImage(chapter, theme);
  const bannerImgHref = banner ? images.get(banner.imageId) : null;
  const bannerHtml = banner && bannerImgHref
    ? '<figure class="chapter-banner chapter-banner-' + banner.width + '"><img src="' + bannerImgHref + '" alt="" /></figure>'
    : '';
  const numberLineHtml =
    lines.length === 2
      ? '<p class="chapter-number">' + escapeXml(lines[0] ?? chapter.title) + '</p>'
      : '';
  const titleLineHtml =
    '<h1>' + markdownToHtmlInline(lines.length === 2 ? (lines[1] ?? chapter.title) : (lines[0] ?? chapter.title)) + '</h1>';
  const placement = banner?.placement ?? 'above-number';
  let heading: string;
  if (!bannerImgHref) {
    heading = numberLineHtml + titleLineHtml;
  } else if (placement === 'above-number') {
    heading = bannerHtml + numberLineHtml + titleLineHtml;
  } else if (placement === 'below-title') {
    heading = numberLineHtml + titleLineHtml + bannerHtml;
  } else {
    // between-number-and-title: after the number <p> when there is one,
    // otherwise before the <h1> (same as above-number with 1 heading line).
    heading = lines.length === 2
      ? numberLineHtml + bannerHtml + titleLineHtml
      : bannerHtml + titleLineHtml;
  }
  const epi = chapter.epigraph
    ? '<p class="epigraph">' + markdownToHtmlInline(chapter.epigraph) + '</p>\n'
    : '';
  const sub = chapter.subtitle
    ? '<p class="subtitle">' + markdownToHtmlInline(chapter.subtitle) + '</p>\n'
    : '';
  const blocks = parseContentBlocks(chapter.content);
  let subheadCount = 0;
  let h3Count = 0;
  let textParaIndex = 0;
  const body = blocks
    .map((block) => {
      if (block.kind === 'scene-break') {
        if (theme.sceneBreakType === 'flourish' && flourishHref) {
          return '<figure class="fig-scene"><img src="' + flourishHref + '" alt="" /></figure>';
        }
        if (theme.sceneBreakType === 'image' && theme.sceneBreakImageId) {
          const sceneHref = images.get(theme.sceneBreakImageId);
          if (sceneHref) {
            return '<figure class="fig-scene"><img src="' + sceneHref + '" alt="" /></figure>';
          }
        }
        return '<p class="scene-break">' + escapeXml(theme.sceneBreakOrnament || block.text) + '</p>';
      }
      if (block.kind === 'image') {
        const imageToken = block.token;
        const href = images.get(imageToken.imageId);
        const escapedAlt = escapeXml(imageToken.altText || '');
        if (href) {
          const align = imageToken.alignment || 'center';
          const captionHtml = imageToken.caption
            ? '<figcaption>' + escapeXml(imageToken.caption) + '</figcaption>'
            : '';
          return '<figure class="fig-' + align + '"><img src="' + href + '" alt="' + escapedAlt + '" />' + captionHtml + '</figure>';
        }
        return '<div class="image-missing"><p>' + escapedAlt + '</p></div>';
      }
      if (block.kind === 'verse') {
        return (
          '<div class="verse">' +
          block.stanzas
            .map((stanza) => '<p class="stanza">' + stanza.map((line) => markdownToHtmlInline(line)).join('<br/>') + '</p>')
            .join('') +
          '</div>'
        );
      }
      if (block.kind === 'letter') {
        return (
          '<blockquote class="letter">' +
          block.paragraphs
            .map((para) => '<p>' + para.split('\n').map((line) => markdownToHtmlInline(line)).join('<br/>') + '</p>')
            .join('') +
          '</blockquote>'
        );
      }
      if (block.kind === 'chat') {
        return (
          '<div class="chat-thread">' +
          block.messages
            .map((m) => {
              const dir = m.sender === 'right' ? 'chat-out' : 'chat-in';
              return '<div class="chat-bubble ' + dir + '">' + markdownToHtmlInline(m.text) + '</div>';
            })
            .join('') +
          '</div>'
        );
      }
      if (block.kind === 'blockquote') {
        const quoteHtml = block.text.split('\n').map((line) => markdownToHtmlInline(line)).join('<br/>');
        const citeHtml = block.attribution ? '<cite>— ' + escapeXml(block.attribution) + '</cite>' : '';
        return '<blockquote class="epigraph"><p>' + quoteHtml + '</p>' + citeHtml + '</blockquote>';
      }
      // Code returns before textParaIndex advances, so it never takes the
      // 'first'/dropcap slot from the next real paragraph.
      if (block.kind === 'code') {
        return '<pre class="code">' + escapeXml(block.text) + '</pre>';
      }
      if (block.subhead) {
        if (block.subhead.level === 2) {
          subheadCount += 1;
          const anchor = 'ch' + (index + 1) + '-h' + subheadCount;
          return '<h2 class="subhead" id="' + anchor + '">' + markdownToHtmlInline(block.subhead.text) + '</h2>';
        }
        h3Count += 1;
        const anchor3 = 'ch' + (index + 1) + '-h3-' + h3Count;
        return '<h3 class="subhead-3" id="' + anchor3 + '">' + markdownToHtmlInline(block.subhead.text) + '</h3>';
      }
      const p = block.text;
      const isFirstText = textParaIndex === 0;
      textParaIndex += 1;
      const cls: string[] = [];
      if (isFirstText) cls.push('first');
      if (isFirstText && theme.dropCaps) cls.push('dropcap');
      return '<p' + (cls.length ? ' class="' + cls.join(' ') + '"' : '') + '>' + markdownToHtmlInline(p) + '</p>';
    })
    .join('\n');
  return (
    '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml"><head><title>' +
    escapeXml(chapter.title) +
    '</title><link rel="stylesheet" type="text/css" href="style.css"/></head>' +
    '<body>' +
    heading +
    '\n' +
    epi +
    sub +
    body +
    '\n</body></html>'
  );
}

export interface SubheadingEntry {
  text: string;
  anchor: string;
}

/**
 * `## ` subheads from a chapter's content blocks, in order, as plain text
 * with stable anchors. `### ` and deeper headings are ignored; a bare `## `
 * with no text creates no entry; links, bold/italic and inline code are
 * stripped to plain text (via plainTitle + backtick removal). Anchors match
 * what chapterXhtml renders, since both derive from parseContentBlocks.
 */
export function extractSubheadings(content: string, chapterIndex: number): SubheadingEntry[] {
  const entries: SubheadingEntry[] = [];
  let n = 0;
  for (const block of parseContentBlocks(content)) {
    if (block.kind !== 'paragraph' || block.subhead?.level !== 2) continue;
    n += 1;
    const text = plainTitle(block.subhead.text).replace(/`/g, '').trim();
    if (text) entries.push({ text, anchor: 'ch' + (chapterIndex + 1) + '-h' + n });
  }
  return entries;
}

/** Deterministic 6-hex-char hash (FNV-1a, 32-bit) for sanitised part ids. */
function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0').slice(0, 6);
}

/** File-safe part id for EPUB filenames: UUIDs pass through unchanged. */
export function sanitizePartId(id: string): string {
  const clean = id.replace(/[^a-zA-Z0-9_-]/g, '-');
  // Clean ids pass through exactly (UUIDs unchanged). When sanitisation
  // changes the id, append a hash of the RAW id so distinct raw ids can
  // never collide ('a.b' vs 'a-b'); an all-invalid id becomes 'part-<hash>',
  // never bare 'part'.
  if (clean === id) return clean;
  // No alphanumeric characters at all ('!!!' -> '---', '' -> ''): the id
  // carries no information, so fall back to 'part-<hash>'.
  if (!/[a-zA-Z0-9]/.test(clean)) return 'part-' + fnv1aHex(id);
  return clean + '-' + fnv1aHex(id);
}

export function partHref(partId: string): string {
  return 'part-' + sanitizePartId(partId) + '.xhtml';
}

/** Half-title page: the book title only, uppercase, no author or ornaments. */
export function halfTitleXhtml(title: string): string {
  return simpleXhtml(
    title,
    '<div class="halftitle"><h1>' + escapeXml(title) + '</h1></div>',
  );
}

/** Part divider page: PART {ROMAN} overline, title, optional subtitle. */
export function partXhtml(part: BookPart): string {
  const title = part.title.trim() || 'Untitled';
  const subtitle = (part.subtitle ?? '').trim();
  return simpleXhtml(
    'Part ' + toRoman(part.number),
    '<div class="part-page"><p class="part-roman">Part ' +
      escapeXml(toRoman(part.number)) +
      '</p><h1 class="part-title">' +
      escapeXml(title) +
      '</h1>' +
      (subtitle ? '<p class="part-subtitle">' + escapeXml(subtitle) + '</p>' : '') +
      '</div>',
  );
}

function simpleXhtml(title: string, bodyHtml: string): string {
  return (
    '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml"><head><title>' +
    escapeXml(title) +
    '</title><link rel="stylesheet" type="text/css" href="style.css"/></head>' +
    '<body>' +
    bodyHtml +
    '</body></html>'
  );
}

import { readingSequence } from './frontMatter';

export interface TocEntry {
  href: string;
  label: string;
  children?: TocEntry[];
}

function visualTocXhtml(title: string, entries: TocEntry[]): string {
  const renderList = (list: TocEntry[]): string =>
    '<ol>' +
    list
      .map(
        (e) =>
          '<li><a href="' +
          e.href +
          '">' +
          escapeXml(e.label) +
          '</a>' +
          (e.children && e.children.length > 0 ? renderList(e.children) : '') +
          '</li>',
      )
      .join('') +
    '</ol>';
  return simpleXhtml('Contents', '<h1>Contents</h1>' + renderList(entries));
}

export async function buildEpub(rawState: AppState, warnings?: string[]): Promise<Blob> {
  const epubStartedAt = Date.now();
  try {
  const state = withEffectiveFrontMatter(rawState);
  const matter = orderedMatter(state.frontMatter);
  const series = seriesPage(state);
  const backMatter = series ? [...matter.back, series] : matter.back;
  const theme = normalizeTheme(activeTheme(state));
  const title = bookTitle(state);
  const author = bookAuthor(state);
  const chapters = sortedChapters(state);
  const parts = [...(state.parts ?? [])].sort((a, b) => a.order - b.order);
  const includeHalfTitle = state.frontMatter.includeHalfTitle ?? false;
  // Empty book: no chapters AND no author-written custom matter pages.
  // Built-in front-matter text (dedication/copyright/about) alone does
  // not count — but a custom page (e.g. a newsletter back-matter page)
  // is real content and must still export.
  const hasCustomContent = (state.frontMatter.customFields ?? []).some((f) => f.value.trim() !== '');
  if (chapters.length === 0 && !hasCustomContent) throw ERR_EXPORT_NO_CONTENT();
  const resolvedCoverDataUrl = await resolveCoverDataUrl(state.cover);
  let cover = resolvedCoverDataUrl ? parseCover(resolvedCoverDataUrl) : null;
  if (cover) {
    try {
      base64ToUint8(cover.base64); // validate: atob throws on malformed Base64
    } catch (err) {
      logger.warn('EPUB', 'Cover image could not be decoded; exporting without a cover', { error: err instanceof Error ? err.message : String(err) });
      cover = null;
    }
  }
  const uuid = 'urn:uuid:' + crypto.randomUUID();
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');

  const zip = new JSZip();
  // mimetype must be first and uncompressed
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file(
    'META-INF/container.xml',
    '<?xml version="1.0" encoding="utf-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
  );

  const manifest: string[] = [
    '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
    '<item id="css" href="style.css" media-type="text/css"/>',
  ];
  const spine: string[] = [];
  if (cover) {
    manifest.push(
      '<item id="cover-img" href="cover.' + cover.ext + '" media-type="' + cover.mime + '" properties="cover-image"/>',
    );
    manifest.push('<item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>');
    spine.push('<itemref idref="cover"/>');
  }
  if (includeHalfTitle) {
    manifest.push('<item id="halftitle" href="halftitle.xhtml" media-type="application/xhtml+xml"/>');
    spine.push('<itemref idref="halftitle"/>');
  }
  manifest.push('<item id="titlepage" href="title.xhtml" media-type="application/xhtml+xml"/>');
  spine.push('<itemref idref="titlepage"/>');
  const matterFiles = [...matter.front, ...backMatter].map((p, i) => ({ page: p, id: 'matter' + i, href: 'matter-' + i + '.xhtml' }));
  const tocIncludeParts = theme.tocIncludeParts ?? true;
  const tocIncludeChapters = theme.tocIncludeChapters ?? true;
  const tocIncludeFrontMatter = theme.tocIncludeFrontMatter ?? true;
  const tocIncludeBackMatter = theme.tocIncludeBackMatter ?? true;
  const tocIncludeSubheadings = theme.tocIncludeSubheadings ?? false;
  // The visual Contents page exists only when the master switch is on AND
  // at least one granularity flag selects something.
  const tocOn =
    theme.includeVisualToc &&
    (tocIncludeParts || tocIncludeChapters || tocIncludeFrontMatter || tocIncludeBackMatter || tocIncludeSubheadings);
  const tocEntries: TocEntry[] = [];
  if (tocOn) {
    manifest.push('<item id="vtoc" href="toc.xhtml" media-type="application/xhtml+xml"/>');
    spine.push('<itemref idref="vtoc"/>');
  }
  tocEntries.push({ href: 'title.xhtml', label: plainTitle(title) });
  if (tocIncludeFrontMatter) {
    for (const m of matterFiles.slice(0, matter.front.length)) {
      tocEntries.push({ href: m.href, label: plainTitle(m.page.label) });
    }
  }
  const chapterEntry = (ch: Chapter, i: number): TocEntry => {
    const entry: TocEntry = {
      href: 'chapter-' + (i + 1) + '.xhtml',
      label: plainTitle(
        chapterHeadingLines(ch.title, i + 1, theme.chapterNumberFormat).join(' — '),
      ),
    };
    if (tocIncludeSubheadings) {
      const subs = extractSubheadings(ch.content, i);
      if (subs.length > 0) {
        entry.children = subs.map((s) => ({
          href: 'chapter-' + (i + 1) + '.xhtml#' + s.anchor,
          label: s.text,
        }));
      }
    }
    return entry;
  };
  // Nav/ncx nesting follows the shared linear stream (readingSequence): a chapter
  // nests under its EFFECTIVE part (the divider most recently emitted before it),
  // never its raw partId; standalone chapters stay top-level; zero-chapter parts
  // get a bare node at their stream position (children are attached lazily so
  // parts without nested chapters keep the bare format).
  let currentPartNode: TocEntry | null = null;
  for (const item of readingSequence(state)) {
    if (item.kind === 'part') {
      currentPartNode = null;
      if (!tocIncludeParts) continue;
      const part = parts.find((p) => p.id === item.part.id);
      if (!part) continue;
      const node: TocEntry = {
        href: partHref(part.id),
        label: 'Part ' + toRoman(part.number) + ': ' + plainTitle(part.title.trim() || 'Untitled'),
      };
      tocEntries.push(node);
      currentPartNode = node;
    } else if (item.kind === 'chapter') {
      const ch = item.chapter;
      const i = chapters.indexOf(ch);
      if (!tocIncludeChapters || !isTocChapter(ch)) continue;
      const entry = chapterEntry(ch, i);
      if (currentPartNode !== null && ch.partId !== null) {
        if (!currentPartNode.children) currentPartNode.children = [];
        currentPartNode.children.push(entry);
      } else {
        tocEntries.push(entry);
      }
    }
  }
  if (tocIncludeBackMatter) {
    for (const m of matterFiles.slice(matter.front.length)) {
      tocEntries.push({ href: m.href, label: plainTitle(m.page.label) });
    }
  }
  const pushMatter = (list: typeof matterFiles) =>
    list.forEach((m) => {
      manifest.push('<item id="' + m.id + '" href="' + m.href + '" media-type="application/xhtml+xml"/>');
      spine.push('<itemref idref="' + m.id + '"/>');
    });
  pushMatter(matterFiles.slice(0, matter.front.length));
  const emittedPartIds = new Set<string>();
  const pushPart = (part: BookPart) => {
    const href = partHref(part.id);
    const id = 'part-' + sanitizePartId(part.id);
    manifest.push('<item id="' + id + '" href="' + href + '" media-type="application/xhtml+xml"/>');
    spine.push('<itemref idref="' + id + '"/>');
    emittedPartIds.add(part.id);
  };
  // The middle of the spine is the shared linear part/chapter stream, so dividers
  // sit immediately before their first chapter and zero-chapter parts land in
  // their stream position (rule 3).
  for (const item of readingSequence(state)) {
    if (item.kind === 'part') {
      const part = parts.find((p) => p.id === item.part.id);
      if (!part || emittedPartIds.has(part.id)) continue;
      pushPart(part);
    } else if (item.kind === 'chapter') {
      const ch = item.chapter;
      const i = chapters.indexOf(ch);
      const id = 'ch' + (i + 1);
      manifest.push('<item id="' + id + '" href="chapter-' + (i + 1) + '.xhtml" media-type="application/xhtml+xml"/>');
      spine.push('<itemref idref="' + id + '"/>');
    }
  }
  pushMatter(matterFiles.slice(matter.front.length));

  // Harvest every image id referenced anywhere in the book so we can bundle
  // each stored binary exactly once; missing ids degrade to a placeholder at
  // render time rather than throwing. Binaries are collected here and written
  // into the OEBPS folder later (oebps does not exist yet at this point).
  const referencedImageIds = new Map<string, true>();
  for (const ch of chapters) {
    for (const tok of extractInlineImageTokens(ch.content)) {
      if (!referencedImageIds.has(tok.imageId)) referencedImageIds.set(tok.imageId, true);
    }
  }
  for (const m of matterFiles) {
    if (m.page.kind !== 'copyright' && m.page.kind !== 'dedication') {
      for (const tok of extractInlineImageTokens(m.page.value)) {
        if (!referencedImageIds.has(tok.imageId)) referencedImageIds.set(tok.imageId, true);
      }
    }
  }
  if (
    theme.sceneBreakType === 'image' &&
    theme.sceneBreakImageId &&
    chapters.some((ch) => splitContentBlocks(ch.content).some((b) => isSceneBreakLine(b)))
  ) {
    if (!referencedImageIds.has(theme.sceneBreakImageId)) referencedImageIds.set(theme.sceneBreakImageId, true);
  }
  for (const ch of chapters) {
    if (ch.headingImageId && !referencedImageIds.has(ch.headingImageId)) {
      referencedImageIds.set(ch.headingImageId, true);
    }
  }
  if (theme.chapterHeadingImageId && !referencedImageIds.has(theme.chapterHeadingImageId)) {
    referencedImageIds.set(theme.chapterHeadingImageId, true);
  }
  logger.info('EPUB', 'EPUB export started', { chapterCount: chapters.length, imageCount: referencedImageIds.size });

  const imageHrefs = new Map<string, string | null>();
  const harvestedImages = new Map<string, { href: string; data: ArrayBuffer }>();
  for (const id of referencedImageIds.keys()) {
    const record = await getImageRecord(id);
    if (!record) {
      imageHrefs.set(id, null);
      warnings?.push(
        'Image "' + id + '" could not be found, so a placeholder was drawn in its place.',
      );
      logger.warn('EPUB', 'Image missing; exported alt-text placeholder', { imageId: id, chapterIndex: chapters.findIndex((ch) => extractInlineImageTokens(ch.content).some((t) => t.imageId === id)) });
      continue;
    }
    const ext = IMAGE_EXT_BY_MIME[record.mimeType];
    if (!ext) {
      logger.warn('EPUB', 'Unsupported image mime type, skipping', { id, mimeType: record.mimeType });
      imageHrefs.set(id, null);
      warnings?.push(
        'Image "' + id + '" uses an unsupported format (' + record.mimeType + '), so a placeholder was drawn in its place.',
      );
      continue;
    }
    const href = 'images/' + id + '.' + ext;
    harvestedImages.set(id, { href, data: record.data });
    const sanitizedId = sanitizeImageManifestId(id);
    manifest.push('<item id="img-' + sanitizedId + '" href="' + href + '" media-type="' + record.mimeType + '"/>');
    imageHrefs.set(id, href);
  }

  const coreManifestCount = manifest.length;

  const opf =
    '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="bookid" version="3.0">\n' +
    '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">\n' +
    '<dc:identifier id="bookid">' + escapeXml(uuid) + '</dc:identifier>\n' +
    '<dc:title>' + escapeXml(title) + '</dc:title>\n' +
    '<dc:creator>' + escapeXml(author) + '</dc:creator>\n' +
    '<dc:language>en</dc:language>\n' +
    '<meta property="dcterms:modified">' + now + '</meta>\n' +
    '</metadata>\n<manifest>\n' + manifest.join('\n') + '\n</manifest>\n<spine toc="ncx">\n' + spine.join('\n') + '\n</spine>\n</package>';

  // Navigation TOC shares the tocEntries tree; when everything is toggled
  // off it falls back to a minimal valid nav (Title only).
  const navTree: TocEntry[] = tocOn
    ? tocEntries
    : [{ href: 'title.xhtml', label: plainTitle(title) }];
  const renderNavList = (list: TocEntry[]): string =>
    '<ol>' +
    list
      .map(
        (e) =>
          '<li><a href="' +
          e.href +
          '">' +
          escapeXml(e.label) +
          '</a>' +
          (e.children && e.children.length > 0 ? renderNavList(e.children) : '') +
          '</li>',
      )
      .join('') +
    '</ol>';
  const navPoints = renderNavList(navTree);
  const nav =
    '<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><h1>Contents</h1>\n' +
    navPoints +
    '\n</nav></body></html>';

  let ncxOrder = 0;
  let ncxMaxDepth = 1;
  const renderNcxList = (list: TocEntry[], depth: number): string => {
    ncxMaxDepth = Math.max(ncxMaxDepth, depth);
    return list
      .map((e) => {
        ncxOrder += 1;
        const id = 'np' + ncxOrder;
        const open =
          '<navPoint id="' +
          id +
          '" playOrder="' +
          ncxOrder +
          '"><navLabel><text>' +
          escapeXml(e.label) +
          '</text></navLabel><content src="' +
          e.href +
          '"/>';
        const children =
          e.children && e.children.length > 0 ? renderNcxList(e.children, depth + 1) : '';
        return open + children + '</navPoint>';
      })
      .join('\n');
  };
  const ncxPoints = renderNcxList(navTree, 1);
  const ncx =
    '<?xml version="1.0" encoding="utf-8"?>\n<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="' +
    escapeXml(uuid) +
    '"/><meta name="dtb:depth" content="' +
    ncxMaxDepth +
    '"/><meta name="dtb:totalPageCount" content="0"/><meta name="dtb:maxPageNumber" content="0"/></head><docTitle><text>' +
    escapeXml(title) +
    '</text></docTitle><navMap>\n' +
    ncxPoints +
    '\n</navMap></ncx>';

  const oebps = zip.folder('OEBPS');
  if (!oebps) throw ERR_EXPORT_EPUB_FOLDER();
  oebps.file('content.opf', opf);
  oebps.file('nav.xhtml', nav);
  oebps.file('toc.ncx', ncx);
  const fontCss: string[] = [];
  for (const family of new Set([theme.bodyFont, theme.headingFont, theme.subheadFont].filter((f): f is string => !!f))) {
    if (isCustomFont(family)) {
      // Imported families live in IndexedDB, not in /fonts/ — bundle the stored bytes.
      const records = await loadCustomFontsByFamily(family);
      if (records.length === 0) throw ERR_EXPORT_FONT_UNAVAILABLE(family, 'normal', 'IndexedDB');
      for (const record of records) {
        oebps.file('fonts/' + record.fileName, record.data);
        const weight = record.style === 'bold' || record.style === 'bolditalic' ? 700 : 400;
        const faceStyle = record.style === 'italic' || record.style === 'bolditalic' ? 'italic' : 'normal';
        fontCss.push(`@font-face { font-family: "${family}"; src: url("fonts/${record.fileName}"); font-weight: ${weight}; font-style: ${faceStyle}; }`);
        manifest.push(`<item id="font-${record.fileName.replace(/\./g, '-')}" href="fonts/${record.fileName}" media-type="${epubFontMime(record.format)}"/>`);
      }
      continue;
    }
    const files = FONT_FILES[family];
    if (!files) throw ERR_EXPORT_FONT_UNAVAILABLE(family, 'normal', '/fonts/' + family);
    for (const [style, file] of Object.entries(files)) {
      const response = await fetch('/fonts/' + file);
      if (!response.ok) throw ERR_EXPORT_FONT_UNAVAILABLE(family, style, '/fonts/' + file);
      oebps.file('fonts/' + file, await response.arrayBuffer());
      fontCss.push(`@font-face { font-family: "${family}"; src: url("fonts/${file}"); font-weight: ${style === 'bold' ? 700 : 400}; font-style: ${style === 'italic' ? 'italic' : 'normal'}; }`);
      manifest.push(`<item id="font-${file.replace(/\./g, '-')}" href="fonts/${file}" media-type="font/ttf"/>`);
    }
  }
  const hasSceneBreak = chapters.some((ch) =>
    splitContentBlocks(ch.content).some((b) => isSceneBreakLine(b)),
  );
  let flourishHref: string | null = null;
  if (theme.sceneBreakType === 'flourish' && hasSceneBreak) {
    const svg = getFlourishSvg(theme.sceneBreakFlourishId ?? '', { width: 160, height: 24 });
    if (svg) {
      const coloredSvg = svg.replace(/currentColor/g, theme.textColor);
      oebps.file('images/flourish.svg', coloredSvg);
      manifest.push('<item id="img-flourish" href="images/flourish.svg" media-type="image/svg+xml"/>');
      flourishHref = 'images/flourish.svg';
    }
  }
  oebps.file('content.opf', opf.replace('</manifest>', manifest.slice(coreManifestCount).join('\n') + '</manifest>'));
  oebps.file('style.css', epubCss(theme, fontCss.join('\n')));
  for (const { href, data } of harvestedImages.values()) {
    oebps.file(href, data);
  }
  if (cover) {
    oebps.file('cover.' + cover.ext, base64ToUint8(cover.base64));
    oebps.file(
      'cover.xhtml',
      simpleXhtml(
        'Cover',
        '<div style="text-align:center;"><img class="cover" src="cover.' + cover.ext + '" alt="Cover"/></div>',
      ),
    );
  }
  oebps.file(
    'title.xhtml',
    simpleXhtml(
      title,
      '<div class="title-page"><h1>' + escapeXml(title) + '</h1><p>' + escapeXml(author) + '</p></div>',
    ),
  );
  if (includeHalfTitle) oebps.file('halftitle.xhtml', halfTitleXhtml(title));
  for (const part of parts) oebps.file(partHref(part.id), partXhtml(part));
  for (const m of matterFiles) oebps.file(m.href, matterXhtml(m.page, imageHrefs));
  if (tocOn) oebps.file('toc.xhtml', visualTocXhtml(title, tocEntries));
  chapters.forEach((ch, i) => {
    oebps.file('chapter-' + (i + 1) + '.xhtml', chapterXhtml(ch, theme, i, imageHrefs, flourishHref));
  });

  const blob = await zip.generateAsync({ type: 'blob', mimeType: 'application/epub+zip' });
  logger.info('EPUB', 'EPUB export completed', {
    imagesEmbedded: harvestedImages.size,
    imagesMissing: [...imageHrefs.values()].filter((h) => h === null).length,
    bytes: blob.size,
    durationMs: Date.now() - epubStartedAt,
  });
  return blob;
  } catch (err) {
    logger.error('EPUB', 'EPUB export failed', err instanceof Error ? err : new Error(String(err)), { stage: 'build' });
    throw err;
  }
}

function matterXhtml(p: MatterPage, images: Map<string, string | null> = new Map()): string {
  if (p.kind === 'copyright') return simpleXhtml('Copyright', '<div class="copyright"><p>' + matterInlineHtml(p.value) + '</p></div>');
  if (p.kind === 'dedication') return simpleXhtml('Dedication', '<div class="dedication"><p>' + matterInlineHtml(p.value) + '</p></div>');
  return simpleXhtml(
    p.label || 'Note',
    '<div class="copyright">' + (p.label ? '<h2>' + escapeXml(p.label) + '</h2>' : '') +
      p.value
        .split(/\n+/)
        .map((l) => {
          const trimmed = l.trim();
          const imageToken = parseInlineImageToken(trimmed);
          if (imageToken) {
            const href = images.get(imageToken.imageId);
            const escapedAlt = escapeXml(imageToken.altText || '');
            if (href) {
              const align = imageToken.alignment || 'center';
              const captionHtml = imageToken.caption
                ? '<figcaption>' + escapeXml(imageToken.caption) + '</figcaption>'
                : '';
              return '<figure class="fig-' + align + '"><img src="' + href + '" alt="' + escapedAlt + '" />' + captionHtml + '</figure>';
            }
            return '<div class="image-missing"><p>' + escapedAlt + '</p></div>';
          }
          return '<p>' + matterInlineHtml(l) + '</p>';
        })
        .join('') + '</div>',
  );
}

type LinkSegment = { text: string; url?: string; isUrl?: boolean; kind?: string };

function segmentUrl(seg: LinkSegment): string | undefined {
  if (seg.url) return seg.url;
  if (seg.isUrl || seg.kind === 'url') return seg.text;
  return undefined;
}

export interface ResolvedPdfImage {
  dataUrl: string;
  format: 'JPEG' | 'PNG' | 'WEBP';
  widthPt: number;
  heightPt: number;
}

export interface StyledParagraphOptions {
  x: number;            // left margin (text starts here)
  y: number;            // start y
  maxWidth: number;     // full text width
  lineHeight: number;   // one lineH per line, from body size and theme.lineSpacing
  pageH: number;
  margin: number;       // top/bottom margin; new page starts at y = margin
  bodyFont: string;     // jsPDF font family name for body text
  bodySize: number;
  dropCaps: boolean;
  firstLineSmallCaps: boolean;
  paragraphIndent: boolean;
  sceneBreakOrnament: string;
  justify?: boolean;    // full justification of non-final lines (default true)
  subhead?: { font: string; h2Size: number; align: 'left' | 'center'; smallCaps: boolean } | undefined; // h2Size in pt
  finishPage: () => void;
  newPage: () => void;
  images?: Map<string, ResolvedPdfImage | null>;
  sceneBreakImageId?: string;
  sceneBreakFlourish?: { dataUrl: string } | undefined;
}

interface StyledToken { text: string; style: string; url?: string }

/**
 * Shared word-by-word styled layout: inline bold/italic, links, first-line
 * indent, drop caps with wrap-around, small-caps first line, scene breaks.
 * Owns first-paragraph state internally. Returns y just past the last line.
 */
export function renderStyledParagraphs(
  doc: jsPDF,
  content: string,
  opts: StyledParagraphOptions,
): number {
  const { x, maxWidth, pageH, margin, bodyFont, bodySize } = opts;
  const lh = Math.max(opts.lineHeight, 0.01);
  const urlHint = /(https?:\/\/|www\.)\S/i;
  let y = opts.y;

  // Always measure with the token's own style + body size active.
  const widthOf = (style: string, text: string): number => {
    if (style === 'code') doc.setFont('courier', 'normal');
    else doc.setFont(bodyFont, style);
    doc.setFontSize(bodySize);
    return doc.getTextWidth(text);
  };
  const naturalSpaceWidth = widthOf('normal', ' ');
  const breakPage = () => { opts.finishPage(); opts.newPage(); y = opts.margin; };

  const scaleImageToWidth = (
    img: ResolvedPdfImage,
    targetW: number,
    reserveH = 0,
  ): { w: number; h: number } => {
    const ratio = img.widthPt > 0 ? img.heightPt / img.widthPt : 1;
    let w = targetW;
    let h = w * ratio;
    const maxH = pageH - 2 * margin - 20 - reserveH;
    if (h > maxH) { h = maxH; w = ratio > 0 ? h / ratio : w; }
    return { w, h };
  };
  const alignedImageWidth = (alignment: string, img: ResolvedPdfImage): number => {
    if (alignment === 'full') return maxWidth;
    if (alignment === 'center') return Math.min(maxWidth * 0.8, img.widthPt);
    return maxWidth * 0.45;
  };
  // Wrap a caption to the text width (max 3 lines, ellipsis on the last) so
  // a long caption never runs off the page edge. Line count feeds totalH,
  // so pass 1 and pass 2 stay identical.
  const wrapCaption = (caption: string, size: number): string[] => {
    doc.setFont(bodyFont, 'italic');
    doc.setFontSize(size);
    const lines = doc.splitTextToSize(caption, maxWidth) as string[];
    if (lines.length <= 3) return lines;
    const kept = lines.slice(0, 3);
    let last = kept[2] ?? '';
    while (last.length > 0 && doc.getTextWidth(last + '…') > maxWidth) {
      last = last.replace(/\s*\S*$/, '');
    }
    kept[2] = last + '…';
    return kept;
  };
  const drawCaptionLines = (
    lines: string[],
    topY: number,
    size: number,
    centerX = x + maxWidth / 2,
  ): void => {
    doc.setFont(bodyFont, 'italic');
    doc.setFontSize(size);
    lines.forEach((line, k) => {
      doc.text(line, centerX, topY + size * 1.5 * (k + 1), { align: 'center' });
    });
  };

  let firstPara = true;
  for (const block of parseContentBlocks(content)) {
    if (block.kind === 'scene-break') {
      y += lh;
      if (y + lh > pageH - margin) breakPage();
      if (opts.sceneBreakFlourish) {
        if (y + 18 + 12 > pageH - margin) breakPage();
        try {
          doc.addImage(opts.sceneBreakFlourish.dataUrl, 'PNG', x + (maxWidth - 120) / 2, y, 120, 18);
        } catch {
          // Corrupt flourish: keep reserved 18pt box so pagination matches layout.
        }
        y += 30;
        firstPara = false;
        continue;
      }
      const sceneImg = opts.sceneBreakImageId ? opts.images?.get(opts.sceneBreakImageId) : undefined;
      if (sceneImg) {
        const targetW = Math.min(160, maxWidth * 0.5);
        const { w: imgW, h: imgH } = scaleImageToWidth(sceneImg, targetW);
        const totalH = imgH + 12;
        if (y + totalH > pageH - margin) breakPage();
        const imgX = x + (maxWidth - imgW) / 2;
        try {
          doc.addImage(sceneImg.dataUrl, sceneImg.format, imgX, y, imgW, imgH);
        } catch {
          // Corrupt scene-break image: occupy reserved box, draw nothing.
        }
        y += totalH;
        firstPara = false;
        continue;
      }
      doc.setFont(bodyFont, 'normal');
      doc.setFontSize(bodySize);
      doc.text(opts.sceneBreakOrnament || block.text, x + maxWidth / 2, y, { align: 'center' });
      y += lh;
      firstPara = false;
      continue;
    }

    if (block.kind === 'image') {
      const imageToken = block.token;
      const resolvedImg = opts.images?.get(imageToken.imageId);
      const captionSize = bodySize * 0.8;
      const captionLines = imageToken.caption ? wrapCaption(imageToken.caption, captionSize) : [];
      const captionH = captionLines.length > 0 ? captionLines.length * captionSize * 1.5 + 8 : 0;
      if (resolvedImg) {
        const targetW = alignedImageWidth(imageToken.alignment, resolvedImg);
        const { w: imgW, h: imgH } = scaleImageToWidth(resolvedImg, targetW, captionLines.length > 0 ? captionH + 12 : 0);
        const totalH = imgH + captionH + 12;
        if (y + totalH > pageH - margin) breakPage();
        let imgX = x;
        if (imageToken.alignment === 'center') imgX = x + (maxWidth - imgW) / 2;
        else if (imageToken.alignment === 'right') imgX = x + maxWidth - imgW;
        try {
          doc.addImage(resolvedImg.dataUrl, resolvedImg.format, imgX, y, imgW, imgH);
        } catch {
          // Corrupt image: outline the reserved box; height unchanged so pagination == layout.
          doc.rect(imgX, y, imgW, imgH);
        }
        if (captionLines.length > 0) {
          drawCaptionLines(captionLines, y + imgH, captionSize, imgX + imgW / 2);
        }
        y += totalH;
      } else {
        const placeholderH = 48;
        const totalH = placeholderH + captionH + 12;
        if (y + totalH > pageH - margin) breakPage();
        doc.rect(x, y, maxWidth, placeholderH);
        const altLines = wrapCaption(imageToken.altText, bodySize);
        doc.setFont(bodyFont, 'italic');
        doc.setFontSize(bodySize);
        const altTop = y + placeholderH / 2 - (bodySize * 1.5 * (altLines.length - 1)) / 2;
        altLines.forEach((line, k) => {
          doc.text(line, x + maxWidth / 2, altTop + bodySize * 1.5 * k, { align: 'center' });
        });
        if (captionLines.length > 0) drawCaptionLines(captionLines, y + placeholderH, captionSize);
        y += totalH;
      }
      continue;
    }

    if (block.kind === 'code') {
      // Literal monospace lines. Courier is fixed width, so hard-wrap by
      // column: indentation survives and long tokens cannot overflow.
      // firstPara stays untouched, so the next real paragraph keeps its slot.
      const codeSize = bodySize * 0.85;
      const codeLh = codeSize * 1.35;
      const useCode = (): void => {
        doc.setFont('courier', 'normal');
        doc.setFontSize(codeSize);
        doc.setTextColor(0);
      };
      y += bodySize * 0.55;
      useCode();
      const charW = doc.getTextWidth('M') || codeSize * 0.6;
      const cols = Math.max(1, Math.floor(maxWidth / charW));
      for (const rawLine of block.text.split('\n')) {
        const line = rawLine.replace(/\r/g, '').replace(/\t/g, '    ');
        const segments: string[] = [];
        for (let at = 0; at < line.length; at += cols) segments.push(line.slice(at, at + cols));
        if (segments.length === 0) segments.push('');
        for (const segment of segments) {
          if (y + codeLh > pageH - margin) {
            breakPage();
            useCode();
          }
          if (segment !== '') doc.text(segment, x, y);
          y += codeLh;
        }
      }
      doc.setFont(bodyFont, 'normal');
      doc.setFontSize(bodySize);
      y += bodySize * 0.55;
      continue;
    }

    if (block.kind === 'verse') {
      y += bodySize * 0.55;
      doc.setFont(bodyFont, 'normal');
      doc.setFontSize(bodySize);
      doc.setTextColor(0);
      const verseW = maxWidth - 28; // 14pt hanging indent on each side
      for (const stanza of block.stanzas) {
        // Wrap every line, then measure the stanza's widest drawn line.
        const wrapped: string[][] = stanza.map((line) =>
          doc.splitTextToSize(line, verseW) as string[],
        );
        let stanzaW = 0;
        for (const group of wrapped) {
          group.forEach((wline, k) => {
            const w = widthOf('normal', wline) + (k > 0 ? 14 : 0);
            if (w > stanzaW) stanzaW = w;
          });
        }
        const startX = x + (maxWidth - stanzaW) / 2;
        for (const group of wrapped) {
          group.forEach((wline, k) => {
            if (y + lh > pageH - margin) breakPage();
            doc.text(wline, startX + (k > 0 ? 14 : 0), y);
            y += lh;
          });
        }
        y += lh * 0.8;
      }
      firstPara = false;
      continue;
    }
    if (block.kind === 'letter') {
      y += bodySize * 0.55;
      const letterX = x + 18;
      const letterW = maxWidth - 36;
      const letterSize = bodySize * 0.95;
      doc.setFont(bodyFont, 'italic');
      doc.setFontSize(letterSize);
      doc.setTextColor(0);
      // Per-page accent bar: draw the segment for the finished page before
      // every break, then start a new segment on the new page.
      let segStartY = y;
      const drawBar = (topY: number, bottomY: number): void => {
        if (bottomY <= topY) return;
        doc.setDrawColor(180);
        doc.line(x + 8, topY, x + 8, bottomY);
      };
      block.paragraphs.forEach((paraText, pIdx) => {
        if (pIdx > 0) y += lh * 0.5;
        const wrappedLines = doc.splitTextToSize(paraText, letterW) as string[];
        for (const wline of wrappedLines) {
          if (y + lh > pageH - margin) {
            drawBar(segStartY, y);
            breakPage();
            segStartY = y;
          }
          doc.text(wline, letterX, y);
          y += lh;
        }
      });
      drawBar(segStartY, y);
      doc.setFont(bodyFont, 'normal');
      doc.setFontSize(bodySize);
      firstPara = false;
      continue;
    }

    if (block.kind === 'chat') {
      y += bodySize * 0.55;
      doc.setFont(bodyFont, 'normal');
      doc.setFontSize(bodySize);
      for (const msg of block.messages) {
        const wrapW = maxWidth * 0.7 - 12;
        const wrappedLines = doc.splitTextToSize(msg.text, wrapW) as string[];
        let boxW = 0;
        for (const wline of wrappedLines) {
          const w = widthOf('normal', wline) + 12;
          if (w > boxW) boxW = w;
        }
        boxW = Math.min(boxW, maxWidth * 0.7);
        // Empty message: nothing to draw (a degenerate box would not advance y).
        if (!wrappedLines.length) continue;
        const boxH = wrappedLines.length * lh + 10;
        const outgoing = msg.sender === 'right';
        const boxX = outgoing ? x + maxWidth - boxW - 8 : x + 8;
        const pageBottom = pageH - margin;
        // Draw one page-sized piece of the bubble: box first, then its text.
        const drawChunk = (lines: string[], top: number): number => {
          const chunkH = lines.length * lh + 10;
          if (outgoing) {
            doc.setFillColor(0, 0, 0);
            doc.rect(boxX, top, boxW, chunkH, 'F');
            doc.setTextColor(255, 255, 255);
          } else {
            doc.setDrawColor(0);
            doc.rect(boxX, top, boxW, chunkH);
            doc.setTextColor(0);
          }
          lines.forEach((wline, k) => {
            doc.text(wline, boxX + 6, top + 6 + bodySize + k * lh);
          });
          doc.setTextColor(0);
          return chunkH;
        };
        if (y + boxH <= pageBottom) {
          // Fits on the current page: one bubble, exactly as before.
          drawChunk(wrappedLines, y);
          y += boxH + 6;
        } else {
          if (boxH <= pageBottom - margin) {
            // Too tall for the rest of this page, but it fits whole on a fresh
            // one (breakPage resets y to the top margin): move the bubble intact.
            breakPage();
            drawChunk(wrappedLines, y);
            y += boxH + 6;
          } else {
            // Over-long bubble: split it across pages. Every chunk must take at
            // least one line, so if not even one line fits in what is left of
            // this page, turn the page first (one line always fits on a fresh
            // page, since lh + 10 is far smaller than the usable height).
            if (pageBottom - y < lh + 10) breakPage();
            const remaining = wrappedLines.slice();
            while (remaining.length) {
              // One line is at most wrapW wide and one line tall, so a chunk of
              // floor((room - 10) / lh) lines never overflows the page bottom.
              const maxLines = Math.max(1, Math.floor((pageBottom - y - 10) / lh));
              const chunk = remaining.splice(0, maxLines);
              y += drawChunk(chunk, y) + 6;
              if (remaining.length) breakPage();
            }
          }
        }
      }
      firstPara = false;
      continue;
    }

    if (block.kind === 'blockquote') {
      y += bodySize * 0.55;
      const quoteX = x + 16;
      const quoteW = maxWidth - 24;
      doc.setFont(bodyFont, 'italic');
      doc.setFontSize(bodySize);
      doc.setTextColor(0);
      let segStartY = y;
      const drawBar = (topY: number, bottomY: number): void => {
        if (bottomY <= topY) return;
        doc.setDrawColor(180);
        doc.line(x + 6, topY, x + 6, bottomY);
      };
      for (const rawLine of block.text.split('\n')) {
        const wrappedLines = doc.splitTextToSize(rawLine, quoteW) as string[];
        for (const wline of wrappedLines) {
          if (y + lh > pageH - margin) {
            drawBar(segStartY, y);
            breakPage();
            segStartY = y;
          }
          doc.text(wline, quoteX, y);
          y += lh;
        }
      }
      drawBar(segStartY, y);
      if (block.attribution) {
        if (y + lh > pageH - margin) breakPage();
        doc.setFont(bodyFont, 'normal');
        doc.setFontSize(bodySize * 0.85);
        doc.text('— ' + block.attribution, x + maxWidth, y, { align: 'right' });
        y += lh;
      }
      doc.setFont(bodyFont, 'normal');
      doc.setFontSize(bodySize);
      firstPara = false;
      continue;
    }

    if (block.subhead) {
      const level = block.subhead.level;
      const sub = opts.subhead ?? { font: bodyFont, h2Size: bodySize * 1.3, align: 'left' as const, smallCaps: false };
      let size = level === 2 ? sub.h2Size : sub.h2Size * 0.8;
      let text = sub.smallCaps ? plainTitle(block.subhead.text) : block.subhead.text;
      if (sub.smallCaps) { text = text.toUpperCase(); size *= 0.85; }
      doc.setFont(sub.font, 'bold');
      doc.setFontSize(size);
      const nLines = (doc.splitTextToSize(plainTitle(text), maxWidth) as string[]).length;
      const need = 18 + nLines * size * 1.2 + 8 + 2 * lh;
      if (y + need > pageH - margin) breakPage(); else y += 18;
      y = drawStyledHeading(doc, text, sub.align === 'center' ? x + maxWidth / 2 : x, y, maxWidth, sub.font, size, sub.align);
      y += 8;
      continue;
    }

    const para = block.text;
    const indent = opts.paragraphIndent && !firstPara ? 18 : 0;
    y += opts.paragraphIndent ? 0 : bodySize * 0.55;
    const smallCaps = opts.firstLineSmallCaps && firstPara;

    // spans -> URL segments -> word/space tokens (spaces kept, never merged).
    const tokens: StyledToken[] = [];
    for (const span of parseInlineFormatting(para) as { text: string; style: string; url?: string }[]) {
      const spanUrl = span.url;
      const segs = (spanUrl || urlHint.test(span.text))
        ? (splitUrlSegments(span.text) as LinkSegment[])
        : ([{ text: span.text }] as LinkSegment[]);
      for (const seg of segs) {
        const url = spanUrl ?? segmentUrl(seg);
        for (const raw of seg.text.split(/(\s+)/)) {
          if (!raw) continue;
          const piece = raw.replace(/[\r\n\t]/g, ' ');
          tokens.push(url ? { text: piece, style: span.style, url } : { text: piece, style: span.style });
        }
      }
    }

    // Drop cap. Markers are already resolved by parseInlineFormatting, so
    // removing these characters cannot orphan a * or _ in the remainder.
    let capLines = 0;
    let capOff = 0;
    if (opts.dropCaps && firstPara && tokens.length > 0) {
      while (tokens.length > 0 && (tokens[0]?.text ?? '').trim() === '') tokens.shift();
      const headCh = (tokens[0]?.text ?? '').charAt(0);
      let left = headCh === '“' || headCh === '"' ? 2 : 1; // opening quote + letter
      const capParts: StyledToken[] = [];
      while (left > 0 && tokens.length > 0) {
        const t = tokens[0];
        if (!t || t.text === '') { tokens.shift(); continue; }
        const take = t.text.slice(0, left);
        capParts.push(t.url ? { text: take, style: t.style, url: t.url } : { text: take, style: t.style });
        left -= take.length;
        const tail = t.text.slice(take.length);
        if (tail) tokens[0] = { ...t, text: tail }; else tokens.shift();
      }
      const letter = capParts.find(p => /\p{L}/u.test(p.text)) ?? capParts[0];
      const base = letter?.style ?? 'normal';
      const capStyle = base === 'italic' || base === 'bolditalic' ? 'bolditalic' : 'bold';
      const rawCap = capParts.map(p => p.text).join('');
      const capText = smallCaps ? rawCap.toUpperCase() : rawCap;
      if (capText) {
        if (y + lh > pageH - margin) breakPage();
        const capSize = bodySize * 3.2;
        doc.setFont(bodyFont, capStyle);
        doc.setFontSize(capSize);
        const capW = doc.getTextWidth(capText);
        const capH = doc.getTextDimensions(capText).h || capSize;
        const capUrl = letter?.url;
        if (capUrl) doc.textWithLink(capText, x, y + capSize * 0.75, { url: capUrl });
        else doc.text(capText, x, y + capSize * 0.75);
        capOff = Math.min(capW + 6, Math.max(0, maxWidth - bodySize * 2));
        capLines = capOff > 0 ? Math.max(1, Math.ceil(capH / lh)) : 0; // 20: wrap for cap height only
      }
    }

    // Wrap into lines, honouring the per-line indent / drop-cap box.
    const lines: { tokens: StyledToken[]; indent: number; capOff: number }[] = [];
    let cur: StyledToken[] = [];
    let curW = 0;
    let li = 0;
    const limitOf = (i: number) =>
      Math.max(1, maxWidth - (i === 0 ? indent : 0) - (i < capLines ? capOff : 0));
    const display = (text: string, i: number) => (smallCaps && i === 0 ? text.toUpperCase() : text);
    const flush = () => {
      while (cur.length > 0) {
        const last = cur[cur.length - 1];
        if (!last || last.text.trim() !== '') break;
        curW -= widthOf(last.style, last.text);
        cur.pop();
      }
      lines.push({ tokens: cur, indent: li === 0 ? indent : 0, capOff: li < capLines ? capOff : 0 });
      cur = []; curW = 0; li++;
    };
    let p = 0;
    while (p < tokens.length) {
      const tok = tokens[p];
      if (!tok) { p++; continue; }
      const isSpace = tok.text.trim() === '';
      if (isSpace && cur.length === 0) { p++; continue; } // no leading space on a line
      const text = display(tok.text, li);
      const w = widthOf(tok.style, text);
      const limit = limitOf(li);
      if (cur.length > 0 && curW + w > limit) {
        if (isSpace) { p++; continue; } // trailing space falls off the line
        flush();
        continue;
      }
      if (!isSpace && w > limit) {
        if (cur.length > 0) { flush(); continue; }
        // 15B: break the over-long word, hyphen at the break.
        let cut = 0;
        for (let k = 1; k <= text.length; k++) {
          if (widthOf(tok.style, text.slice(0, k) + '-') > limit) break;
          cut = k;
        }
        if (cut === 0) cut = 1;
        const headText = text.slice(0, cut) + '-';
        cur.push(tok.url ? { text: headText, style: tok.style, url: tok.url } : { text: headText, style: tok.style });
        curW += widthOf(tok.style, headText);
        flush();
        const tail = tok.text.slice(cut);
        if (tail) tokens[p] = tok.url ? { text: tail, style: tok.style, url: tok.url } : { text: tail, style: tok.style };
        else p++;
        continue;
      }
      cur.push(tok.url ? { text, style: tok.style, url: tok.url } : { text, style: tok.style });
      curW += w;
      p++;
    }
    if (cur.length > 0 || lines.length === 0) flush();

    // Draw: uniform lineH, one font per run, links via textWithLink.
    // Non-final lines are fully justified by widening space tokens only, so
    // wrapping (done at natural width) can never reflow.
    let capDone = false;
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
      const line = lines[lineIndex];
      if (!line) continue;
      if (y + lh > pageH - margin) { breakPage(); capDone = true; }
      let cx = x + line.indent + (capDone ? 0 : line.capOff);
      const isBodyLine = opts.justify !== false && lineIndex < lines.length - 1;
      let spaceCount = 0;
      let naturalTokensWidth = 0;
      for (const t of line.tokens) {
        if (t.text.trim() === '') spaceCount++;
        naturalTokensWidth += widthOf(t.style, display(t.text, lineIndex));
      }
      let spaceDelta = 0;
      if (isBodyLine && spaceCount > 0) {
        const targetWidth = maxWidth - line.indent - (capDone ? 0 : line.capOff);
        const extraSpace = targetWidth - naturalTokensWidth;
        if (extraSpace > 0) spaceDelta = Math.min(extraSpace / spaceCount, naturalSpaceWidth * 2.5);
      }
      let i = 0;
      while (i < line.tokens.length) {
        const t = line.tokens[i];
        if (!t) break;
        if (t.style === 'code') doc.setFont('courier', 'normal');
        else doc.setFont(bodyFont, t.style);
        doc.setFontSize(bodySize);
        if (spaceDelta > 0) {
          // Token by token: spaces stretch, words keep their natural width.
          if (t.text.trim() === '') {
            cx += naturalSpaceWidth + spaceDelta;
          } else {
            if (t.url) doc.textWithLink(t.text, cx, y, { url: t.url });
            else doc.text(t.text, cx, y);
            cx += doc.getTextWidth(t.text);
          }
          i++;
          continue;
        }
        let chunk = t.text;
        let j = i + 1;
        while (j < line.tokens.length) {
          const n = line.tokens[j];
          if (!n || n.style !== t.style || n.url !== t.url) break;
          chunk += n.text;
          j++;
        }
        if (t.url) doc.textWithLink(chunk, cx, y, { url: t.url });
        else doc.text(chunk, cx, y);
        cx += doc.getTextWidth(chunk);
        i = j;
      }
      y += lh;
    }
    firstPara = false;
  }
  return y;
}

/**
 * Draw matter text with real clickable URLs. Paragraphs are split into
 * URL / non-URL segments first, each segment is wrapped with
 * splitTextToSize, then laid out word-by-word tracking x with getTextWidth
 * so a segment that overflows the remaining width continues on the next
 * line. For centered text the full line width is measured before drawing.
 * Returns the y position just past the last drawn line.
 */
/** Chapter title with inline Markdown; plain titles keep the caller's font. */
function drawStyledHeading(
  doc: jsPDF,
  text: string,
  headX: number,
  y: number,
  maxWidth: number,
  headFont: string,
  headingSize: number,
  align: 'left' | 'center',
): number {
  doc.setFontSize(headingSize);
  const spans = parseInlineFormatting(text) as { text: string; style?: string }[];
  const first = spans[0];
  if (spans.length <= 1 && (first?.style ?? 'normal') === 'normal') {
    // Unmarked: identical to the old bold splitTextToSize path.
    for (const line of doc.splitTextToSize(text, maxWidth) as string[]) {
      doc.text(line, headX, y, { align });
      y += headingSize * 1.2;
    }
    return y;
  }
  type Tok = { text: string; style: string; w: number };
  const toks: Tok[] = [];
  for (const sp of spans) {
    const style =
      sp.style === 'italic' || sp.style === 'bold' || sp.style === 'bolditalic'
        ? sp.style
        : 'normal';
    doc.setFont(headFont, style);
    for (const piece of String(sp.text ?? '').split(/(\s+)/)) {
      if (piece !== '') toks.push({ text: piece, style, w: doc.getTextWidth(piece) });
    }
  }
  const lines: { toks: Tok[]; width: number }[] = [];
  let cur: Tok[] = [];
  let curW = 0;
  for (const tk of toks) {
    if (cur.length > 0 && curW + tk.w > maxWidth && tk.text.trim() !== '') {
      while (cur.length > 0) {
        const last = cur[cur.length - 1];
        if (!last || last.text.trim() !== '') break;
        curW -= last.w;
        cur.pop();
      }
      lines.push({ toks: cur, width: curW });
      cur = [];
      curW = 0;
    }
    if (cur.length === 0 && tk.text.trim() === '') continue;
    cur.push(tk);
    curW += tk.w;
  }
  if (cur.length > 0 || lines.length === 0) lines.push({ toks: cur, width: curW });
  for (const line of lines) {
    let cx = align === 'center' ? headX - line.width / 2 : headX;
    for (const tk of line.toks) {
      doc.setFont(headFont, tk.style);
      doc.text(tk.text, cx, y);
      cx += tk.w;
    }
    y += headingSize * 1.2;
  }
  return y;
}

/** Epigraph + subtitle under a chapter title (18A): italic, centered, body size. */
function drawChapterEpigraph(
  doc: jsPDF,
  chapter: Chapter,
  y: number,
  maxWidth: number,
  pageW: number,
  bodyFont: string,
  theme: ThemeSettings,
): number {
  const bodySize = theme.bodyFontSize * 0.75;
  const lineH = bodySize * theme.lineSpacing;
  let yy = y;
  for (const text of [chapter.epigraph, chapter.subtitle]) {
    if (!text) continue;
    doc.setFont(bodyFont, 'italic');
    doc.setFontSize(bodySize);
    for (const line of doc.splitTextToSize(plainTitle(text), maxWidth) as string[]) {
      doc.text(line, pageW / 2, yy, { align: 'center' });
      yy += lineH;
    }
    yy += lineH * 0.5;
  }
  return yy;
}

function drawLinkedText(
  doc: jsPDF,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  opts: {
    align?: 'left' | 'center';
    lineHeight?: number;
    font?: string;
    baseStyle?: string;
  } = {},
): number {
  const lh = opts.lineHeight ?? doc.getFontSize() * 1.15;
  const centered = opts.align === 'center';
  const family = opts.font ?? doc.getFont().fontName ?? 'helvetica';
  const baseStyle = opts.baseStyle ?? 'normal';
  let cursorY = y;
  type Tk = { text: string; url?: string; style: string; w: number };
  for (const par of String(text ?? '').split(/\r?\n/)) {
    const tokens: Tk[] = [];
    for (const sp of parseInlineFormatting(par) as { text: string; style?: string; url?: string }[]) {
      const style = sp.style && sp.style !== 'normal' ? sp.style : baseStyle;
      const raw = String(sp.text ?? '');
      const segs: { text: string; url?: string }[] = sp.url
        ? [{ text: raw, url: sp.url }]
        : /(https?:\/\/|www\.)/i.test(raw)
          ? (splitUrlSegments(raw) as LinkSegment[]).map((s) => {
              const u = segmentUrl(s);
              return u ? { text: s.text, url: u } : { text: s.text };
            })
          : [{ text: raw }];
      doc.setFont(family, style);
      for (const seg of segs) {
        for (const piece of doc.splitTextToSize(seg.text, maxWidth) as string[]) {
          for (const word of piece.split(/(\s+)/)) {
            if (!word) continue;
            const w = doc.getTextWidth(word);
            tokens.push(seg.url ? { text: word, url: seg.url, style, w } : { text: word, style, w });
          }
        }
      }
    }
    const lines: { tokens: Tk[]; width: number }[] = [];
    let cur: Tk[] = [];
    let curW = 0;
    for (const tk of tokens) {
      if (cur.length > 0 && curW + tk.w > maxWidth && tk.text.trim() !== '') {
        while (cur.length > 0) {
          const last = cur[cur.length - 1];
          if (!last || last.text.trim() !== '') break;
          curW -= last.w;
          cur.pop();
        }
        lines.push({ tokens: cur, width: curW });
        cur = [];
        curW = 0;
      }
      if (cur.length === 0 && tk.text.trim() === '') continue;
      cur.push(tk);
      curW += tk.w;
    }
    if (cur.length > 0 || lines.length === 0) lines.push({ tokens: cur, width: curW });
    for (const line of lines) {
      let cx = centered ? x - line.width / 2 : x;
      let i = 0;
      while (i < line.tokens.length) {
        const first = line.tokens[i];
        if (!first) break;
        let chunk = first.text;
        let chunkW = first.w;
        let j = i + 1;
        while (j < line.tokens.length) {
          const nx = line.tokens[j];
          if (!nx || nx.url !== first.url || nx.style !== first.style) break;
          chunk += nx.text;
          chunkW += nx.w;
          j++;
        }
        doc.setFont(family, first.style);
        if (first.url) doc.textWithLink(chunk, cx, cursorY, { url: first.url });
        else doc.text(chunk, cx, cursorY);
        cx += chunkW;
        i = j;
      }
      cursorY += lh;
    }
  }
  return cursorY;
}

import { chapterHeadingLines, toRoman } from './chapterFormat';

/** Fill in defaults for theme fields that older saved projects may lack. */
export function normalizeTheme(theme: ThemeSettings): ThemeSettings {
  return {
    ...theme,
    gutterMargin: theme.gutterMargin ?? 0,
    rectoChapterStarts: theme.rectoChapterStarts ?? false,
    includeVisualToc: theme.includeVisualToc ?? true,
    chapterNumberFormat: theme.chapterNumberFormat ?? 'words-title',
    headerStyle: theme.headerStyle ?? 'mirrored',
    pageNumberPosition: theme.pageNumberPosition ?? 'outside',
    justifyText: theme.justifyText ?? true,
    subheadStyle: theme.subheadStyle ?? 'left',
    chapterHeadingImagePlacement: theme.chapterHeadingImagePlacement ?? 'above-number',
    chapterHeadingImageWidth: theme.chapterHeadingImageWidth ?? 'spot',
    sceneBreakType:
      theme.sceneBreakType === 'flourish' && !getFlourishSvg(theme.sceneBreakFlourishId ?? '')
        ? 'text'
        : theme.sceneBreakType ?? 'text',
  };
}

export interface PageMargins { left: number; right: number; textWidth: number }

/** X coordinate for the folio, per Chicago-style outside placement. */
export function pageNumberX(
  pageNum: number,
  position: ThemeSettings['pageNumberPosition'],
  pageW: number,
  lm: number,
  rm: number,
): number {
  if (position === 'centered') return lm + (pageW - lm - rm) / 2;
  if (position === 'bottom-right') return pageW - rm;
  return pageNum % 2 === 0 ? lm : pageW - rm;
}

/** Text alignment matching pageNumberX. */
export function pageNumberAlign(
  pageNum: number,
  position: ThemeSettings['pageNumberPosition'],
): 'left' | 'center' | 'right' {
  if (position === 'centered') return 'center';
  if (position === 'bottom-right') return 'right';
  return pageNum % 2 === 0 ? 'left' : 'right';
}

/** Running header text: verso = author, recto = chapter (or book) title. */
export function runningHeaderText(
  pageNum: number,
  headerStyle: ThemeSettings['headerStyle'],
  author: string,
  chapterTitle: string | null,
  title: string,
): string | null {
  if (headerStyle === 'none') return null;
  if (headerStyle === 'mirrored') {
    return (pageNum % 2 === 0 ? author : (chapterTitle ?? title)).toUpperCase();
  }
  return title.toUpperCase();
}

/** Headers are dropped on chapter openers, front matter, and blanks. */
export function isHeaderSuppressed(args: {
  chromeOn: boolean;
  runningHeader: boolean;
  headerStyle: ThemeSettings['headerStyle'];
  isChapterFirstPage: boolean;
  isFrontMatterPage: boolean;
  isBlankPage: boolean;
}): boolean {
  if (!args.chromeOn) return true;
  if (!args.runningHeader) return true;
  if (args.headerStyle === 'none') return true;
  if (args.isChapterFirstPage) return true;
  if (args.isFrontMatterPage) return true;
  if (args.isBlankPage) return true;
  return false;
}

/** Folios are dropped on the copyright page and on blanks. */
export function isPageNumberSuppressed(args: {
  chromeOn: boolean;
  pageNumbers: boolean;
  isCopyrightPage: boolean;
  isBlankPage: boolean;
}): boolean {
  if (!args.chromeOn) return true;
  if (!args.pageNumbers) return true;
  if (args.isCopyrightPage) return true;
  if (args.isBlankPage) return true;
  return false;
}

/** Mirrored margins: recto (odd) pages get the gutter on the left. */
export function marginsForPage(
  pageNum: number,
  pageW: number,
  baseMargin: number,
  gutter: number,
): PageMargins {
  const recto = pageNum % 2 === 1;
  const left = recto ? baseMargin + gutter : baseMargin;
  const right = recto ? baseMargin : baseMargin + gutter;
  return { left, right, textWidth: pageW - left - right };
}

/** True when a blank verso page must be inserted so the chapter starts recto. */
export function needsRectoBlank(pageNum: number, rectoOn: boolean): boolean {
  return rectoOn && pageNum % 2 === 0;
}

/**
 * How many pages the visual TOC occupies for `entryCount` entries.
 * Must use the SAME geometry as the TOC render loop (first entry at
 * margin + 60, 20pt per entry, last usable y = pageH - margin), or the
 * page numbers it produces will not match the real layout.
 */
export interface PdfTocEntry {
  label: string;
  page: number;
  /** 0 = flush left, 1 = chapter under a part, 2 = subheading. */
  level: 0 | 1 | 2;
  style: 'title' | 'matter' | 'part' | 'chapter' | 'subhead';
}

/**
 * The print TOC entry list, shared by both PDF passes: pass 1 calls this
 * with an empty pageMap and uses only the length (to reserve virtual TOC
 * pages); pass 2 calls it with the real pageMap and renders the entries.
 * Returns [] when the TOC is off (master switch off, or all five
 * granularity flags off) — callers must gate on length, never reserve or
 * render for an empty list. Subheading page numbers are their chapter's
 * start page (the layout pass does not report per-heading pages).
 */
export function pdfTocEntries(
  state: AppState,
  theme: ThemeSettings,
  pageMap: Map<string, number>,
): PdfTocEntry[] {
  const tocIncludeParts = theme.tocIncludeParts ?? true;
  const tocIncludeChapters = theme.tocIncludeChapters ?? true;
  const tocIncludeFrontMatter = theme.tocIncludeFrontMatter ?? true;
  const tocIncludeBackMatter = theme.tocIncludeBackMatter ?? true;
  const tocIncludeSubheadings = theme.tocIncludeSubheadings ?? false;
  if (!theme.includeVisualToc) return [];
  if (
    !tocIncludeParts &&
    !tocIncludeChapters &&
    !tocIncludeFrontMatter &&
    !tocIncludeBackMatter &&
    !tocIncludeSubheadings
  ) {
    return [];
  }
  const parts = [...(state.parts ?? [])].sort((a, b) => a.order - b.order);
  const chapters = sortedChapters(state);
  const sortedIndexOf = new Map(chapters.map((c, i) => [c.id, i]));
  const frontIds = new Set(orderedMatter(state.frontMatter).front.map((p) => p.id));
  const entries: PdfTocEntry[] = [];
  entries.push({
    label: plainTitle(bookTitle(state)),
    page: pageMap.get('title') ?? 1,
    level: 0,
    style: 'title',
  });
  let chapterCount = 0;
  // Rule 2: a chapter's effective part is the divider most recently seen in the
  // stream (tracked here by its id).
  let lastPartId: string | null = null;
  for (const item of readingSequence(state)) {
    if (item.kind === 'half-title') continue;
    if (item.kind === 'title') continue; // already the first entry
    if (item.kind === 'part') {
      lastPartId = item.part.id;
      if (!tocIncludeParts) continue;
      const part = item.part;
      entries.push({
        label: 'PART ' + toRoman(part.number) + ': ' + plainTitle(part.title.trim() || 'Untitled'),
        page: pageMap.get('part:' + part.id) ?? 1,
        level: 0,
        style: 'part',
      });
      continue;
    }
    if (item.kind === 'matter') {
      const mp = item.page;
      const isFront = frontIds.has(mp.id);
      if (isFront && !tocIncludeFrontMatter) continue;
      if (!isFront && !tocIncludeBackMatter) continue;
      entries.push({ label: mp.label, page: pageMap.get('matter:' + mp.id) ?? 1, level: 0, style: 'matter' });
      continue;
    }
    // Chapter item.
    const ch = item.chapter;
    chapterCount += 1;
    if (!tocIncludeChapters || !isTocChapter(ch)) continue;
    const partId = ch.partId ?? null;
    // Level 1 iff the chapter has a raw partId AND the most recently seen part
    // item exists (its EFFECTIVE part); standalone chapters stay level 0.
    const lastPartExists = lastPartId !== null && parts.some((p) => p.id === lastPartId);
    const inPart = partId !== null && tocIncludeParts && lastPartExists;
    const chapterPage = pageMap.get('chapter:' + ch.id) ?? 1;
    entries.push({
      label: plainTitle(
        chapterHeadingLines(ch.title, chapterCount, theme.chapterNumberFormat ?? 'words-title').join(' — '),
      ),
      page: chapterPage,
      level: inPart ? 1 : 0,
      style: 'chapter',
    });
    if (tocIncludeSubheadings) {
      const subs = extractSubheadings(ch.content, sortedIndexOf.get(ch.id) ?? 0);
      for (const s of subs) {
        entries.push({ label: s.text, page: chapterPage, level: 2, style: 'subhead' });
      }
    }
  }
  return entries;
}

/**
 * Wrap a print-TOC label into lines and count the dot leaders for its last
 * line (S10). `measureText` must measure in the font/size the line will be
 * drawn in. Lines are wrapped to `availW - wrapNumW - GAP`, where wrapNumW
 * is the page-number width reserved for wrapping: pass 1 and pass 2 must
 * pass the SAME wrap width (the width of '9999') because pass 1 cannot know
 * real page numbers yet — a shared reservation is what makes the line counts
 * agree (FM-X). `numW` is the real number width and only affects the dot
 * count, never the wrap, so dots stay exact while lines stay identical
 * between passes. `dots` is 0 when there is no room; never negative.
 */
export function layoutTocLeader(
  label: string,
  availW: number,
  numW: number,
  measureText: (text: string) => number,
  wrapNumW: number = numW,
): { lines: string[]; dots: number } {
  const GAP = 8;
  const dotW = Math.max(measureText('.'), 0.01);
  const maxLineW = Math.max(0, availW - wrapNumW - GAP);
  const words = label.split(/\s+/).filter((w) => w !== '');
  const lines: string[] = [];
  let cur = '';
  const flush = () => {
    lines.push(cur);
    cur = '';
  };
  for (const word of words) {
    let rest = word;
    while (rest !== '') {
      const candidate = cur === '' ? rest : cur + ' ' + rest;
      if (measureText(candidate) <= maxLineW) {
        cur = candidate;
        rest = '';
      } else if (cur === '') {
        // One word alone exceeds the line: break it mid-word
        // (splitTextToSize behaviour) instead of overflowing.
        if (maxLineW <= 0) {
          cur = rest;
          rest = '';
        } else {
          let lo = 1;
          let hi = rest.length;
          while (lo < hi) {
            const mid = Math.ceil((lo + hi) / 2);
            if (measureText(rest.slice(0, mid)) <= maxLineW) lo = mid;
            else hi = mid - 1;
          }
          cur = rest.slice(0, lo);
          rest = rest.slice(lo);
        }
        flush();
      } else {
        flush();
      }
    }
  }
  if (cur !== '' || lines.length === 0) lines.push(cur);
  const lastW = measureText(lines[lines.length - 1] ?? '');
  const dots = Math.max(0, Math.floor((availW - lastW - numW - GAP) / dotW));
  return { lines, dots };
}

/**
 * Rows that fit on one visual-TOC page (rows start at margin + 60, 20pt
 * apart, bottom limit pageH - margin; clamped to >= 1). Shared by pass 1
 * (visualTocPageCount) and pass 2's row counter so both page identically.
 */
export function tocRowsPerPage(pageH: number, margin: number): number {
  const firstY = margin + 60;
  const lineH = 20;
  return Math.max(1, Math.floor((pageH - margin - firstY) / lineH));
}

export function visualTocPageCount(rowCount: number, pageH: number, margin: number): number {
  return Math.max(1, Math.ceil(rowCount / tocRowsPerPage(pageH, margin)));
}

function renderMatterPdf(
  doc: jsPDF,
  p: MatterPage,
  c: {
    bodyFont: string;
    pageNum: number;
    baseMargin: number;
    gutter: number;
    pageW: number;
    pageH: number;
    images?: Map<string, ResolvedPdfImage | null>;
    newPage: () => void;
    finishPage: () => void;
  },
): void {
  const m = marginsForPage(c.pageNum, c.pageW, c.baseMargin, c.gutter);
  const lm = m.left;
  const tw = m.textWidth;
  const cx = lm + tw / 2;
  if (p.kind === 'copyright') {
    doc.setFont(c.bodyFont, 'normal');
    doc.setFontSize(10);
    drawLinkedText(doc, p.value, lm, c.baseMargin, tw, { font: c.bodyFont, baseStyle: 'normal' });
    return;
  }
  if (p.kind === 'dedication') {
    doc.setFont(c.bodyFont, 'italic');
    doc.setFontSize(12);
    drawLinkedText(doc, p.value, cx, c.pageH * 0.45, tw, {
      align: 'center', font: c.bodyFont, baseStyle: 'italic',
    });
    return;
  }
  let y = c.baseMargin;
  if (p.label) {
    doc.setFont(c.bodyFont, 'bold');
    doc.setFontSize(13);
    drawLinkedText(doc, p.label, cx, y + 10, tw, {
      align: 'center', font: c.bodyFont, baseStyle: 'normal',
    });
    y += 30;
  }
  const bodySize = 10;
  const lineH = bodySize * 1.5;
  doc.setFont(c.bodyFont, 'normal');
  doc.setFontSize(bodySize);
  // Only a page that actually contains an image needs the chapter-text
  // routine (it draws inline images). Every other custom page keeps the
  // old line-by-line layout, so line breaks and `***` lines print as
  // written instead of being reflowed or treated as a scene break.
  if (extractInlineImageTokens(p.value).length === 0) {
    drawLinkedText(doc, p.value, lm, y, tw, { font: c.bodyFont, baseStyle: 'normal' });
    return;
  }
  y = renderStyledParagraphs(doc, p.value, {
    x: lm, y, maxWidth: tw, lineHeight: lineH, pageH: c.pageH, margin: c.baseMargin,
    bodyFont: c.bodyFont, bodySize,
    justify: false, dropCaps: false, firstLineSmallCaps: false, paragraphIndent: false,
    // Empty ornament is a sentinel, not a value: renderStyledParagraphs falls
    // back to the writer's typed mark via `||`, so do not change this to `??`.
    sceneBreakOrnament: '', finishPage: c.finishPage, newPage: c.newPage,
    images: c.images ?? new Map(),
  });
}

// ---------------------------------------------------------------------------
// Ebook PDF (jsPDF) — embedded fonts, no bleed, no crop marks
// ---------------------------------------------------------------------------

interface PdfFontSpec {
  file: string;
  family: string;
  style: 'normal' | 'bold' | 'italic' | 'bolditalic';
  /** Stored custom-font record id (family + '__' + style). Absent for built-ins. */
  customId?: string;
}

import { getCustomFontDetails, isCustomFont } from './customFontCatalog';
import { loadCustomFontData, loadCustomFontsByFamily } from './customFontStorage';
import { ERR_EXPORT_FONT_WOFF_PDF } from './errors';
import type { FontFormat } from './parsers/fontParser';

/** EPUB manifest media type for an imported font format (built-ins stay font/ttf). */
function epubFontMime(format: FontFormat): string {
  if (format === 'otf') return 'font/otf';
  if (format === 'woff') return 'font/woff';
  if (format === 'woff2') return 'font/woff2';
  return 'font/ttf';
}

function pdfFontSpecs(theme: ThemeSettings): PdfFontSpec[] {
  return [...new Set([theme.bodyFont, theme.headingFont, theme.subheadFont].filter((f): f is string => !!f))].flatMap(family => {
    if (isCustomFont(family)) {
      const info = getCustomFontDetails(family);
      if (!info) throw ERR_EXPORT_FONT_UNAVAILABLE(family, 'normal', 'IndexedDB');
      // jsPDF embeds TTF/OTF outlines only — fail before any font loading happens.
      if (info.format === 'woff' || info.format === 'woff2') {
        throw ERR_EXPORT_FONT_WOFF_PDF(family, info.format);
      }
      const normal = info.variants.normal;
      if (!normal) throw ERR_EXPORT_FONT_UNAVAILABLE(family, 'normal', 'IndexedDB');
      const bold = info.variants.bold;
      const italic = info.variants.italic;
      return [
        { file: normal.fileName, family, style: 'normal' as const, customId: family + '__normal' },
        { file: (bold ?? normal).fileName, family, style: 'bold' as const, customId: family + (bold ? '__bold' : '__normal') },
        { file: (italic ?? normal).fileName, family, style: 'italic' as const, customId: family + (italic ? '__italic' : '__normal') },
        // Same rule as built-ins: no real bold-italic face — reuse the italic face.
        { file: (italic ?? normal).fileName, family, style: 'bolditalic' as const, customId: family + (italic ? '__italic' : '__normal') },
      ];
    }
    const files = FONT_FILES[family];
    if (!files) throw ERR_EXPORT_FONT_UNAVAILABLE(family, 'normal', '/fonts/' + family);
    return [
      { file: files.normal, family, style: 'normal' as const },
      { file: files.bold ?? files.normal, family, style: 'bold' as const },
      { file: files.italic ?? files.normal, family, style: 'italic' as const },
      // 14B: no real bold-italic file — reuse the italic face (slant kept).
      { file: files.italic ?? files.normal, family, style: 'bolditalic' as const },
    ];
  });
}

export interface PdfResult {
  blob: Blob;
  pageCount: number;
  fontsEmbedded: string[];
  warnings: string[];
}

export function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  }
  return btoa(bin);
}

// Batch series export. Real limitation of the app (not a bug to fix in this pass): DovePress
// stores ONE manuscript / front matter / cover per state, and exports ignore per-book theme
// overrides (activeTheme uses state.activeThemeId only). So every book's files share the same
// chapters and theme and differ by title and by the series-page "Now Reading" marker, which
// follows activeBookId. There is no per-book manuscript storage.
export async function buildBatchSeriesZip(
  state: AppState,
  onProgress?: (done: number, total: number) => void,
): Promise<Blob> {
  const series = activeSeries(state);
  if (!series) throw ERR_EXPORT_SERIES('This project is not in a series yet.');
  const books = sortSeriesBooks(state.books.filter((b) => b.seriesId === series.id));
  if (books.length < 2) throw ERR_EXPORT_SERIES('A series export needs at least 2 books.');
  const safe = (s: string) => s.replace(/[\\/:*?"<>|]/g, '-').trim() || 'book';
  const zip = new JSZip();
  let n = 0;
  for (const book of books) {
    n += 1;
    const snapshot: AppState = {
      ...state,
      activeBookId: book.id,
      frontMatter: {
        ...state.frontMatter,
        title: book.title.trim() || state.frontMatter.title,
      },
    };
    const epub = await buildEpub(snapshot);
    const pdf = await buildPdf(snapshot, '6x9');
    const folder = zip.folder(
      safe(series.name) + '/Book-' + String(n).padStart(2, '0') + '-' + slugify(book.title),
    );
    if (folder) {
      folder.file(slugify(book.title) + '.epub', epub);
      folder.file(slugify(book.title) + '-6x9.pdf', pdf.blob);
    }
    onProgress?.(n, books.length);
  }
  return zip.generateAsync({ type: 'blob' });
}

/** True when this environment can rasterize to a canvas (real browsers). False in jsdom tests. */
function canvas2dAvailable(): boolean {
  try {
    return typeof document !== 'undefined' && document.createElement('canvas').getContext('2d') !== null;
  } catch {
    return false;
  }
}

export interface PdfLayout {
  pageCount: number;
  chapterStartPages: Map<string, number>;
}

type PdfRunMode = 'render' | 'layout';

// Drawing calls that layout mode swallows. Everything else (addPage, fonts,
// VFS, getFont/getFontSize, getTextWidth, splitTextToSize) reaches the real
// doc, so measurement and pagination match render mode exactly.
const LAYOUT_NOOP_METHOD_NAMES = [
  'text',
  'addImage',
  'line',
  'rect',
  'circle',
  'lines',
  'setTextColor',
  'setDrawColor',
  'setFillColor',
  'setLineWidth',
] as const satisfies readonly (keyof jsPDF)[];
const LAYOUT_NOOP_METHODS: ReadonlySet<string> = new Set<string>(LAYOUT_NOOP_METHOD_NAMES);

function createLayoutDoc(doc: jsPDF): jsPDF {
  return new Proxy(doc, {
    // receiver is the proxy. Delegated methods therefore run with `this` set to
    // the proxy, so any drawing they do internally, and any `this` they return
    // for chaining, also goes through the no-op path.
    get(target, prop, receiver: jsPDF): unknown {
      if (typeof prop === 'string' && LAYOUT_NOOP_METHODS.has(prop)) {
        return (): jsPDF => receiver;
      }
      return Reflect.get(target, prop, receiver) as unknown;
    },
  });
}

// Resolves harvested image ids in order. Unsupported formats and missing
// records map to null and push the same warnings as before. withBytes=false
// (layout) skips the base64 encode and leaves dataUrl empty; sizes, format
// and the null fallbacks are unchanged.
async function resolvePdfImages(
  ids: Iterable<string>,
  warnings: string[],
  withBytes: boolean,
): Promise<Map<string, ResolvedPdfImage | null>> {
  const resolved = new Map<string, ResolvedPdfImage | null>();
  for (const imageId of ids) {
    const record = await getImageRecord(imageId);
    if (
      record &&
      (record.mimeType === 'image/jpeg' || record.mimeType === 'image/png' || record.mimeType === 'image/webp')
    ) {
      resolved.set(imageId, {
        dataUrl: withBytes ? 'data:' + record.mimeType + ';base64,' + arrayBufferToBase64(record.data) : '',
        format: record.mimeType === 'image/jpeg' ? 'JPEG' : record.mimeType === 'image/png' ? 'PNG' : 'WEBP',
        widthPt: record.width * 0.75,
        heightPt: record.height * 0.75,
      });
    } else {
      resolved.set(imageId, null);
      if (record) {
        warnings.push(
          'Image "' + imageId + '" uses an unsupported format (' + record.mimeType + '), so a placeholder was drawn in its place.',
        );
      } else {
        warnings.push(
          'Image "' + imageId + '" could not be found, so a placeholder was drawn in its place.',
        );
      }
    }
  }
  return resolved;
}

// Base64 of static /fonts/ files, keyed by spec.file. These files are
// immutable within a session. Custom (IndexedDB) faces are never cached
// because the user can replace them.
const staticPdfFontCache = new Map<string, string>();

/** Test hook: clears the static font cache so fetch mocks apply per test. */
export function resetPdfFontCache(): void {
  staticPdfFontCache.clear();
}

async function loadPdfFontData(spec: PdfFontSpec): Promise<string> {
  if (spec.customId) {
    // Imported face: read the stored bytes instead of fetching /fonts/.
    const buf = await loadCustomFontData(spec.customId);
    if (!buf) throw ERR_EXPORT_FONT_UNAVAILABLE(spec.family, spec.style, 'IndexedDB');
    return arrayBufferToBase64(buf);
  }
  const cached = staticPdfFontCache.get(spec.file);
  if (cached !== undefined) return cached;
  const response = await fetch('/fonts/' + spec.file);
  if (!response.ok) throw ERR_EXPORT_FONT_UNAVAILABLE(spec.family, spec.style, '/fonts/' + spec.file);
  const data = arrayBufferToBase64(await response.arrayBuffer());
  // An empty payload is not cached. The caller still throws on it, and a
  // later export should refetch rather than reuse the bad result.
  if (data !== '') staticPdfFontCache.set(spec.file, data);
  return data;
}

export function buildPdf(rawState: AppState, trim: TrimSize): Promise<PdfResult> {
  return runPdf(rawState, trim, 'render');
}

/** Pass-1 pagination only: page count and chapter start pages, no drawing. */
export function layoutPdf(rawState: AppState, trim: TrimSize): Promise<PdfLayout> {
  return runPdf(rawState, trim, 'layout');
}

function runPdf(rawState: AppState, trim: TrimSize, mode: 'render'): Promise<PdfResult>;
function runPdf(rawState: AppState, trim: TrimSize, mode: 'layout'): Promise<PdfLayout>;
async function runPdf(
  rawState: AppState,
  trim: TrimSize,
  mode: PdfRunMode,
): Promise<PdfResult | PdfLayout> {
  const pdfStartedAt = Date.now();
  try {
  const state = withEffectiveFrontMatter(rawState);
  const matter = orderedMatter(state.frontMatter);
  const theme = normalizeTheme(activeTheme(state));
  const title = bookTitle(state);
  const author = bookAuthor(state);
  const chapters = sortedChapters(state);
  const warnings: string[] = [];
  // Full harvest: chapters, matter pages (front + back), custom fields and
  // ornaments, via collectReferencedImageIds, so a matter-page image token
  // prints in the PDF the same way it already does in the EPUB. The cover
  // id is excluded — it is handled by its own cover-rendering path.
  const pdfImageIds = collectReferencedImageIds(state);
  if (state.cover?.imageId) pdfImageIds.delete(state.cover.imageId);
  // Only the ACTIVE theme's ornament can ever be drawn, and only when a
  // chapter actually has a scene break. The shared harvest above also pulls
  // in every inactive theme's ornament, so remove those ids here — otherwise
  // an unused ornament would warn (or bundle) on every export.
  const hasSceneBreak = state.chapters.some((ch) =>
    splitContentBlocks(ch.content).some((b) => isSceneBreakLine(b)),
  );
  for (const t of state.themes ?? []) {
    if (t.sceneBreakImageId) {
      // Delete whenever the active theme will not draw it. Never drop the
      // id the ACTIVE theme draws when a scene break exists (an inactive
      // theme may share it). The guard is on the id alone, not the type:
      // a text-break theme with a leftover image id must prune it too,
      // otherwise the harvest below still fetches it and warns.
      const neededByActive = hasSceneBreak && theme.sceneBreakType === 'image' && t.sceneBreakImageId === theme.sceneBreakImageId;
      if (!neededByActive) pdfImageIds.delete(t.sceneBreakImageId);
    }
    if (t.chapterHeadingImageId && t.id !== theme.id) {
      // Same sharing rule for heading images: keep the id when a chapter
      // uses it directly, or when it is the active theme's id and some
      // chapter inherits it (no own headingImageId).
      const usedByChapter = state.chapters.some((ch) => ch.headingImageId === t.chapterHeadingImageId);
      const inheritedByChapter =
        t.chapterHeadingImageId === theme.chapterHeadingImageId &&
        state.chapters.some((ch) => !ch.headingImageId);
      if (!usedByChapter && !inheritedByChapter) pdfImageIds.delete(t.chapterHeadingImageId);
    }
  }
  const resolvedImages = await resolvePdfImages(pdfImageIds, warnings, mode === 'render');
  const flourishPng = theme.sceneBreakType === 'flourish' && hasSceneBreak
    ? await renderFlourishToDataUrl(theme.sceneBreakFlourishId ?? '', theme.textColor)
    : null;
  // Warn only on a genuine rasterization failure. Where no canvas 2d context
  // exists at all (jsdom tests), the rasterizer can never succeed, so a
  // warning there would be noise on every clean export.
  if (theme.sceneBreakType === 'flourish' && hasSceneBreak && !flourishPng && canvas2dAvailable()) {
    warnings.push('Scene-break flourish could not be drawn, using the text ornament instead.');
  }
  const size = TRIM_SIZES[trim];
  const parts = [...(state.parts ?? [])].sort((a, b) => a.order - b.order);
  const includeHalfTitle = state.frontMatter.includeHalfTitle ?? false;
  const emittedPartIds = new Set<string>();
  // Same empty-book rule as buildEpub: no chapters AND no author-written
  // custom matter pages (see buildEpub).
  const hasCustomContent = (state.frontMatter.customFields ?? []).some((f) => f.value.trim() !== '');
  if (chapters.length === 0 && !hasCustomContent) throw ERR_EXPORT_NO_CONTENT();
  // 54pt base margin per side plus the inner gutter must leave a usable text block.
  const guardGutter = theme.gutterMargin ?? 0;
  const guardTotalMargin = 54 * 2 + guardGutter;
  if (size.wPt - guardTotalMargin <= 72) throw ERR_EXPORT_MARGIN_OVERFLOW(size.wPt, guardTotalMargin);
  const fontsEmbedded: string[] = [];

  const realDoc = new jsPDF({
    unit: 'pt',
    format: [size.wPt, size.hPt],
    orientation: 'portrait',
    compress: true,
  });
  // Render mode draws on the bare doc, so its output is byte-identical to
  // before. Layout mode routes every call, including those made by helpers
  // that receive `doc`, through the no-draw proxy.
  const doc = mode === 'layout' ? createLayoutDoc(realDoc) : realDoc;

  const specs = pdfFontSpecs(theme);
  const fontBuffers = new Map<string, string>();
  for (const spec of specs) {
    if (!fontBuffers.has(spec.file)) {
      fontBuffers.set(spec.file, await loadPdfFontData(spec));
    }
    const data = fontBuffers.get(spec.file);
    if (!data) throw ERR_EXPORT_FONT_UNAVAILABLE(spec.family, spec.style, '/fonts/' + spec.file);
    doc.addFileToVFS(spec.file, data);
    doc.addFont(spec.file, spec.family, spec.style);
    fontsEmbedded.push(spec.family);
  }
  const bodyFont = theme.bodyFont;
  const headFont = theme.headingFont;

  const pageW = size.wPt;
  const pageH = size.hPt;
  let pageNum = 1;
  const baseMargin = 54; // 0.75in
  const gutter = theme.gutterMargin ?? 0;
  const margin = baseMargin; // vertical positions only
  const lm = () => marginsForPage(pageNum, pageW, baseMargin, gutter).left;
  const rm = () => marginsForPage(pageNum, pageW, baseMargin, gutter).right;
  const tw = () => marginsForPage(pageNum, pageW, baseMargin, gutter).textWidth;
  let chromeOn = true;
  let currentChapterTitle: string | null = null;
  const chapterStartPages = new Map<string, number>();

  function newPage() {
    doc.addPage([size.wPt, size.hPt]);
    pageNum++;
  }

  function footer() {
    if (!chromeOn) return;
    if (!theme.pageNumbers && !theme.runningFooter) return;
    const y = pageH - 28;
    doc.setFont(bodyFont, 'normal');
    doc.setFontSize(8);
    doc.setTextColor(120);
    if (theme.runningFooter) {
      doc.text(author, lm(), y);
    }
    const position = theme.pageNumberPosition ?? 'outside';
    const numberSuppressed = isPageNumberSuppressed({
      chromeOn,
      pageNumbers: theme.pageNumbers,
      isCopyrightPage: pageMap.get('matter:copyright') === pageNum,
      isBlankPage: false,
    });
    if (theme.pageNumbers && !numberSuppressed) {
      doc.text(String(pageNum), pageNumberX(pageNum, position, pageW, lm(), rm()), y, {
        align: pageNumberAlign(pageNum, position),
      });
    }
    doc.setTextColor(0);
  }

  function header() {
    let isChapterFirstPage = false;
    let isFrontMatterPage = false;
    for (const [key, page] of pageMap) {
      if (page !== pageNum) continue;
      if (key.startsWith('chapter:')) {
        isChapterFirstPage = true;
      } else if (key.startsWith('matter:')) {
        const id = key.slice('matter:'.length);
        if (matter.front.some((p) => p.id === id)) isFrontMatterPage = true;
      }
    }
    const headerStyle = theme.headerStyle ?? 'mirrored';
    if (isHeaderSuppressed({
      chromeOn,
      runningHeader: theme.runningHeader,
      headerStyle,
      isChapterFirstPage,
      isFrontMatterPage,
      isBlankPage: false,
    })) return;
    const text = runningHeaderText(pageNum, headerStyle, author, currentChapterTitle, title);
    if (text === null) return;
    doc.setFont(headFont, 'normal');
    doc.setFontSize(8);
    doc.setTextColor(120);
    doc.text(text, lm() + tw() / 2, 30, { align: 'center' });
    doc.setTextColor(0);
  }

  function finishPage() {
    header();
    footer();
  }

  // Render body text with wrapping, indent/space, drop caps, scene breaks.
  // Returns the y position after the last line.
  function renderChapterBody(content: string, startY: number): number {
    const bodySize = theme.bodyFontSize * 0.75;
    const lineH = bodySize * theme.lineSpacing;
    const s2 = resolveSubheadStyle(theme, 2);
    const y = renderStyledParagraphs(doc, content, {
      x: lm(), y: startY, maxWidth: tw(), lineHeight: lineH, pageH, margin,
      bodyFont, bodySize, dropCaps: theme.dropCaps,
      firstLineSmallCaps: theme.firstLineSmallCaps,
      paragraphIndent: theme.paragraphIndent,
      sceneBreakOrnament: theme.sceneBreakOrnament, justify: theme.justifyText !== false, finishPage, newPage,
      subhead: { font: s2.fontFamily, h2Size: s2.sizePx * 0.75, align: s2.align, smallCaps: s2.smallCaps },
      images: resolvedImages,
      ...(theme.sceneBreakType === 'image' && theme.sceneBreakImageId
        ? { sceneBreakImageId: theme.sceneBreakImageId }
        : {}),
      ...(flourishPng ? { sceneBreakFlourish: { dataUrl: flourishPng } } : {}),
    });
    return y;
  }

  function renderChapter(chapter: Chapter, chapterIndex: number) {
    chapterStartPages.set(chapter.id, pageNum);
    currentChapterTitle = plainTitle(chapter.title);
    // Chapter heading
    const headingSize = theme.headingFontSize * 0.75;
    // Heading banner, drawn inline (scaleImageToWidth lives inside
    // renderStyledParagraphs, so the sizing is computed here from widthPt).
    const drawHeadingBanner = (startY: number, ch: Chapter): number => {
      const b = resolveHeadingImage(ch, theme);
      if (!b) return startY;
      const img = resolvedImages.get(b.imageId);
      if (!img) {
        {
          const msg = 'Heading image "' + b.imageId + '" could not be found, so it was skipped.';
          if (!warnings.includes(msg)) warnings.push(msg);
        }
        return startY;
      }
      const ratio = img.widthPt > 0 ? img.heightPt / img.widthPt : 1;
      let w: number;
      let h: number;
      if (b.width === 'spot') {
        w = 120;
        h = w * ratio;
        if (h > 60) {
          const scale = 60 / h;
          w *= scale;
          h *= scale;
        }
      } else {
        w = tw();
        h = w * ratio;
        if (h > 135) {
          const scale = 135 / h;
          w *= scale;
          h *= scale;
        }
      }
      if (startY + h + 12 > pageH - margin) {
        const avail = pageH - margin - startY - 12;
        if (avail < 24) {
          {
            const msg = 'Heading image skipped: no room on page';
            if (!warnings.includes(msg)) warnings.push(msg);
          }
          return startY;
        }
        const scale = avail / h;
        w *= scale;
        h *= scale;
      }
      try {
        doc.addImage(img.dataUrl, img.format, lm() + (tw() - w) / 2, startY, w, h);
      } catch {
        // Corrupt heading image: keep reserved height so pagination matches layout.
      }
      return startY + h + 12 + (b.placement === 'below-title' ? 0 : headingSize);
    };
    const alignLeft = theme.chapterHeadingStyle === 'left';
    const headX = alignLeft ? lm() : pageW / 2;
    const headAlign: 'left' | 'center' = alignLeft ? 'left' : 'center';
    doc.setFont(headFont, 'bold');
    doc.setFontSize(headingSize);
    const headingY = margin + 40;
    if (theme.chapterHeadingStyle === 'ornate') {
      doc.setFontSize(12);
      doc.text('— ❦ —', pageW / 2, headingY - 30, { align: 'center' });
    }
    const lines = chapterHeadingLines(
      chapter.title,
      chapterIndex + 1,
      theme.chapterNumberFormat ?? 'words-title',
    );
    const numberLine = lines.length === 2 ? lines[0] : undefined;
    const titleText = (lines.length === 2 ? lines[1] : lines[0]) ?? chapter.title;
    const banner = resolveHeadingImage(chapter, theme);
    let y = headingY;
    if (banner?.placement === 'above-number') y = drawHeadingBanner(y, chapter);
    if (numberLine !== undefined) {
      doc.setFont(headFont, 'bold');
      doc.setFontSize(headingSize * 0.5);
      doc.text(numberLine, headX, y, { align: headAlign });
      y += headingSize * 0.5 * 1.4;
    }
    if (banner?.placement === 'between-number-and-title') y = drawHeadingBanner(y, chapter);
    doc.setFont(headFont, 'bold');
    doc.setFontSize(headingSize);
    y = drawStyledHeading(doc, titleText, headX, y, tw(), headFont, headingSize, headAlign);
    if (banner?.placement === 'below-title') {
      y += 6;
      y = drawHeadingBanner(y, chapter);
    }
    y = drawChapterEpigraph(doc, chapter, y, tw(), pageW, bodyFont, theme);
    renderChapterBody(chapter.content, y + 24);
  }

  // --- Pass 1: build everything to learn chapter start pages, then rebuild
  // with a real table of contents. (Layout is deterministic, so pass 2 matches.)
  // MODE SEAM: layout mode returns at the end of pass 1, at the
  // `if (mode === 'layout') return …` in the tail. Pass 2 and output are
  // render-only.
  function buildAll(withTocPages: Map<string, number> | null) {
    // Reset document: jsPDF has no reset, so this function is only ever
    // called on a fresh doc by the caller. Kept as a closure for clarity.
    void withTocPages;
  }
  void buildAll;

  // Start-page map recorded on this throwaway pass (title, matter, chapters).
  const pageMap = new Map<string, number>();

  // Cover page
  if (state.cover) {
    // Layout skips the cover fetch and draw. finishPage/newPage below still
    // run, so the page advance matches render mode.
    const resolvedCoverDataUrlThrowaway = mode === 'render' ? await resolveCoverDataUrl(state.cover) : null;
    const cover = resolvedCoverDataUrlThrowaway ? parseCover(resolvedCoverDataUrlThrowaway) : null;
    if (cover && resolvedCoverDataUrlThrowaway) {
      try {
        const format = cover.ext === 'png' ? 'PNG' : cover.ext === 'webp' ? 'WEBP' : 'JPEG';
        const imgW = pageW * 0.8;
        const imgH = imgW * (state.cover.height / Math.max(state.cover.width, 1));
        const h = Math.min(imgH, pageH * 0.8);
        const w = h * (state.cover.width / Math.max(state.cover.height, 1));
        doc.addImage(resolvedCoverDataUrlThrowaway, format, (pageW - w) / 2, (pageH - h) / 2, w, h);
      } catch {
        warnings.push('Cover image could not be placed in the PDF.');
      }
    }
    finishPage();
    newPage();
  }

  // Half-title page: recto, title only, then a mandatory blank verso.
  if (includeHalfTitle) {
    if (pageNum % 2 === 0) newPage(); // advance to a recto page (skipped page stays blank)
    pageMap.set('halftitle', pageNum);
    const prevChrome: boolean = chromeOn;
    chromeOn = false;
    doc.setFont(headFont, 'bold');
    doc.setFontSize(28);
    doc.text(title.toUpperCase(), pageW / 2, pageH * 0.35, { align: 'center', maxWidth: tw() });
    finishPage();
    chromeOn = prevChrome;
    newPage(); // blank verso (no finishPage, so no chrome)
    newPage(); // advance past the blank verso so the title page lands on a recto
  }

  // Title page
  pageMap.set('title', pageNum);
  doc.setFont(headFont, 'bold');
  doc.setFontSize(28);
  doc.text(title, pageW / 2, pageH * 0.4, { align: 'center', maxWidth: tw() });
  doc.setFont(bodyFont, 'normal');
  doc.setFontSize(14);
  doc.text(author, pageW / 2, pageH * 0.4 + 40, { align: 'center' });
  finishPage();
  newPage();

  for (const p of matter.front) {
    pageMap.set('matter:' + p.id, pageNum);
    renderMatterPdf(doc, p, { bodyFont, pageNum, baseMargin, gutter, pageW, pageH, images: resolvedImages, newPage, finishPage });
    finishPage();
    newPage();
  }

  // Virtual TOC pages: pass 2 renders a real TOC of visualTocPageCount(...)
  // pages here. Advancing pageNum by the same amount keeps chapter start
  // pages — and recto parity — identical between the two passes, so the
  // page numbers in pageMap are already final and the TOC needs no shift.
  // Without this, the TOC flips a chapter from an even to an odd start
  // page and every TOC number after it lands one page late.
  // Virtual TOC pages: pass 2 renders pdfTocEntries(state, theme, pageMap)
  // here. Reserving the same line count keeps chapter start pages — and
  // recto parity — identical between the two passes. The list is built from
  // an empty pageMap here; only its rendered line count matters.
  // The reservation is counted in RENDERED LINES, not entries (S10 / FM-X):
  // long labels wrap onto several lines in pass 2, so reserving by entry
  // count would undercount and shift every chapter start page after the
  // TOC. Lines are measured here with the same layoutTocLeader helper and
  // the same per-entry font/size as pass 2. The page-number width reserved
  // for wrapping is the width of '9999' in both passes — pass 1 cannot know
  // real page numbers yet, and a shared reservation is what makes the two
  // passes agree exactly.
  const tocEntriesForMeasure = pdfTocEntries(state, theme, new Map());
  if (tocEntriesForMeasure.length > 0) {
    const savedFont = doc.getFont();
    const savedSize = doc.getFontSize();
    let tocLineCount = 0;
    for (const e of tocEntriesForMeasure) {
      const indent = e.level === 1 ? 12 : e.level === 2 ? 24 : 0;
      const availW = tw() - indent;
      if (e.style === 'part') {
        doc.setFont(headFont, 'bold');
        doc.setFontSize(12);
        const reserveW = doc.getTextWidth('9999');
        tocLineCount += layoutTocLeader(
          e.label.toUpperCase(),
          availW,
          reserveW,
          (s) => doc.getTextWidth(s),
          reserveW,
        ).lines.length;
      } else {
        doc.setFont(bodyFont, 'normal');
        doc.setFontSize(e.style === 'subhead' ? 9 : 11);
        const reserveW = doc.getTextWidth('9999');
        tocLineCount += layoutTocLeader(
          e.label,
          availW,
          reserveW,
          (s) => doc.getTextWidth(s),
          reserveW,
        ).lines.length;
      }
    }
    doc.setFont(savedFont.fontName ?? 'helvetica', savedFont.fontStyle ?? 'normal');
    doc.setFontSize(savedSize);
    const tocPages = visualTocPageCount(tocLineCount, pageH, margin);
    for (let k = 0; k < tocPages; k++) newPage();
  }

  // First, render chapters to learn their start pages. ONE loop over the shared
  // linear part/chapter stream (readingSequence) so pass 1, pass 2 and the
  // printed TOC agree on every divider position (FM-A).
  const partChapterItems = readingSequence(state).filter(
    (item) => item.kind === 'part' || item.kind === 'chapter',
  );
  // FM-D: track whether the current page is still blank. The front matter ends
  // leaving a fresh page, so the flag starts true (initializing it false would
  // add a blank page before the first divider and shift page numbers).
  let freshPage = true;
  for (let s = 0; s < partChapterItems.length; s++) {
    const item = partChapterItems[s];
    if (!item) continue;
    if (item.kind === 'part') {
      const part = parts.find((p) => p.id === item.part.id);
      if (!part || emittedPartIds.has(part.id)) continue;
      emittedPartIds.add(part.id);
      // A divider only advances when the page already holds content.
      if (!freshPage) {
        newPage();
        freshPage = true;
      }
      if (pageNum % 2 === 0) newPage(); // divider starts on a recto page
      freshPage = true;
      pageMap.set('part:' + part.id, pageNum);
      const prevChrome: boolean = chromeOn;
      chromeOn = false;
      const partTitle = part.title.trim() || 'Untitled';
      const partSubtitle = (part.subtitle ?? '').trim();
      doc.setFont(headFont, 'normal');
      doc.setFontSize(12);
      doc.text('PART ' + toRoman(part.number), pageW / 2, pageH * 0.38, { align: 'center' });
      doc.setFont(headFont, 'bold');
      doc.setFontSize(theme.headingFontSize * 0.75);
      doc.text(partTitle, pageW / 2, pageH * 0.38 + 36, { align: 'center', maxWidth: tw() });
      if (partSubtitle) {
        doc.setFont(bodyFont, 'italic');
        doc.setFontSize(12);
        doc.text(partSubtitle, pageW / 2, pageH * 0.38 + 60, { align: 'center', maxWidth: tw() });
      }
      finishPage();
      chromeOn = prevChrome;
      freshPage = false;
      newPage(); // blank verso (no finishPage, so no chrome)
      freshPage = true;
      // Second advance only when a chapter follows: another divider brings its
      // own fresh-page check + recto rule, and a trailing divider is followed by
      // the back-matter loop's leading newPage().
      const next = partChapterItems[s + 1];
      if (next && next.kind === 'chapter') {
        newPage(); // advance past the blank verso so the chapter starts on a recto
        freshPage = true;
      }
    } else if (item.kind === 'chapter') {
      const ch = item.chapter;
      // Heading numbering uses the index over sorted chapters, not stream position.
      const i = chapters.indexOf(ch);
      // Recto chapter starts: insert an unnumbered blank verso if needed.
      if (needsRectoBlank(pageNum, theme.rectoChapterStarts ?? false)) {
        newPage();
        freshPage = true;
      }
      pageMap.set('chapter:' + ch.id, pageNum);
      renderChapter(ch, i);
      finishPage();
      freshPage = false;
      // Start each chapter on a fresh page, except after the last stream item.
      if (s !== partChapterItems.length - 1) {
        newPage();
        freshPage = true;
      }
    }
  }

  // Back matter — mirrors renderFullPdf so the recorded pages match.
  currentChapterTitle = null;
  const series = seriesPage(state);
  const backPages = series ? [...matter.back, series] : matter.back;
  for (const p of backPages) {
    newPage();
    pageMap.set('matter:' + p.id, pageNum);
    renderMatterPdf(doc, p, { bodyFont, pageNum, baseMargin, gutter, pageW, pageH, images: resolvedImages, newPage, finishPage });
    finishPage();
  }

  // MODE SEAM: layout ends here. Pass 1 adds the same physical pages as pass 2
  // (the TOC is reserved with real newPage() calls), and renderFullPdf neither
  // trims nor pads, so this count equals render's doc2.getNumberOfPages().
  if (mode === 'layout') {
    const chapterStartPages = new Map<string, number>();
    for (const [key, page] of pageMap) {
      if (key.startsWith('chapter:')) chapterStartPages.set(key.slice('chapter:'.length), page);
    }
    const pageCount = doc.getNumberOfPages();
    logger.info('PDF', 'PDF layout computed', { pageCount, chapters: chapterStartPages.size, durationMs: Date.now() - pdfStartedAt });
    return { pageCount, chapterStartPages };
  }

  // Rebuild from scratch with TOC page numbers. (Deterministic layout.)
  const doc2 = new jsPDF({ unit: 'pt', format: [size.wPt, size.hPt], orientation: 'portrait', compress: true });
  for (const spec of specs) {
    const data = fontBuffers.get(spec.file);
    if (!data) throw ERR_EXPORT_FONT_UNAVAILABLE(spec.family, spec.style, '/fonts/' + spec.file);
    doc2.addFileToVFS(spec.file, data);
    doc2.addFont(spec.file, spec.family, spec.style);
  }
  // Re-run the same layout on doc2 by swapping the active doc.
  // (We do this by re-executing the same code path via a shared helper.)
  const result = await renderFullPdf(doc2, state, theme, trim, pageMap, bodyFont, headFont, warnings, resolvedImages, flourishPng);
  void doc;
  logger.info('PDF', 'PDF export completed', { pageCount: result.pageCount, bytes: result.blob.size, durationMs: Date.now() - pdfStartedAt });
  return result;
  } catch (err) {
    logger.error('PDF', 'PDF export failed', err instanceof Error ? err : new Error(String(err)), { stage: 'build' });
    throw err;
  }
}

async function renderFullPdf(
  doc: jsPDF,
  state: AppState,
  themeIn: ThemeSettings,
  trim: TrimSize,
  pageMap: Map<string, number>,
  bodyFont: string,
  headFont: string,
  warnings: string[],
  images: Map<string, ResolvedPdfImage | null>,
  flourishPng: string | null,
): Promise<PdfResult> {
  const theme = normalizeTheme(themeIn);
  const title = bookTitle(state);
  const author = bookAuthor(state);
  const chapters = sortedChapters(state);
  const matter = orderedMatter(state.frontMatter);
  const parts = [...(state.parts ?? [])].sort((a, b) => a.order - b.order);
  const includeHalfTitle = state.frontMatter.includeHalfTitle ?? false;
  const emittedPartIds = new Set<string>();
  const size = TRIM_SIZES[trim];
  const pageW = size.wPt;
  const pageH = size.hPt;
  let pageNum = 1;
  const baseMargin = 54;
  const gutter = theme.gutterMargin ?? 0;
  const margin = baseMargin; // vertical positions only
  const lm = () => marginsForPage(pageNum, pageW, baseMargin, gutter).left;
  const rm = () => marginsForPage(pageNum, pageW, baseMargin, gutter).right;
  const tw = () => marginsForPage(pageNum, pageW, baseMargin, gutter).textWidth;
  let chromeOn = true; // running header/footer off on cover + title pages
  let currentChapterTitle: string | null = null;

  function newPage() {
    doc.addPage([size.wPt, size.hPt]);
    pageNum++;
  }
  function footer() {
    if (!chromeOn) return;
    if (!theme.pageNumbers && !theme.runningFooter) return;
    const y = pageH - 28;
    doc.setFont(bodyFont, 'normal');
    doc.setFontSize(8);
    doc.setTextColor(120);
    if (theme.runningFooter) doc.text(author, lm(), y);
    const position = theme.pageNumberPosition ?? 'outside';
    const numberSuppressed = isPageNumberSuppressed({
      chromeOn,
      pageNumbers: theme.pageNumbers,
      isCopyrightPage: pageMap.get('matter:copyright') === pageNum,
      isBlankPage: false,
    });
    if (theme.pageNumbers && !numberSuppressed) {
      doc.text(String(pageNum), pageNumberX(pageNum, position, pageW, lm(), rm()), y, {
        align: pageNumberAlign(pageNum, position),
      });
    }
    doc.setTextColor(0);
  }
  function header() {
    let isChapterFirstPage = false;
    let isFrontMatterPage = false;
    for (const [key, page] of pageMap) {
      if (page !== pageNum) continue;
      if (key.startsWith('chapter:')) {
        isChapterFirstPage = true;
      } else if (key.startsWith('matter:')) {
        const id = key.slice('matter:'.length);
        if (matter.front.some((p) => p.id === id)) isFrontMatterPage = true;
      }
    }
    const headerStyle = theme.headerStyle ?? 'mirrored';
    if (isHeaderSuppressed({
      chromeOn,
      runningHeader: theme.runningHeader,
      headerStyle,
      isChapterFirstPage,
      isFrontMatterPage,
      isBlankPage: false,
    })) return;
    const text = runningHeaderText(pageNum, headerStyle, author, currentChapterTitle, title);
    if (text === null) return;
    doc.setFont(headFont, 'normal');
    doc.setFontSize(8);
    doc.setTextColor(120);
    doc.text(text, lm() + tw() / 2, 30, { align: 'center' });
    doc.setTextColor(0);
  }
  function finishPage() {
    header();
    footer();
  }
  function matterCtx() {
    return {
      bodyFont, pageNum, baseMargin, gutter, pageW, pageH,
      images, newPage, finishPage,
    };
  }
  function renderBody(content: string, startY: number): number {
    const bodySize = theme.bodyFontSize * 0.75;
    const lineH = bodySize * theme.lineSpacing;
    const s2 = resolveSubheadStyle(theme, 2);
    const y = renderStyledParagraphs(doc, content, {
      x: lm(), y: startY, maxWidth: tw(), lineHeight: lineH, pageH, margin,
      bodyFont, bodySize, dropCaps: theme.dropCaps,
      firstLineSmallCaps: theme.firstLineSmallCaps,
      paragraphIndent: theme.paragraphIndent,
      sceneBreakOrnament: theme.sceneBreakOrnament, justify: theme.justifyText !== false, finishPage, newPage,
      subhead: { font: s2.fontFamily, h2Size: s2.sizePx * 0.75, align: s2.align, smallCaps: s2.smallCaps },
      images,
      ...(theme.sceneBreakType === 'image' && theme.sceneBreakImageId
        ? { sceneBreakImageId: theme.sceneBreakImageId }
        : {}),
      ...(flourishPng ? { sceneBreakFlourish: { dataUrl: flourishPng } } : {}),
    });
    return y;
  }

  chromeOn = false;
  if (state.cover) {
    const resolvedCoverDataUrlReal = await resolveCoverDataUrl(state.cover);
    const cover = resolvedCoverDataUrlReal ? parseCover(resolvedCoverDataUrlReal) : null;
    if (cover && resolvedCoverDataUrlReal) {
      try {
        const format = cover.ext === 'png' ? 'PNG' : cover.ext === 'webp' ? 'WEBP' : 'JPEG';
        const imgH = pageH * 0.8;
        const imgW = imgH * (state.cover.width / Math.max(state.cover.height, 1));
        const w = Math.min(imgW, pageW * 0.8);
        const h = w * (state.cover.height / Math.max(state.cover.width, 1));
        doc.addImage(resolvedCoverDataUrlReal, format, (pageW - w) / 2, (pageH - h) / 2, w, h);
      } catch {
        warnings.push('Cover image could not be placed in the PDF.');
      }
    }
    finishPage();
    newPage();
  }

  // Half-title page: recto, title only, then a mandatory blank verso.
  if (includeHalfTitle) {
    if (pageNum % 2 === 0) newPage(); // advance to a recto page (skipped page stays blank)
    const prevChrome: boolean = chromeOn;
    chromeOn = false;
    doc.setFont(headFont, 'bold');
    doc.setFontSize(28);
    doc.text(title.toUpperCase(), pageW / 2, pageH * 0.35, { align: 'center', maxWidth: tw() });
    finishPage();
    chromeOn = prevChrome;
    newPage(); // blank verso (no finishPage, so no chrome)
    newPage(); // advance past the blank verso so the title page lands on a recto
  }

  doc.setFont(headFont, 'bold');
  doc.setFontSize(28);
  doc.text(title, pageW / 2, pageH * 0.4, { align: 'center', maxWidth: tw() });
  doc.setFont(bodyFont, 'normal');
  doc.setFontSize(14);
  doc.text(author, pageW / 2, pageH * 0.4 + 40, { align: 'center' });
  finishPage();
  newPage();
  chromeOn = true;

  for (const p of matter.front) {
    renderMatterPdf(doc, p, matterCtx());
    finishPage();
    newPage();
  }

  // Visual table of contents. Page numbers come from pass 1, which already
  // advanced past virtual TOC pages (same entry list, same count), so
  // pageMap holds final numbers and no shift is applied here.
  const pdfEntries = pdfTocEntries(state, theme, pageMap);
  if (pdfEntries.length > 0) {
    const firstY = margin + 60;
    const lineH = 20;
    const rowsPerPage = tocRowsPerPage(pageH, margin);
    console.assert(
      firstY + rowsPerPage * lineH <= pageH - margin,
      'TOC rows overflow page: tocRowsPerPage disagrees with pass-2 geometry',
    );
    doc.setFont(headFont, 'bold');
    doc.setFontSize(18);
    doc.text('Contents', lm(), margin + 20);
    let rowOnPage = 0;
    for (const e of pdfEntries) {
      const indent = e.level === 1 ? 12 : e.level === 2 ? 24 : 0;
      const availW = tw() - indent;
      const num = String(e.page);
      if (e.style === 'part') {
        // Parts: bold uppercase, page number, no dot leaders — but long
        // labels still wrap (same helper, dots ignored).
        doc.setFont(headFont, 'bold');
        doc.setFontSize(12);
        const numW = doc.getTextWidth(num);
        const wrapNumW = doc.getTextWidth('9999'); // same reservation as pass 1
        const { lines } = layoutTocLeader(
          e.label.toUpperCase(),
          availW,
          numW,
          (s) => doc.getTextWidth(s),
          wrapNumW,
        );
        for (const line of lines) {
          if (rowOnPage === rowsPerPage) {
            finishPage();
            newPage();
            rowOnPage = 0;
          }
          const tocY = firstY + rowOnPage * lineH;
          doc.text(line, lm() + indent, tocY);
          doc.text(num, pageW - rm(), tocY, { align: 'right' });
          rowOnPage++;
        }
      } else {
        doc.setFont(bodyFont, 'normal');
        doc.setFontSize(e.style === 'subhead' ? 9 : 11);
        const numW = doc.getTextWidth(num);
        const wrapNumW = doc.getTextWidth('9999'); // same reservation as pass 1
        const { lines, dots } = layoutTocLeader(
          e.label,
          availW,
          numW,
          (s) => doc.getTextWidth(s),
          wrapNumW,
        );
        for (let li = 0; li < lines.length; li++) {
          if (rowOnPage === rowsPerPage) {
            finishPage();
            newPage();
            rowOnPage = 0;
          }
          const tocY = firstY + rowOnPage * lineH;
          const line = lines[li] ?? '';
          const last = li === lines.length - 1;
          doc.text(line, lm() + indent, tocY);
          if (last && dots > 0) {
            doc.text('.'.repeat(dots), lm() + indent + doc.getTextWidth(line) + 4, tocY);
          }
          if (last) doc.text(num, pageW - rm(), tocY, { align: 'right' });
          rowOnPage++;
        }
      }
    }
    finishPage();
    newPage();
  }

  // ONE loop over the shared linear part/chapter stream (readingSequence), kept
  // paging-identical to pass 1 (FM-A).
  const partChapterItems = readingSequence(state).filter(
    (item) => item.kind === 'part' || item.kind === 'chapter',
  );
  // FM-D: track whether the current page is still blank. The front matter ends
  // leaving a fresh page, so the flag starts true (initializing it false would
  // add a blank page before the first divider and shift page numbers).
  let freshPage = true;
  for (let s = 0; s < partChapterItems.length; s++) {
    const item = partChapterItems[s];
    if (!item) continue;
    if (item.kind === 'part') {
      const part = parts.find((p) => p.id === item.part.id);
      if (!part || emittedPartIds.has(part.id)) continue;
      emittedPartIds.add(part.id);
      // A divider only advances when the page already holds content.
      if (!freshPage) {
        newPage();
        freshPage = true;
      }
      if (pageNum % 2 === 0) newPage(); // divider starts on a recto page
      freshPage = true;
      const prevChrome: boolean = chromeOn;
      chromeOn = false;
      const partTitle = part.title.trim() || 'Untitled';
      const partSubtitle = (part.subtitle ?? '').trim();
      doc.setFont(headFont, 'normal');
      doc.setFontSize(12);
      doc.text('PART ' + toRoman(part.number), pageW / 2, pageH * 0.38, { align: 'center' });
      doc.setFont(headFont, 'bold');
      doc.setFontSize(theme.headingFontSize * 0.75);
      doc.text(partTitle, pageW / 2, pageH * 0.38 + 36, { align: 'center', maxWidth: tw() });
      if (partSubtitle) {
        doc.setFont(bodyFont, 'italic');
        doc.setFontSize(12);
        doc.text(partSubtitle, pageW / 2, pageH * 0.38 + 60, { align: 'center', maxWidth: tw() });
      }
      finishPage();
      chromeOn = prevChrome;
      freshPage = false;
      newPage(); // blank verso (no finishPage, so no chrome)
      freshPage = true;
      // Second advance only when a chapter follows (see pass 1).
      const next = partChapterItems[s + 1];
      if (next && next.kind === 'chapter') {
        newPage(); // advance past the blank verso so the chapter starts on a recto
        freshPage = true;
      }
    } else if (item.kind === 'chapter') {
      const ch = item.chapter;
      // Heading numbering uses the index over sorted chapters, not stream position.
      const i = chapters.indexOf(ch);
      // Recto chapter starts: insert an unnumbered blank verso if needed.
      if (needsRectoBlank(pageNum, theme.rectoChapterStarts ?? false)) {
        newPage();
        freshPage = true;
      }
      currentChapterTitle = plainTitle(ch.title);
      const headingSize = theme.headingFontSize * 0.75;
      const drawHeadingBanner2 = (startY: number, ch2: Chapter): number => {
        const b = resolveHeadingImage(ch2, theme);
        if (!b) return startY;
        const img = images.get(b.imageId);
        if (!img) {
          const msg = 'Heading image "' + b.imageId + '" could not be found, so it was skipped.';
          if (!warnings.includes(msg)) warnings.push(msg);
          return startY;
        }
        const ratio = img.widthPt > 0 ? img.heightPt / img.widthPt : 1;
        let w: number;
        let h: number;
        if (b.width === 'spot') {
          w = 120;
          h = w * ratio;
          if (h > 60) {
            const scale = 60 / h;
            w *= scale;
            h *= scale;
          }
        } else {
          w = tw();
          h = w * ratio;
          if (h > 135) {
            const scale = 135 / h;
            w *= scale;
            h *= scale;
          }
        }
        if (startY + h + 12 > pageH - margin) {
          const avail = pageH - margin - startY - 12;
          if (avail < 24) {
            const msg = 'Heading image skipped: no room on page';
            if (!warnings.includes(msg)) warnings.push(msg);
            return startY;
          }
          const scale = avail / h;
          w *= scale;
          h *= scale;
        }
        try {
          doc.addImage(img.dataUrl, img.format, lm() + (tw() - w) / 2, startY, w, h);
        } catch {
          // Corrupt heading image: keep reserved height so pagination matches layout.
        }
        return startY + h + 12 + (b.placement === 'below-title' ? 0 : headingSize);
      };
      const alignLeft = theme.chapterHeadingStyle === 'left';
      const headX = alignLeft ? lm() : pageW / 2;
      const headAlign: 'left' | 'center' = alignLeft ? 'left' : 'center';
      doc.setFont(headFont, 'bold');
      doc.setFontSize(headingSize);
      const headingY = margin + 40;
      if (theme.chapterHeadingStyle === 'ornate') {
        doc.setFontSize(12);
        doc.text('— ❦ —', pageW / 2, headingY - 30, { align: 'center' });
      }
      const lines = chapterHeadingLines(
        ch.title,
        i + 1,
        theme.chapterNumberFormat ?? 'words-title',
      );
      const numberLine = lines.length === 2 ? lines[0] : undefined;
      const titleText = (lines.length === 2 ? lines[1] : lines[0]) ?? ch.title;
      const banner2 = resolveHeadingImage(ch, theme);
      let y = headingY;
      if (banner2?.placement === 'above-number') y = drawHeadingBanner2(y, ch);
      if (numberLine !== undefined) {
        doc.setFont(headFont, 'bold');
        doc.setFontSize(headingSize * 0.5);
        doc.text(numberLine, headX, y, { align: headAlign });
        y += headingSize * 0.5 * 1.4;
      }
      if (banner2?.placement === 'between-number-and-title') y = drawHeadingBanner2(y, ch);
      doc.setFont(headFont, 'bold');
      doc.setFontSize(headingSize);
      y = drawStyledHeading(doc, titleText, headX, y, tw(), headFont, headingSize, headAlign);
      if (banner2?.placement === 'below-title') {
        y += 6;
        y = drawHeadingBanner2(y, ch);
      }
      y = drawChapterEpigraph(doc, ch, y, tw(), pageW, bodyFont, theme);
      renderBody(ch.content, y + 24);
      finishPage();
      freshPage = false;
      if (s !== partChapterItems.length - 1) {
        newPage();
        freshPage = true;
      }
    }
  }

  currentChapterTitle = null;
  const series = seriesPage(state);
  const backPages = series ? [...matter.back, series] : matter.back;
  for (const p of backPages) {
    newPage();
    renderMatterPdf(doc, p, matterCtx());
    finishPage();
  }

  const blob = doc.output('blob');
  return {
    blob,
    pageCount: doc.getNumberOfPages(),
    fontsEmbedded: [...new Set([bodyFont, headFont])],
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Download helper + project zip (backup)
// ---------------------------------------------------------------------------

/**
 * Hand a finished export to the user.
 *
 * Web: unchanged DOM-anchor download.
 * Native iOS: write the blob into the app cache and open the share sheet.
 * Every Capacitor module is loaded lazily *inside* the native guard so the
 * web bundle never touches native code, and so this module never risks a
 * duplicate top-level import of `./logger` / `./errors`.
 */
export async function downloadBlob(blob: Blob, filename: string): Promise<void> {
  const { Capacitor } = await import('@capacitor/core');

  if (Capacitor.isNativePlatform()) {
    const { logger } = await import('./logger');
    try {
      const { Filesystem, Directory } = await import('@capacitor/filesystem');
      const { Share } = await import('@capacitor/share');

      // Blob -> base64 via FileReader: works in jsdom (no Blob.arrayBuffer
      // there) and in WKWebView. Strip the `data:*;base64,` prefix.
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = reader.result;
          if (typeof result !== 'string') {
            reject(new Error('Could not read the export file.'));
            return;
          }
          const comma = result.indexOf(',');
          resolve(comma >= 0 ? result.slice(comma + 1) : result);
        };
        reader.onerror = () => {
          reject(reader.error ?? new Error('Could not read the export file.'));
        };
        reader.readAsDataURL(blob);
      });

      await Filesystem.writeFile({
        path: filename,
        directory: Directory.Cache,
        data: base64,
      });
      const uri = await Filesystem.getUri({
        path: filename,
        directory: Directory.Cache,
      });
      await Share.share({
        title: filename,
        url: uri.uri,
        dialogTitle: 'Share your book',
      });
    } catch {
      // No DOM download exists on iOS — surface a recoverable AppError instead.
      const { ERR_IOS_SHARE_FAILED } = await import('./errors');
      throw ERR_IOS_SHARE_FAILED(filename);
    }
    try {
      logger.info('IOS_BRIDGE', 'Shared export via iOS share sheet', { filename });
    } catch {
      // Logging must never break an otherwise successful export.
    }
    return;
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function buildProjectZip(state: AppState): Promise<Blob> {
  const zip = new JSZip();
  const { cover, ...rest } = state;
  zip.file('dovepress-project.json', JSON.stringify(rest, null, 2));
  if (cover) {
    const resolvedCoverDataUrl = await resolveCoverDataUrl(cover);
    const parsed = resolvedCoverDataUrl ? parseCover(resolvedCoverDataUrl) : null;
    if (parsed) {
      zip.file('cover.' + parsed.ext, base64ToUint8(parsed.base64));
      zip.file(
        'cover.json',
        JSON.stringify({ fileName: cover.fileName, width: cover.width, height: cover.height, ext: parsed.ext }),
      );
    }
  }
  // Chapter images + the scene-break ornament ride along too, so a ZIP
  // restore on a new machine doesn't leave every chapter image as a box.
  // Themes themselves are NOT carried here: a restored ornament may sit
  // unreferenced until the author re-picks that theme after restoring.
  {
    const ids = collectReferencedImageIds(state);
    if (cover?.imageId) ids.delete(cover.imageId);
    const manifest: Array<{ id: string; fileName: string; mimeType: string; width: number; height: number; ext: string }> = [];
    for (const id of ids) {
      let record;
      try {
        record = await getImageRecord(id);
      } catch {
        record = null;
      }
      if (!record) continue;
      const ext = record.mimeType === 'image/png' ? 'png' : record.mimeType === 'image/webp' ? 'webp' : 'jpg';
      zip.file(`images/${id}.${ext}`, record.data);
      manifest.push({ id, fileName: record.fileName, mimeType: record.mimeType, width: record.width, height: record.height, ext });
    }
    if (manifest.length > 0) {
      zip.file('images.json', JSON.stringify(manifest, null, 2));
    }
  }
  return zip.generateAsync({ type: 'blob' });
}
