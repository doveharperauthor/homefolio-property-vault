// DovePress export engine — EPUB 3 + ebook PDF, all client-side.
// EPUB: built with JSZip, valid EPUB 3 structure.
// PDF and EPUB embed the selected open fonts shipped in public/fonts/.
// No bleed, no crop marks — ebook only.

import JSZip from 'jszip';
import { jsPDF } from 'jspdf';
import type { AppState, Chapter, ThemeSettings } from './types';
import { withEffectiveFrontMatter, customPages } from './frontMatter';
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

function chapterXhtml(chapter: Chapter, theme: ThemeSettings): string {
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
    '<body><h1>' +
    escapeXml(chapter.title) +
    '</h1>\n' +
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

export async function buildEpub(rawState: AppState): Promise<Blob> {
  const state = withEffectiveFrontMatter(rawState);
  const extras = customPages(state);
  const theme = activeTheme(state);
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
  if (state.frontMatter.copyrightText.trim()) {
    manifest.push('<item id="copyright" href="copyright.xhtml" media-type="application/xhtml+xml"/>');
    spine.push('<itemref idref="copyright"/>');
  }
  if (state.frontMatter.dedication.trim()) {
    manifest.push('<item id="dedication" href="dedication.xhtml" media-type="application/xhtml+xml"/>');
    spine.push('<itemref idref="dedication"/>');
  }
  extras.forEach((_f, i) => {
    manifest.push('<item id="extra' + i + '" href="extra-' + i + '.xhtml" media-type="application/xhtml+xml"/>');
    spine.push('<itemref idref="extra' + i + '"/>');
  });
  chapters.forEach((_ch, i) => {
    const id = 'ch' + (i + 1);
    manifest.push('<item id="' + id + '" href="chapter-' + (i + 1) + '.xhtml" media-type="application/xhtml+xml"/>');
    spine.push('<itemref idref="' + id + '"/>');
  });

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
  oebps.file('content.opf', opf.replace('</manifest>', manifest.slice(3 + (cover ? 2 : 0) + 1 + (state.frontMatter.copyrightText.trim() ? 1 : 0) + (state.frontMatter.dedication.trim() ? 1 : 0) + extras.length + chapters.length).join('\n') + '</manifest>'));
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
  if (state.frontMatter.copyrightText.trim()) {
    oebps.file(
      'copyright.xhtml',
      simpleXhtml('Copyright', '<div class="copyright"><p>' + escapeXml(state.frontMatter.copyrightText) + '</p></div>'),
    );
  }
  if (state.frontMatter.dedication.trim()) {
    oebps.file(
      'dedication.xhtml',
      simpleXhtml('Dedication', '<div class="dedication"><p>' + escapeXml(state.frontMatter.dedication) + '</p></div>'),
    );
  }
  extras.forEach((f, i) => {
    oebps.file(
      'extra-' + i + '.xhtml',
      simpleXhtml(
        f.label || 'Note',
        '<div class="copyright">' + (f.label ? '<h2>' + escapeXml(f.label) + '</h2>' : '') +
          f.value.split(/\n+/).map((l) => '<p>' + escapeXml(l) + '</p>').join('') + '</div>',
      ),
    );
  });
  chapters.forEach((ch, i) => {
    oebps.file('chapter-' + (i + 1) + '.xhtml', chapterXhtml(ch, theme));
  });

  return zip.generateAsync({ type: 'blob', mimeType: 'application/epub+zip' });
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

export async function buildPdf(
  rawState: AppState,
  trim: TrimSize,
): Promise<PdfResult> {
  const state = withEffectiveFrontMatter(rawState);
  const extras = customPages(state);
  const theme = activeTheme(state);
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

  const margin = 54; // 0.75in
  const pageW = size.wPt;
  const pageH = size.hPt;
  const textW = pageW - margin * 2;
  let pageNum = 1;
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
      doc.text(author, margin, y);
    }
    if (theme.pageNumbers) {
      doc.text(String(pageNum), pageW - margin, y, { align: 'right' });
    }
    doc.setTextColor(0);
  }

  function header() {
    if (!chromeOn) return;
    if (!theme.runningHeader) return;
    doc.setFont(headFont, 'normal');
    doc.setFontSize(8);
    doc.setTextColor(120);
    doc.text(title.toUpperCase(), pageW / 2, 30, { align: 'center' });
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
        doc.text(firstLetter, margin, y + capSize * 0.75);
        doc.setFont(bodyFont, 'normal');
        doc.setFontSize(bodySize);
        const firstLines = doc.splitTextToSize(rest, textW - capW - 6);
        const firstLine = firstLines[0] as string;
        doc.text(firstLine, margin + capW + 6, y + bodySize * 0.4);
        y += lineH;
        const remaining = firstLines.slice(1).join(' ');
        if (remaining.trim()) {
          const lines = doc.splitTextToSize(remaining, textW);
          for (const line of lines as string[]) {
            if (y + lineH > pageH - margin) {
              finishPage();
              newPage();
              y = margin;
            }
            doc.text(line, margin, y);
            y += lineH;
          }
        }
      } else {
        doc.setFont(bodyFont, 'normal');
        doc.setFontSize(bodySize);
        const lines = doc.splitTextToSize(para, textW - (indent ? 18 : 0));
        for (const line of lines as string[]) {
          if (y + lineH > pageH - margin) {
            finishPage();
            newPage();
            y = margin;
          }
          doc.text(line, margin + (indent ? 18 : 0), y);
          y += lineH;
        }
      }
      firstPara = false;
    }
    return y;
  }

  function renderChapter(chapter: Chapter) {
    chapterStartPages.set(chapter.id, pageNum);
    // Chapter heading
    doc.setFont(headFont, 'bold');
    doc.setFontSize(theme.headingFontSize * 0.75);
    const headingY = margin + 40;
    if (theme.chapterHeadingStyle === 'ornate') {
      doc.setFontSize(12);
      doc.text('— ❦ —', pageW / 2, headingY - 30, { align: 'center' });
    }
    doc.setFontSize(theme.headingFontSize * 0.75);
    const headingLines = doc.splitTextToSize(chapter.title, textW);
    let y = headingY;
    for (const line of headingLines as string[]) {
      doc.text(
        line,
        theme.chapterHeadingStyle === 'left' ? margin : pageW / 2,
        y,
        { align: theme.chapterHeadingStyle === 'left' ? 'left' : 'center' },
      );
      y += (theme.headingFontSize * 0.75) * 1.2;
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
  doc.setFont(headFont, 'bold');
  doc.setFontSize(28);
  doc.text(title, pageW / 2, pageH * 0.4, { align: 'center', maxWidth: textW });
  doc.setFont(bodyFont, 'normal');
  doc.setFontSize(14);
  doc.text(author, pageW / 2, pageH * 0.4 + 40, { align: 'center' });
  finishPage();
  newPage();

  // Copyright page
  if (state.frontMatter.copyrightText.trim()) {
    doc.setFont(bodyFont, 'normal');
    doc.setFontSize(10);
    const lines = doc.splitTextToSize(state.frontMatter.copyrightText, textW);
    doc.text(lines as string[], margin, margin);
    finishPage();
    newPage();
  }

  // Dedication
  if (state.frontMatter.dedication.trim()) {
    doc.setFont(bodyFont, 'italic');
    doc.setFontSize(12);
    doc.text(state.frontMatter.dedication, pageW / 2, pageH * 0.45, { align: 'center', maxWidth: textW });
    finishPage();
    newPage();
  }

  for (const f of extras) {
    let y = margin;
    if (f.label) {
      doc.setFont(bodyFont, 'bold');
      doc.setFontSize(13);
      doc.text(f.label, pageW / 2, y + 10, { align: 'center' });
      y += 30;
    }
    doc.setFont(bodyFont, 'normal');
    doc.setFontSize(10);
    doc.text(doc.splitTextToSize(f.value, textW) as string[], margin, y);
    finishPage();
    newPage();
  }

  // Chapters (record start pages on this first pass; TOC is written after,
  // so we insert a placeholder TOC page first and fill it at the end by
  // rebuilding — instead, we write the TOC now without page numbers and
  // add a second TOC page? Simpler and honest: TOC lists chapters in
  // order; page numbers are added by a second full build below.)
  const tocPageIndex = pageNum;
  void tocPageIndex;

  // First, render chapters to learn their start pages.
  const chapterPages = new Map<string, number>();
  for (const ch of chapters) {
    chapterPages.set(ch.id, pageNum);
    renderChapter(ch);
    finishPage();
    // Start each chapter on a fresh page, except after the last one.
    if (ch !== chapters[chapters.length - 1]) newPage();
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
  const result = await renderFullPdf(doc2, state, theme, trim, chapterPages, bodyFont, headFont, warnings);
  void doc;
  return result;
}

async function renderFullPdf(
  doc: jsPDF,
  state: AppState,
  theme: ThemeSettings,
  trim: TrimSize,
  chapterPages: Map<string, number>,
  bodyFont: string,
  headFont: string,
  warnings: string[],
): Promise<PdfResult> {
  const title = bookTitle(state);
  const author = bookAuthor(state);
  const chapters = sortedChapters(state);
  const extras = customPages(state);
  const size = TRIM_SIZES[trim];
  const margin = 54;
  const pageW = size.wPt;
  const pageH = size.hPt;
  const textW = pageW - margin * 2;
  let pageNum = 1;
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
    if (theme.runningFooter) doc.text(author, margin, y);
    if (theme.pageNumbers) doc.text(String(pageNum), pageW - margin, y, { align: 'right' });
    doc.setTextColor(0);
  }
  function header() {
    if (!chromeOn) return;
    if (!theme.runningHeader) return;
    doc.setFont(headFont, 'normal');
    doc.setFontSize(8);
    doc.setTextColor(120);
    doc.text(title.toUpperCase(), pageW / 2, 30, { align: 'center' });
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
        doc.text(firstLetter, margin, y + capSize * 0.75);
        doc.setFont(bodyFont, 'normal');
        doc.setFontSize(bodySize);
        const firstLines = doc.splitTextToSize(rest, textW - capW - 6);
        const firstLine = firstLines[0] as string;
        doc.text(firstLine, margin + capW + 6, y + bodySize * 0.4);
        y += lineH;
        const remaining = firstLines.slice(1).join(' ');
        if (remaining.trim()) {
          const lines = doc.splitTextToSize(remaining, textW);
          for (const line of lines as string[]) {
            if (y + lineH > pageH - margin) { finishPage(); newPage(); y = margin; }
            doc.text(line, margin, y);
            y += lineH;
          }
        }
      } else {
        doc.setFont(bodyFont, 'normal');
        doc.setFontSize(bodySize);
        const lines = doc.splitTextToSize(para, textW - (indent ? 18 : 0));
        for (const line of lines as string[]) {
          if (y + lineH > pageH - margin) { finishPage(); newPage(); y = margin; }
          doc.text(line, margin + (indent ? 18 : 0), y);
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
  doc.text(title, pageW / 2, pageH * 0.4, { align: 'center', maxWidth: textW });
  doc.setFont(bodyFont, 'normal');
  doc.setFontSize(14);
  doc.text(author, pageW / 2, pageH * 0.4 + 40, { align: 'center' });
  finishPage();
  newPage();
  chromeOn = true;

  if (state.frontMatter.copyrightText.trim()) {
    doc.setFont(bodyFont, 'normal');
    doc.setFontSize(10);
    doc.text(doc.splitTextToSize(state.frontMatter.copyrightText, textW) as string[], margin, margin);
    finishPage();
    newPage();
  }

  if (state.frontMatter.dedication.trim()) {
    doc.setFont(bodyFont, 'italic');
    doc.setFontSize(12);
    doc.text(state.frontMatter.dedication, pageW / 2, pageH * 0.45, { align: 'center', maxWidth: textW });
    finishPage();
    newPage();
  }

  for (const f of extras) {
    let y = margin;
    if (f.label) {
      doc.setFont(bodyFont, 'bold');
      doc.setFontSize(13);
      doc.text(f.label, pageW / 2, y + 10, { align: 'center' });
      y += 30;
    }
    doc.setFont(bodyFont, 'normal');
    doc.setFontSize(10);
    doc.text(doc.splitTextToSize(f.value, textW) as string[], margin, y);
    finishPage();
    newPage();
  }

  // Table of contents (with page numbers from the first pass; TOC itself
  // adds pages, so shift chapter pages by the TOC length: TOC is 1 page
  // unless there are many chapters, in which case it flows — we keep the
  // TOC to one page for V1 by using a compact list, and note the shift.)
  const tocShift = 1;
  doc.setFont(headFont, 'bold');
  doc.setFontSize(18);
  doc.text('Contents', margin, margin + 20);
  doc.setFont(bodyFont, 'normal');
  doc.setFontSize(11);
  let tocY = margin + 60;
  for (const ch of chapters) {
    const p = (chapterPages.get(ch.id) ?? 1) + tocShift;
    doc.text(ch.title, margin, tocY);
    doc.text(String(p), pageW - margin, tocY, { align: 'right' });
    tocY += 20;
  }
  finishPage();
  newPage();

  for (const ch of chapters) {
    doc.setFont(headFont, 'bold');
    doc.setFontSize(theme.headingFontSize * 0.75);
    const headingY = margin + 40;
    if (theme.chapterHeadingStyle === 'ornate') {
      doc.setFontSize(12);
      doc.text('— ❦ —', pageW / 2, headingY - 30, { align: 'center' });
    }
    doc.setFontSize(theme.headingFontSize * 0.75);
    const headingLines = doc.splitTextToSize(ch.title, textW);
    let y = headingY;
    for (const line of headingLines as string[]) {
      doc.text(line, theme.chapterHeadingStyle === 'left' ? margin : pageW / 2, y, {
        align: theme.chapterHeadingStyle === 'left' ? 'left' : 'center',
      });
      y += (theme.headingFontSize * 0.75) * 1.2;
    }
    renderBody(ch.content, y + 24);
    finishPage();
    if (ch !== chapters[chapters.length - 1]) newPage();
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
