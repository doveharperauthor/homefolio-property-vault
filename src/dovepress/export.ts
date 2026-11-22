// DovePress export engine — EPUB 3 + ebook PDF, all client-side.
// EPUB: built with JSZip, valid EPUB 3 structure.
// PDF and EPUB embed the selected open fonts shipped in public/fonts/.
// No bleed, no crop marks — ebook only.

import JSZip from 'jszip';
import { jsPDF } from 'jspdf';
import type { AppState, Chapter, ThemeSettings } from './types';
import {
  withEffectiveFrontMatter,
  orderedMatter,
  seriesPage,
  activeSeries,
  sortSeriesBooks,
  type MatterPage,
} from './frontMatter';
import { FONT_FILES } from './fontCatalog';
import { DEFAULT_THEMES } from './themes';
import { markdownToHtmlInline, parseInlineFormatting } from './markdownInline';
import { plainTitle } from './chapterFormat';
import { isSceneBreakLine } from './chapterDetector';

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
  const m = /^data:(image\/(?:jpeg|png));base64,(.+)$/.exec(dataUrl);
  if (!m?.[1] || !m[2]) return null;
  return { mime: m[1], ext: m[1] === 'image/png' ? 'png' : 'jpg', base64: m[2] };
}

function base64ToUint8(base64: string): Uint8Array {
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function activeTheme(state: AppState): ThemeSettings {
  return (
    state.themes.find((t) => t.id === state.activeThemeId) ?? state.themes[0] ?? DEFAULT_THEMES[0] ?? (() => { throw ERR_EXPORT_NO_THEME(); })()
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
    'img.cover { max-width: 100%; max-height: 100%; }',
  ]
    .filter(Boolean)
    .join('\n');
}

function chapterXhtml(chapter: Chapter, theme: ThemeSettings, index: number): string {
  const lines = chapterHeadingLines(
    chapter.title,
    index + 1,
    theme.chapterNumberFormat ?? 'words-title',
  );
  const heading =
    lines.length === 2
      ? '<p class="chapter-number">' +
        escapeXml(lines[0] ?? chapter.title) +
        '</p><h1>' +
        markdownToHtmlInline(lines[1] ?? chapter.title) +
        '</h1>'
      : '<h1>' + markdownToHtmlInline(lines[0] ?? chapter.title) + '</h1>';
  const epi = chapter.epigraph
    ? '<p class="epigraph">' + markdownToHtmlInline(chapter.epigraph) + '</p>\n'
    : '';
  const sub = chapter.subtitle
    ? '<p class="subtitle">' + markdownToHtmlInline(chapter.subtitle) + '</p>\n'
    : '';
  const paras = splitParagraphs(chapter.content);
  const body = paras
    .map((p, i) => {
      if (isSceneBreak(p)) {
        return '<p class="scene-break">' + escapeXml(theme.sceneBreakOrnament || p) + '</p>';
      }
      const cls: string[] = [];
      if (i === 0) cls.push('first');
      if (i === 0 && theme.dropCaps) cls.push('dropcap');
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

function visualTocXhtml(title: string, entries: { href: string; label: string }[]): string {
  return simpleXhtml(
    'Contents',
    '<h1>Contents</h1><ol>' +
      entries.map((e) => '<li><a href="' + e.href + '">' + escapeXml(e.label) + '</a></li>').join('') +
      '</ol>',
  );
}

export async function buildEpub(rawState: AppState): Promise<Blob> {
  const state = withEffectiveFrontMatter(rawState);
  const matter = orderedMatter(state.frontMatter);
  const series = seriesPage(state);
  const backMatter = series ? [...matter.back, series] : matter.back;
  const theme = normalizeTheme(activeTheme(state));
  const title = bookTitle(state);
  const author = bookAuthor(state);
  const chapters = sortedChapters(state);
  // Empty book: no chapters AND no author-written custom matter pages.
  // Built-in front-matter text (dedication/copyright/about) alone does
  // not count — but a custom page (e.g. a newsletter back-matter page)
  // is real content and must still export.
  const hasCustomContent = (state.frontMatter.customFields ?? []).some((f) => f.value.trim() !== '');
  if (chapters.length === 0 && !hasCustomContent) throw ERR_EXPORT_NO_CONTENT();
  let cover = state.cover ? parseCover(state.cover.dataUrl) : null;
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
  manifest.push('<item id="titlepage" href="title.xhtml" media-type="application/xhtml+xml"/>');
  spine.push('<itemref idref="titlepage"/>');
  const matterFiles = [...matter.front, ...backMatter].map((p, i) => ({ page: p, id: 'matter' + i, href: 'matter-' + i + '.xhtml' }));
  const visualTocEntries: { href: string; label: string }[] = [];
  if (theme.includeVisualToc) {
    manifest.push('<item id="vtoc" href="toc.xhtml" media-type="application/xhtml+xml"/>');
    spine.push('<itemref idref="vtoc"/>');
    visualTocEntries.push({ href: 'title.xhtml', label: plainTitle(title) });
    for (const m of matterFiles.slice(0, matter.front.length)) {
      visualTocEntries.push({ href: m.href, label: plainTitle(m.page.label) });
    }
    chapters.forEach((ch, i) => {
      if (!isTocChapter(ch)) return;
      visualTocEntries.push({
        href: 'chapter-' + (i + 1) + '.xhtml',
        label: plainTitle(
          chapterHeadingLines(ch.title, i + 1, theme.chapterNumberFormat).join(' — '),
        ),
      });
    });
    for (const m of matterFiles.slice(matter.front.length)) {
      visualTocEntries.push({ href: m.href, label: plainTitle(m.page.label) });
    }
  }
  const pushMatter = (list: typeof matterFiles) =>
    list.forEach((m) => {
      manifest.push('<item id="' + m.id + '" href="' + m.href + '" media-type="application/xhtml+xml"/>');
      spine.push('<itemref idref="' + m.id + '"/>');
    });
  pushMatter(matterFiles.slice(0, matter.front.length));
  chapters.forEach((_ch, i) => {
    const id = 'ch' + (i + 1);
    manifest.push('<item id="' + id + '" href="chapter-' + (i + 1) + '.xhtml" media-type="application/xhtml+xml"/>');
    spine.push('<itemref idref="' + id + '"/>');
  });
  pushMatter(matterFiles.slice(matter.front.length));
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

  const navPoints = chapters
    .flatMap((ch, i) =>
      isTocChapter(ch)
        ? ['<li><a href="chapter-' + (i + 1) + '.xhtml">' + escapeXml(plainTitle(ch.title)) + '</a></li>']
        : [],
    )
    .join('\n');
  const nav =
    '<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><h1>Contents</h1><ol>\n' +
    navPoints +
    '\n</ol></nav></body></html>';

  const ncxPoints = chapters
    .flatMap((ch, i) =>
      isTocChapter(ch)
        ? [
            '<navPoint id="np' + (i + 1) + '" playOrder="' + (i + 1) + '"><navLabel><text>' +
            escapeXml(plainTitle(ch.title)) +
            '</text></navLabel><content src="chapter-' + (i + 1) + '.xhtml"/></navPoint>',
          ]
        : [],
    )
    .join('\n');
  const ncx =
    '<?xml version="1.0" encoding="utf-8"?>\n<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="' +
    escapeXml(uuid) +
    '"/><meta name="dtb:depth" content="1"/><meta name="dtb:totalPageCount" content="0"/><meta name="dtb:maxPageNumber" content="0"/></head><docTitle><text>' +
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
  for (const family of new Set([theme.bodyFont, theme.headingFont])) {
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
  oebps.file('content.opf', opf.replace('</manifest>', manifest.slice(coreManifestCount).join('\n') + '</manifest>'));
  oebps.file('style.css', epubCss(theme, fontCss.join('\n')));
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
  for (const m of matterFiles) oebps.file(m.href, matterXhtml(m.page));
  if (theme.includeVisualToc) oebps.file('toc.xhtml', visualTocXhtml(title, visualTocEntries));
  chapters.forEach((ch, i) => {
    oebps.file('chapter-' + (i + 1) + '.xhtml', chapterXhtml(ch, theme, i));
  });

  return zip.generateAsync({ type: 'blob', mimeType: 'application/epub+zip' });
}

function matterXhtml(p: MatterPage): string {
  if (p.kind === 'copyright') return simpleXhtml('Copyright', '<div class="copyright"><p>' + matterInlineHtml(p.value) + '</p></div>');
  if (p.kind === 'dedication') return simpleXhtml('Dedication', '<div class="dedication"><p>' + matterInlineHtml(p.value) + '</p></div>');
  return simpleXhtml(
    p.label || 'Note',
    '<div class="copyright">' + (p.label ? '<h2>' + escapeXml(p.label) + '</h2>' : '') +
      p.value.split(/\n+/).map((l) => '<p>' + matterInlineHtml(l) + '</p>').join('') + '</div>',
  );
}

type LinkSegment = { text: string; url?: string; isUrl?: boolean; kind?: string };

function segmentUrl(seg: LinkSegment): string | undefined {
  if (seg.url) return seg.url;
  if (seg.isUrl || seg.kind === 'url') return seg.text;
  return undefined;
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
  finishPage: () => void;
  newPage: () => void;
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
    doc.setFont(bodyFont, style);
    doc.setFontSize(bodySize);
    return doc.getTextWidth(text);
  };
  const naturalSpaceWidth = widthOf('normal', ' ');
  const breakPage = () => { opts.finishPage(); opts.newPage(); y = opts.margin; };

  let firstPara = true;
  for (const para of splitParagraphs(content)) {
    if (isSceneBreakLine(para)) {
      y += lh;
      if (y + lh > pageH - margin) breakPage();
      doc.setFont(bodyFont, 'normal');
      doc.setFontSize(bodySize);
      doc.text(opts.sceneBreakOrnament || para, x + maxWidth / 2, y, { align: 'center' });
      y += lh;
      firstPara = false;
      continue;
    }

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
        doc.setFont(bodyFont, t.style);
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

import { chapterHeadingLines } from './chapterFormat';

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
export function visualTocPageCount(entryCount: number, pageH: number, margin: number): number {
  const firstY = margin + 60;
  const lineH = 20;
  const entriesPerPage = Math.max(1, Math.floor((pageH - margin - firstY) / lineH));
  return Math.max(1, Math.ceil(entryCount / entriesPerPage));
}

function renderMatterPdf(
  doc: jsPDF,
  p: MatterPage,
  c: { bodyFont: string; pageNum: number; baseMargin: number; gutter: number; pageW: number; pageH: number },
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
  doc.setFont(c.bodyFont, 'normal');
  doc.setFontSize(10);
  drawLinkedText(doc, p.value, lm, y, tw, { font: c.bodyFont, baseStyle: 'normal' });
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
  return [...new Set([theme.bodyFont, theme.headingFont])].flatMap(family => {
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

export async function buildPdf(
  rawState: AppState,
  trim: TrimSize,
): Promise<PdfResult> {
  const state = withEffectiveFrontMatter(rawState);
  const matter = orderedMatter(state.frontMatter);
  const theme = normalizeTheme(activeTheme(state));
  const title = bookTitle(state);
  const author = bookAuthor(state);
  const chapters = sortedChapters(state);
  const size = TRIM_SIZES[trim];
  // Same empty-book rule as buildEpub: no chapters AND no author-written
  // custom matter pages (see buildEpub).
  const hasCustomContent = (state.frontMatter.customFields ?? []).some((f) => f.value.trim() !== '');
  if (chapters.length === 0 && !hasCustomContent) throw ERR_EXPORT_NO_CONTENT();
  // 54pt base margin per side plus the inner gutter must leave a usable text block.
  const guardGutter = theme.gutterMargin ?? 0;
  const guardTotalMargin = 54 * 2 + guardGutter;
  if (size.wPt - guardTotalMargin <= 72) throw ERR_EXPORT_MARGIN_OVERFLOW(size.wPt, guardTotalMargin);
  const warnings: string[] = [];
  const fontsEmbedded: string[] = [];

  const doc = new jsPDF({
    unit: 'pt',
    format: [size.wPt, size.hPt],
    orientation: 'portrait',
    compress: true,
  });

  const specs = pdfFontSpecs(theme);
  const fontBuffers = new Map<string, string>();
  for (const spec of specs) {
    if (!fontBuffers.has(spec.file)) {
      if (spec.customId) {
        // Imported face: read the stored bytes instead of fetching /fonts/.
        const buf = await loadCustomFontData(spec.customId);
        if (!buf) throw ERR_EXPORT_FONT_UNAVAILABLE(spec.family, spec.style, 'IndexedDB');
        fontBuffers.set(spec.file, arrayBufferToBase64(buf));
      } else {
        const response = await fetch('/fonts/' + spec.file);
        if (!response.ok) throw ERR_EXPORT_FONT_UNAVAILABLE(spec.family, spec.style, '/fonts/' + spec.file);
        fontBuffers.set(spec.file, arrayBufferToBase64(await response.arrayBuffer()));
      }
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
    const y = renderStyledParagraphs(doc, content, {
      x: lm(), y: startY, maxWidth: tw(), lineHeight: lineH, pageH, margin,
      bodyFont, bodySize, dropCaps: theme.dropCaps,
      firstLineSmallCaps: theme.firstLineSmallCaps,
      paragraphIndent: theme.paragraphIndent,
      sceneBreakOrnament: theme.sceneBreakOrnament, justify: true, finishPage, newPage,
    });
    return y;
  }

  function renderChapter(chapter: Chapter, chapterIndex: number) {
    chapterStartPages.set(chapter.id, pageNum);
    currentChapterTitle = plainTitle(chapter.title);
    // Chapter heading
    const headingSize = theme.headingFontSize * 0.75;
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
    let y = headingY;
    if (numberLine !== undefined) {
      doc.setFont(headFont, 'bold');
      doc.setFontSize(headingSize * 0.5);
      doc.text(numberLine, headX, y, { align: headAlign });
      y += headingSize * 0.5 * 1.4;
    }
    doc.setFont(headFont, 'bold');
    doc.setFontSize(headingSize);
    y = drawStyledHeading(doc, titleText, headX, y, tw(), headFont, headingSize, headAlign);
    y = drawChapterEpigraph(doc, chapter, y, tw(), pageW, bodyFont, theme);
    renderChapterBody(chapter.content, y + 24);
  }

  // --- Pass 1: build everything to learn chapter start pages, then rebuild
  // with a real table of contents. (Layout is deterministic, so pass 2 matches.)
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
    const cover = parseCover(state.cover.dataUrl);
    if (cover) {
      try {
        const format = cover.ext === 'png' ? 'PNG' : 'JPEG';
        const imgW = pageW * 0.8;
        const imgH = imgW * (state.cover.height / Math.max(state.cover.width, 1));
        const h = Math.min(imgH, pageH * 0.8);
        const w = h * (state.cover.width / Math.max(state.cover.height, 1));
        doc.addImage(state.cover.dataUrl, format, (pageW - w) / 2, (pageH - h) / 2, w, h);
      } catch {
        warnings.push('Cover image could not be placed in the PDF.');
      }
    }
    finishPage();
    newPage();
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
    renderMatterPdf(doc, p, { bodyFont, pageNum, baseMargin, gutter, pageW, pageH });
    finishPage();
    newPage();
  }

  // Virtual TOC pages: pass 2 renders a real TOC of visualTocPageCount(...)
  // pages here. Advancing pageNum by the same amount keeps chapter start
  // pages — and recto parity — identical between the two passes, so the
  // page numbers in pageMap are already final and the TOC needs no shift.
  // Without this, the TOC flips a chapter from an even to an odd start
  // page and every TOC number after it lands one page late.
  if (theme.includeVisualToc ?? true) {
    const tocPages = visualTocPageCount(
      readingSequence(state).filter((item) => item.kind !== 'chapter' || isTocChapter(item.chapter))
        .length,
      pageH,
      margin,
    );
    for (let k = 0; k < tocPages; k++) newPage();
  }

  // First, render chapters to learn their start pages.
  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];
    if (!ch) continue;
    // Recto chapter starts: insert an unnumbered blank verso if needed.
    if (needsRectoBlank(pageNum, theme.rectoChapterStarts ?? false)) newPage();
    pageMap.set('chapter:' + ch.id, pageNum);
    renderChapter(ch, i);
    finishPage();
    // Start each chapter on a fresh page, except after the last one.
    if (i !== chapters.length - 1) newPage();
  }

  // Back matter — mirrors renderFullPdf so the recorded pages match.
  currentChapterTitle = null;
  const series = seriesPage(state);
  const backPages = series ? [...matter.back, series] : matter.back;
  for (const p of backPages) {
    newPage();
    pageMap.set('matter:' + p.id, pageNum);
    renderMatterPdf(doc, p, { bodyFont, pageNum, baseMargin, gutter, pageW, pageH });
    finishPage();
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
  const result = await renderFullPdf(doc2, state, theme, trim, pageMap, bodyFont, headFont, warnings);
  void doc;
  return result;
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
): Promise<PdfResult> {
  const theme = normalizeTheme(themeIn);
  const title = bookTitle(state);
  const author = bookAuthor(state);
  const chapters = sortedChapters(state);
  const matter = orderedMatter(state.frontMatter);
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
  function renderBody(content: string, startY: number): number {
    const bodySize = theme.bodyFontSize * 0.75;
    const lineH = bodySize * theme.lineSpacing;
    const y = renderStyledParagraphs(doc, content, {
      x: lm(), y: startY, maxWidth: tw(), lineHeight: lineH, pageH, margin,
      bodyFont, bodySize, dropCaps: theme.dropCaps,
      firstLineSmallCaps: theme.firstLineSmallCaps,
      paragraphIndent: theme.paragraphIndent,
      sceneBreakOrnament: theme.sceneBreakOrnament, justify: true, finishPage, newPage,
    });
    return y;
  }

  chromeOn = false;
  if (state.cover) {
    const cover = parseCover(state.cover.dataUrl);
    if (cover) {
      try {
        const format = cover.ext === 'png' ? 'PNG' : 'JPEG';
        const imgH = pageH * 0.8;
        const imgW = imgH * (state.cover.width / Math.max(state.cover.height, 1));
        const w = Math.min(imgW, pageW * 0.8);
        const h = w * (state.cover.height / Math.max(state.cover.width, 1));
        doc.addImage(state.cover.dataUrl, format, (pageW - w) / 2, (pageH - h) / 2, w, h);
      } catch {
        warnings.push('Cover image could not be placed in the PDF.');
      }
    }
    finishPage();
    newPage();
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
    renderMatterPdf(doc, p, { bodyFont, pageNum, baseMargin, gutter, pageW, pageH });
    finishPage();
    newPage();
  }

  // Visual table of contents. Page numbers come from pass 1, which already
  // advanced past virtual TOC pages, so pageMap holds final numbers and no
  // shift is applied here.
  if (theme.includeVisualToc) {
    const entries: { label: string; page: number }[] = [];
    let chapterIndex = 0;
    for (const item of readingSequence(state)) {
      if ('chapter' in item && item.chapter) {
        const ch = item.chapter;
        const label = chapterHeadingLines(
          ch.title,
          chapterIndex + 1,
          theme.chapterNumberFormat ?? 'words-title',
        ).join(' — ');
        chapterIndex++;
        if (!isTocChapter(ch)) continue;
        entries.push({ label, page: pageMap.get('chapter:' + ch.id) ?? 1 });
      } else if ('page' in item && item.page) {
        const mp = item.page;
        entries.push({ label: mp.label, page: pageMap.get('matter:' + mp.id) ?? 1 });
      } else {
        entries.push({ label: title, page: pageMap.get('title') ?? 1 });
      }
    }
    const firstY = margin + 60;
    const lineH = 20;
    doc.setFont(headFont, 'bold');
    doc.setFontSize(18);
    doc.text('Contents', lm(), margin + 20);
    doc.setFont(bodyFont, 'normal');
    doc.setFontSize(11);
    let tocY = firstY;
    for (const e of entries) {
      if (tocY + lineH > pageH - margin) {
        finishPage();
        newPage();
        tocY = firstY;
      }
      const num = String(e.page);
      const labelW = doc.getTextWidth(e.label);
      const numW = doc.getTextWidth(num);
      const dotW = Math.max(doc.getTextWidth('.'), 0.01);
      const dots = Math.max(2, Math.floor((tw() - labelW - numW - 8) / dotW));
      doc.text(e.label, lm(), tocY);
      doc.text('.'.repeat(dots), lm() + labelW + 4, tocY);
      doc.text(num, pageW - rm(), tocY, { align: 'right' });
      tocY += lineH;
    }
    finishPage();
    newPage();
  }

  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];
    if (!ch) continue;
    // Recto chapter starts: insert an unnumbered blank verso if needed.
    if (needsRectoBlank(pageNum, theme.rectoChapterStarts ?? false)) newPage();
    currentChapterTitle = plainTitle(ch.title);
    const headingSize = theme.headingFontSize * 0.75;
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
    let y = headingY;
    if (numberLine !== undefined) {
      doc.setFont(headFont, 'bold');
      doc.setFontSize(headingSize * 0.5);
      doc.text(numberLine, headX, y, { align: headAlign });
      y += headingSize * 0.5 * 1.4;
    }
    doc.setFont(headFont, 'bold');
    doc.setFontSize(headingSize);
    y = drawStyledHeading(doc, titleText, headX, y, tw(), headFont, headingSize, headAlign);
    y = drawChapterEpigraph(doc, ch, y, tw(), pageW, bodyFont, theme);
    renderBody(ch.content, y + 24);
    finishPage();
    if (i !== chapters.length - 1) newPage();
  }

  currentChapterTitle = null;
  const series = seriesPage(state);
  const backPages = series ? [...matter.back, series] : matter.back;
  for (const p of backPages) {
    newPage();
    renderMatterPdf(doc, p, { bodyFont, pageNum, baseMargin, gutter, pageW, pageH });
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
    const parsed = parseCover(cover.dataUrl);
    if (parsed) {
      zip.file('cover.' + parsed.ext, base64ToUint8(parsed.base64));
      zip.file(
        'cover.json',
        JSON.stringify({ fileName: cover.fileName, width: cover.width, height: cover.height, ext: parsed.ext }),
      );
    }
  }
  return zip.generateAsync({ type: 'blob' });
}
