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

const SCENE_BREAK_RE = /^(\*\*\*|\* \* \*|---|—|❧|✦|§)$/;

export function splitParagraphs(content: string): string[] {
  return content
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
}

export function isSceneBreak(paragraph: string): boolean {
  return SCENE_BREAK_RE.test(paragraph.trim());
}

interface CoverParts {
  mime: string;
  ext: string;
  base64: string;
}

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
    state.themes.find((t) => t.id === state.activeThemeId) ?? state.themes[0] ?? DEFAULT_THEMES[0] ?? (() => { throw new Error('No theme available'); })()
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
        escapeXml(lines[1] ?? chapter.title) +
        '</h1>'
      : '<h1>' + escapeXml(lines[0] ?? chapter.title) + '</h1>';
  const paras = splitParagraphs(chapter.content);
  const body = paras
    .map((p, i) => {
      if (isSceneBreak(p)) {
        return '<p class="scene-break">' + escapeXml(theme.sceneBreakOrnament || p) + '</p>';
      }
      const cls: string[] = [];
      if (i === 0) cls.push('first');
      if (i === 0 && theme.dropCaps) cls.push('dropcap');
      return '<p' + (cls.length ? ' class="' + cls.join(' ') + '"' : '') + '>' + escapeXml(p) + '</p>';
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
  const cover = state.cover ? parseCover(state.cover.dataUrl) : null;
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
    visualTocEntries.push({ href: 'title.xhtml', label: title });
    for (const m of matterFiles.slice(0, matter.front.length)) {
      visualTocEntries.push({ href: m.href, label: m.page.label });
    }
    chapters.forEach((ch, i) => {
      visualTocEntries.push({
        href: 'chapter-' + (i + 1) + '.xhtml',
        label: chapterHeadingLines(ch.title, i + 1, theme.chapterNumberFormat).join(' — '),
      });
    });
    for (const m of matterFiles.slice(matter.front.length)) {
      visualTocEntries.push({ href: m.href, label: m.page.label });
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
    .map(
      (ch, i) =>
        '<li><a href="chapter-' + (i + 1) + '.xhtml">' + escapeXml(ch.title) + '</a></li>',
    )
    .join('\n');
  const nav =
    '<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><h1>Contents</h1><ol>\n' +
    navPoints +
    '\n</ol></nav></body></html>';

  const ncxPoints = chapters
    .map(
      (ch, i) =>
        '<navPoint id="np' + (i + 1) + '" playOrder="' + (i + 1) + '"><navLabel><text>' +
        escapeXml(ch.title) +
        '</text></navLabel><content src="chapter-' + (i + 1) + '.xhtml"/></navPoint>',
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
  if (!oebps) throw new Error('Could not create EPUB folder');
  oebps.file('content.opf', opf);
  oebps.file('nav.xhtml', nav);
  oebps.file('toc.ncx', ncx);
  const fontCss: string[] = [];
  for (const family of new Set([theme.bodyFont, theme.headingFont])) {
    const files = FONT_FILES[family];
    if (!files) throw new Error(`Font “${family}” is unavailable. Choose a font from the selector.`);
    for (const [style, file] of Object.entries(files)) {
      const response = await fetch('/fonts/' + file);
      if (!response.ok) throw new Error(`Could not load ${family}. Please try again.`);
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
  if (p.kind === 'copyright') return simpleXhtml('Copyright', '<div class="copyright"><p>' + linkifyHtml(p.value) + '</p></div>');
  if (p.kind === 'dedication') return simpleXhtml('Dedication', '<div class="dedication"><p>' + linkifyHtml(p.value) + '</p></div>');
  return simpleXhtml(
    p.label || 'Note',
    '<div class="copyright">' + (p.label ? '<h2>' + escapeXml(p.label) + '</h2>' : '') +
      p.value.split(/\n+/).map((l) => '<p>' + linkifyHtml(l) + '</p>').join('') + '</div>',
  );
}

type LinkSegment = { text: string; url?: string; isUrl?: boolean; kind?: string };

function segmentUrl(seg: LinkSegment): string | undefined {
  if (seg.url) return seg.url;
  if (seg.isUrl || seg.kind === 'url') return seg.text;
  return undefined;
}

/**
 * Draw matter text with real clickable URLs. Paragraphs are split into
 * URL / non-URL segments first, each segment is wrapped with
 * splitTextToSize, then laid out word-by-word tracking x with getTextWidth
 * so a segment that overflows the remaining width continues on the next
 * line. For centered text the full line width is measured before drawing.
 * Returns the y position just past the last drawn line.
 */
function drawLinkedText(
  doc: jsPDF,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  opts: { align?: 'left' | 'center'; lineHeight?: number } = {},
): number {
  const lh = opts.lineHeight ?? doc.getFontSize() * 1.15;
  const centered = opts.align === 'center';
  let cursorY = y;
  for (const par of String(text ?? '').split(/\r?\n/)) {
    const tokens: { text: string; url?: string }[] = [];
    for (const seg of splitUrlSegments(par) as LinkSegment[]) {
      const url = segmentUrl(seg);
      for (const piece of doc.splitTextToSize(seg.text, maxWidth) as string[]) {
        for (const word of piece.split(/(\s+)/)) {
          if (word) tokens.push(url ? { text: word, url } : { text: word });
        }
      }
    }
    const lines: { tokens: { text: string; url?: string }[]; width: number }[] = [];
    let cur: { text: string; url?: string }[] = [];
    let curW = 0;
    for (const tk of tokens) {
      const w = doc.getTextWidth(tk.text);
      if (cur.length > 0 && curW + w > maxWidth && tk.text.trim() !== '') {
        while (cur.length > 0) {
          const last = cur[cur.length - 1];
          if (!last || last.text.trim() !== '') break;
          curW -= doc.getTextWidth(last.text);
          cur.pop();
        }
        lines.push({ tokens: cur, width: curW });
        cur = [];
        curW = 0;
      }
      if (cur.length === 0 && tk.text.trim() === '') continue;
      cur.push(tk);
      curW += w;
    }
    if (cur.length > 0 || lines.length === 0) lines.push({ tokens: cur, width: curW });
    for (const line of lines) {
      let cx = centered ? x - line.width / 2 : x;
      let i = 0;
      while (i < line.tokens.length) {
        const first = line.tokens[i];
        if (!first) break;
        const url = first.url;
        let chunk = first.text;
        let j = i + 1;
        while (j < line.tokens.length && line.tokens[j]?.url === url) {
          chunk += line.tokens[j]?.text ?? '';
          j++;
        }
        if (url) doc.textWithLink(chunk, cx, cursorY, { url });
        else doc.text(chunk, cx, cursorY);
        cx += doc.getTextWidth(chunk);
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
  };
}

export interface PageMargins { left: number; right: number; textWidth: number }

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
    drawLinkedText(doc, p.value, lm, c.baseMargin, tw);
    return;
  }
  if (p.kind === 'dedication') {
    doc.setFont(c.bodyFont, 'italic');
    doc.setFontSize(12);
    drawLinkedText(doc, p.value, cx, c.pageH * 0.45, tw, { align: 'center' });
    return;
  }
  let y = c.baseMargin;
  if (p.label) {
    doc.setFont(c.bodyFont, 'bold');
    doc.setFontSize(13);
    drawLinkedText(doc, p.label, cx, y + 10, tw, { align: 'center' });
    y += 30;
  }
  doc.setFont(c.bodyFont, 'normal');
  doc.setFontSize(10);
  drawLinkedText(doc, p.value, lm, y, tw);
}

// ---------------------------------------------------------------------------
// Ebook PDF (jsPDF) — embedded fonts, no bleed, no crop marks
// ---------------------------------------------------------------------------

interface PdfFontSpec {
  file: string;
  family: string;
  style: 'normal' | 'bold' | 'italic' | 'bolditalic';
}

function pdfFontSpecs(theme: ThemeSettings): PdfFontSpec[] {
  return [...new Set([theme.bodyFont, theme.headingFont])].flatMap(family => {
    const files = FONT_FILES[family];
    if (!files) throw new Error(`Font “${family}” is unavailable. Choose a font from the selector.`);
    return [
      { file: files.normal, family, style: 'normal' as const },
      { file: files.bold ?? files.normal, family, style: 'bold' as const },
      { file: files.italic ?? files.normal, family, style: 'italic' as const },
    ];
  });
}

export interface PdfResult {
  blob: Blob;
  pageCount: number;
  fontsEmbedded: string[];
  warnings: string[];
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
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
  if (!series) throw new Error('This project is not in a series yet.');
  const books = sortSeriesBooks(state.books.filter((b) => b.seriesId === series.id));
  if (books.length < 2) throw new Error('A series export needs at least 2 books.');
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
      const response = await fetch('/fonts/' + spec.file);
      if (!response.ok) throw new Error(`Could not load ${spec.family}. Please try again.`);
      fontBuffers.set(spec.file, arrayBufferToBase64(await response.arrayBuffer()));
    }
    const data = fontBuffers.get(spec.file);
    if (!data) throw new Error(`Missing font ${spec.family}`);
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
  const chapterStartPages = new Map<string, number>();

  function newPage() {
    doc.addPage([size.wPt, size.hPt]);
    pageNum++;
  }

  function footer() {
    if (!theme.pageNumbers && !theme.runningFooter) return;
    const y = pageH - 28;
    doc.setFont(bodyFont, 'normal');
    doc.setFontSize(8);
    doc.setTextColor(120);
    if (theme.runningFooter) {
      doc.text(author, lm(), y);
    }
    if (theme.pageNumbers) {
      doc.text(String(pageNum), pageW - rm(), y, { align: 'right' });
    }
    doc.setTextColor(0);
  }

  function header() {
    if (!chromeOn) return;
    if (!theme.runningHeader) return;
    doc.setFont(headFont, 'normal');
    doc.setFontSize(8);
    doc.setTextColor(120);
    doc.text(title.toUpperCase(), lm() + tw() / 2, 30, { align: 'center' });
    doc.setTextColor(0);
  }

  function finishPage() {
    header();
    footer();
  }

  // Render body text with wrapping, indent/space, drop caps, scene breaks.
  // Returns the y position after the last line.
  function renderChapterBody(content: string, startY: number): number {
    let y = startY;
    const bodySize = theme.bodyFontSize * 0.75;
    const lineH = bodySize * theme.lineSpacing;
    const paras = splitParagraphs(content);
    let firstPara = true;
    for (const para of paras) {
      if (isSceneBreak(para)) {
        y += lineH;
        doc.setFont(bodyFont, 'normal');
        doc.setFontSize(bodySize);
        doc.text(theme.sceneBreakOrnament || para, pageW / 2, y, { align: 'center' });
        y += lineH;
        firstPara = false;
        continue;
      }
      const indent = theme.paragraphIndent && !firstPara;
      const gap = theme.paragraphIndent ? 0 : bodySize * 0.55;
      y += gap;
      if (theme.dropCaps && firstPara) {
        // Simple big letter: draw the first letter large, then the rest.
        const firstLetter = para.charAt(0);
        const rest = para.slice(1);
        const capSize = bodySize * 3.2;
        doc.setFont(bodyFont, 'bold');
        doc.setFontSize(capSize);
        const capW = doc.getTextWidth(firstLetter);
        doc.text(firstLetter, lm(), y + capSize * 0.75);
        doc.setFont(bodyFont, 'normal');
        doc.setFontSize(bodySize);
        const firstLines = doc.splitTextToSize(rest, tw() - capW - 6);
        const firstLine = firstLines[0] as string;
        doc.text(firstLine, lm() + capW + 6, y + bodySize * 0.4);
        y += lineH;
        const remaining = firstLines.slice(1).join(' ');
        if (remaining.trim()) {
          const lines = doc.splitTextToSize(remaining, tw());
          for (const line of lines as string[]) {
            if (y + lineH > pageH - margin) {
              finishPage();
              newPage();
              y = margin;
            }
            doc.text(line, lm(), y);
            y += lineH;
          }
        }
      } else {
        doc.setFont(bodyFont, 'normal');
        doc.setFontSize(bodySize);
        const lines = doc.splitTextToSize(para, tw() - (indent ? 18 : 0));
        for (const line of lines as string[]) {
          if (y + lineH > pageH - margin) {
            finishPage();
            newPage();
            y = margin;
          }
          doc.text(line, lm() + (indent ? 18 : 0), y);
          y += lineH;
        }
      }
      firstPara = false;
    }
    return y;
  }

  function renderChapter(chapter: Chapter, chapterIndex: number) {
    chapterStartPages.set(chapter.id, pageNum);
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
    const headingLines = doc.splitTextToSize(titleText, tw());
    for (const line of headingLines as string[]) {
      doc.text(line, headX, y, { align: headAlign });
      y += headingSize * 1.2;
    }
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
    const tocPages = visualTocPageCount(readingSequence(state).length, pageH, margin);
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
    if (!data) throw new Error(`Missing font ${spec.family}`);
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
    if (theme.pageNumbers) doc.text(String(pageNum), pageW - rm(), y, { align: 'right' });
    doc.setTextColor(0);
  }
  function header() {
    if (!chromeOn) return;
    if (!theme.runningHeader) return;
    doc.setFont(headFont, 'normal');
    doc.setFontSize(8);
    doc.setTextColor(120);
    doc.text(title.toUpperCase(), lm() + tw() / 2, 30, { align: 'center' });
    doc.setTextColor(0);
  }
  function finishPage() {
    header();
    footer();
  }
  function renderBody(content: string, startY: number): number {
    let y = startY;
    const bodySize = theme.bodyFontSize * 0.75;
    const lineH = bodySize * theme.lineSpacing;
    const paras = splitParagraphs(content);
    let firstPara = true;
    for (const para of paras) {
      if (isSceneBreak(para)) {
        y += lineH;
        doc.setFont(bodyFont, 'normal');
        doc.setFontSize(bodySize);
        doc.text(theme.sceneBreakOrnament || para, pageW / 2, y, { align: 'center' });
        y += lineH;
        firstPara = false;
        continue;
      }
      const indent = theme.paragraphIndent && !firstPara;
      const gap = theme.paragraphIndent ? 0 : bodySize * 0.55;
      y += gap;
      if (theme.dropCaps && firstPara) {
        const firstLetter = para.charAt(0);
        const rest = para.slice(1);
        const capSize = bodySize * 3.2;
        doc.setFont(bodyFont, 'bold');
        doc.setFontSize(capSize);
        const capW = doc.getTextWidth(firstLetter);
        doc.text(firstLetter, lm(), y + capSize * 0.75);
        doc.setFont(bodyFont, 'normal');
        doc.setFontSize(bodySize);
        const firstLines = doc.splitTextToSize(rest, tw() - capW - 6);
        const firstLine = firstLines[0] as string;
        doc.text(firstLine, lm() + capW + 6, y + bodySize * 0.4);
        y += lineH;
        const remaining = firstLines.slice(1).join(' ');
        if (remaining.trim()) {
          const lines = doc.splitTextToSize(remaining, tw());
          for (const line of lines as string[]) {
            if (y + lineH > pageH - margin) { finishPage(); newPage(); y = margin; }
            doc.text(line, lm(), y);
            y += lineH;
          }
        }
      } else {
        doc.setFont(bodyFont, 'normal');
        doc.setFontSize(bodySize);
        const lines = doc.splitTextToSize(para, tw() - (indent ? 18 : 0));
        for (const line of lines as string[]) {
          if (y + lineH > pageH - margin) { finishPage(); newPage(); y = margin; }
          doc.text(line, lm() + (indent ? 18 : 0), y);
          y += lineH;
        }
      }
      firstPara = false;
    }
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
    const headingLines = doc.splitTextToSize(titleText, tw());
    for (const line of headingLines as string[]) {
      doc.text(line, headX, y, { align: headAlign });
      y += headingSize * 1.2;
    }
    renderBody(ch.content, y + 24);
    finishPage();
    if (i !== chapters.length - 1) newPage();
  }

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

export function downloadBlob(blob: Blob, filename: string): void {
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
