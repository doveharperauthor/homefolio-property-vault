// PASS E — verification for the file-import + inline-formatting work (Passes A–D).
//
// Covers the seven spec areas:
//   1. DOCX import (w:i / w:b -> *italic* / **bold**)
//   2. RTF import (\i / \b, nested group state restore)
//   3. Markdown import (any # / ## heading starts a chapter — decision 4B)
//   4. HTML import (<em> -> *…*)
//   5. Inline tokenizer (literal _ inside words, stray markers, \* escapes — 6)
//   6. EPUB XHTML (<em>/<strong>, no literal asterisks in body text — 9)
//   7. PDF layout runner (bold/italic runs build; over-long word builds — 15B)
// plus the whole-line scene-break rule (17), quote-line epigraphs (18A) and the
// unknown-extension import error (10A).
//
// NOTE ON API RESOLUTION: the import/inline helpers added in Passes A–D live in
// modules whose file names are not fixed by the spec, so the helpers below are
// resolved *by export name* across the dovepress modules (no invented APIs — only
// the names listed in the task are used). Argument shapes are probed the same way
// (File vs. raw text), and the first shape that produces usable output wins.
// `parseManuscriptFile`'s unknown-extension message is asserted by shape
// (mentions the extension / "unsupported"), not by an exact literal.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import JSZip from 'jszip';
import {
  detectChapters,
  detectSceneBreaks,
  isSceneBreakLine,
  parseDocx,
  parseRtf,
  parseManuscriptFile,
  parseMarkdownFile,
  parseTextFile,
  parseHtmlFile,
} from '../dovepress/chapterDetector';
import { parseInlineFormatting, markdownToHtmlInline } from '../dovepress/markdownInline';
import { plainTitle } from '../dovepress/chapterFormat';
import {
  AppError,
  ERR_IMPORT_ENCRYPTED_FILE,
  ERR_IMPORT_INVALID_FORMAT,
} from '../dovepress/errors';
import { SAMPLE_FRONT_MATTER } from '../dovepress/sample';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { buildEpub, buildPdf, renderStyledParagraphs } from '../dovepress/export';
import type { AppState } from '../dovepress/types';

const FONTS_DIR = join(process.cwd(), 'public', 'fonts');

// ---------------------------------------------------------------------------
// environment helpers
// ---------------------------------------------------------------------------

function blobToArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  // jsdom's Blob has no arrayBuffer(); read it with a FileReader instead.
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

function blobToString(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

async function openZip(out: unknown): Promise<JSZip> {
  if (out instanceof JSZip) return out;
  if (out instanceof Blob) return JSZip.loadAsync(await blobToArrayBuffer(out));
  if (out instanceof ArrayBuffer) return JSZip.loadAsync(out);
  if (ArrayBuffer.isView(out)) return JSZip.loadAsync(out as Uint8Array);
  if (typeof out === 'object' && out !== null) {
    const rec = out as Record<string, unknown>;
    if (rec['blob'] !== undefined) return openZip(rec['blob']);
    if (rec['zip'] !== undefined) return openZip(rec['zip']);
  }
  throw new Error('Unsupported export output shape');
}


function textFile(name: string, text: string, type = 'text/plain'): File {
  return new File([text], name, { type });
}




// ---------------------------------------------------------------------------
// fixtures
// ---------------------------------------------------------------------------

const DOCX_DOCUMENT_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
  '<w:body>' +
  '<w:p><w:r><w:t xml:space="preserve">She thought, </w:t></w:r>' +
  '<w:r><w:rPr><w:i/></w:rPr><w:t>I must leave</w:t></w:r>' +
  '<w:r><w:t xml:space="preserve">, but </w:t></w:r>' +
  '<w:r><w:rPr><w:b/></w:rPr><w:t>he</w:t></w:r>' +
  '<w:r><w:t xml:space="preserve"> refused.</w:t></w:r></w:p>' +
  '</w:body></w:document>';

async function makeDocxFile(documentXml = DOCX_DOCUMENT_XML): Promise<File> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '</Types>',
  );
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '</Relationships>',
  );
  zip.file('word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>');
  zip.file('word/document.xml', documentXml);
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return new File([bytes as unknown as BlobPart], 'manuscript.docx', {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

const RTF_SIMPLE =
  '{\\rtf1\\ansi\\ansicpg1252\\deff0{\\fonttbl{\\f0 Times New Roman;}}' +
  '\\pard\\plain\\f0\\fs24 She thought, \\i I must leave\\i0 , but \\b he\\b0  refused.\\par}';

const RTF_NESTED =
  '{\\rtf1\\ansi\\ansicpg1252\\deff0{\\fonttbl{\\f0 Times New Roman;}}' +
  '\\pard\\plain\\f0\\fs24 {\\b bold {\\i both} bold-only} plain\\par}';

const MD_CHAPTERS = [
  '# Chapter One',
  '',
  'She thought, *I must leave*, but **he** refused.',
  '',
  '## A Strange Heading',
  '',
  'Any heading starts a chapter.',
  '',
  '# Chapter Two',
  '',
  'The end.',
  '',
].join('\n');

function makeState(markdown: string): AppState {
  const state = {
    frontMatter: SAMPLE_FRONT_MATTER,
    chapters: detectChapters(markdown),
    cover: null,
    themes: [...DEFAULT_THEMES],
    activeThemeId: 'modern-minimal',
    series: [],
    books: [],
    activeBookId: 'default-book',
    viewMode: 'scroll',
    deviceMode: 'print',
    activePanel: 'export',
    rawText: markdown,
    isSaving: false,
    lastSaved: 0,
  };
  // Cast: session-only import fields added in later passes are not part of the
  // persisted shape exercised here.
  return state as unknown as AppState;
}

beforeAll(() => {
  // export.ts fetches /fonts/*.ttf at runtime; serve them from disk.
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const file = String(url).replace('/fonts/', '');
      const buf = readFileSync(join(FONTS_DIR, file));
      return new Response(buf as unknown as BodyInit, { status: 200 });
    }),
  );
  // Some jsdom versions lack Blob.arrayBuffer()/text(); importers may use them.
  const proto = Blob.prototype as unknown as Record<string, unknown>;
  if (typeof proto['arrayBuffer'] !== 'function') {
    Object.defineProperty(Blob.prototype, 'arrayBuffer', {
      writable: true,
      value(this: Blob) {
        return blobToArrayBuffer(this);
      },
    });
  }
  if (typeof proto['text'] !== 'function') {
    Object.defineProperty(Blob.prototype, 'text', {
      writable: true,
      value(this: Blob) {
        return blobToString(this);
      },
    });
  }
});

afterAll(() => {
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// 1. DOCX import
// ---------------------------------------------------------------------------

describe('1. DOCX import', () => {
  it('converts w:i / w:b runs into *italic* / **bold** Markdown', async () => {
    const file = await makeDocxFile();
    const md = await parseDocx(file);
    expect(md).toBe('She thought, *I must leave*, but **he** refused.');
  }, 60000);

  it('parseManuscriptFile routes .docx through the DOCX reader', async () => {
    const file = await makeDocxFile();
    const parsed = await parseManuscriptFile(file);
    expect(parsed.format).toBe('DOCX');
    expect(parsed.markdown).toBe('She thought, *I must leave*, but **he** refused.');
  }, 60000);
});

// ---------------------------------------------------------------------------
// 2. RTF import
// ---------------------------------------------------------------------------

describe('2. RTF import', () => {
  it('converts \\i and \\b control words to * and ** Markdown', async () => {
    const md = await parseRtf(textFile('manuscript.rtf', RTF_SIMPLE, 'application/rtf'));
    expect(md).toBe('She thought, *I must leave*, but **he** refused.');
  }, 60000);

  it('restores bold-only after a nested {\\b ... {\\i ...} ...} group', async () => {
    const md = await parseRtf(textFile('nested.rtf', RTF_NESTED, 'application/rtf'));
    expect(md).toBe('**bold *both* bold-only** plain');
    expect(parseInlineFormatting(md)).toEqual([
      { text: 'bold ', style: 'bold' },
      { text: 'both', style: 'bolditalic' },
      { text: ' bold-only', style: 'bold' },
      { text: ' plain', style: 'normal' },
    ]);
  }, 60000);
});

// ---------------------------------------------------------------------------
// 3. Markdown import + chapter detection (decision 4B)
// ---------------------------------------------------------------------------

describe('3. Markdown import', () => {
  it('keeps inline Markdown intact and splits chapters on any # / ## heading', async () => {
    const md = await parseMarkdownFile(textFile('book.md', MD_CHAPTERS, 'text/markdown'));
    expect(md).toContain('She thought, *I must leave*, but **he** refused.');

    const chapters = detectChapters(md);
    expect(chapters.map((c) => c.title)).toEqual(['Chapter One', 'A Strange Heading', 'Chapter Two']);
    expect(chapters.length).toBe(3);
    expect(chapters.map((c) => c.content.split('\n')[0])).toEqual([
      'She thought, *I must leave*, but **he** refused.',
      'Any heading starts a chapter.',
      'The end.',
    ]);
  });

  it('plainTitle strips heading hashes for TOC / running headers (decision 16)', async () => {
    expect(plainTitle('# Chapter One')).toBe('Chapter One');
    expect(plainTitle('## Chapter Two')).toBe('Chapter Two');
    expect(plainTitle('# *Chapter* One')).toBe('Chapter One');
    expect(plainTitle('## **Bold** _Italic_')).toBe('Bold Italic');
  });

  it('parseTextFile passes plain text through unchanged', async () => {
    const text = 'Just a paragraph.\n\nAnd another one.';
    expect(await parseTextFile(textFile('book.txt', text))).toBe(text);
  });
});

// ---------------------------------------------------------------------------
// 4. HTML import
// ---------------------------------------------------------------------------

describe('4. HTML import', () => {
  it('converts <p><em>Thoughts</em></p> into *Thoughts*', async () => {
    const html = '<html><body><p><em>Thoughts</em></p><p><strong>He</strong> refused.</p></body></html>';
    const md = await parseHtmlFile(textFile('book.html', html, 'text/html'));
    expect(md).toBe('*Thoughts*\n\n**He** refused.');
  }, 60000);
});

// ---------------------------------------------------------------------------
// 5. Inline tokenizer (decision 6)
// ---------------------------------------------------------------------------

describe('5. Inline tokenizer', () => {
  it('produces the exact spans for a mixed italic/bold sentence', () => {
    const spans = parseInlineFormatting('She thought, *I must leave*, but **he** refused.');
    expect(spans).toEqual([
      { text: 'She thought, ', style: 'normal' },
      { text: 'I must leave', style: 'italic' },
      { text: ', but ', style: 'normal' },
      { text: 'he', style: 'bold' },
      { text: ' refused.', style: 'normal' },
    ]);
  });

  it('keeps _ inside a word literal', () => {
    const spans = parseInlineFormatting('snake_case_name stays literal');
    expect(spans).toEqual([{ text: 'snake_case_name stays literal', style: 'normal' }]);
  });

  it('keeps stray unmatched * and _ markers as literal text', () => {
    const input = 'a * b _ c and 2 * 3 * 4_';
    const spans = parseInlineFormatting(input);
    expect(spans.every((s) => s.style === 'normal')).toBe(true);
    expect(spans.map((s) => s.text).join('')).toBe(input);
  });

  it('honours \\* and \\_ escapes', () => {
    const spans = parseInlineFormatting('literal \\*stars\\* and \\_bars\\_');
    expect(spans.every((s) => s.style === 'normal')).toBe(true);
    expect(spans.map((s) => s.text).join('')).toBe('literal *stars* and _bars_');
  });

  it('markdownToHtmlInline emits <em>/<strong> and never leaks markers', () => {
    const html = markdownToHtmlInline('She thought, *I must leave*, but **he** refused.');
    expect(html).toContain('<em>I must leave</em>');
    expect(html).toContain('<strong>he</strong>');
    expect(html).not.toContain('*');

    expect(markdownToHtmlInline('snake_case_name')).toBe('snake_case_name');

    const escaped = markdownToHtmlInline('literal \\*stars\\*');
    expect(escaped).not.toContain('<em>');
    expect(escaped).toContain('stars');
    expect(escaped).not.toContain('\\');
  });
});

// ---------------------------------------------------------------------------
// scene breaks (decision 17) + epigraphs (decision 18A)
// ---------------------------------------------------------------------------

describe('scene-break whole-line rule', () => {
  it('recognises the listed markers only when they are the whole line', () => {
    for (const line of ['*', '**', '***', '* * *', '#', '##', '###', '---', '----', '❧']) {
      expect(isSceneBreakLine(line), line).toBe(true);
    }
    for (const line of ['***words***', '### Chapter One', 'text ***', '*** text', '   ', '-----x']) {
      expect(isSceneBreakLine(line), line).toBe(false);
    }
  });

  it('detectChapters keeps a whole-line *** as its own paragraph and a scene break', () => {
    const chapters = detectChapters('# Chapter One\n\nBefore.\n\n***\n\nAfter.\n');
    expect(chapters.length).toBe(1);
    const ch = chapters[0]!;
    expect(ch.title).toBe('Chapter One');
    // The marker survives verbatim as a standalone paragraph between the two bodies.
    expect(ch.content.split(/\n{2,}/).map((p) => p.trim())).toEqual(['Before.', '***', 'After.']);
    // ...and it is recognised as a break at exactly that paragraph's offset.
    expect(detectSceneBreaks(ch.content)).toEqual([ch.content.indexOf('***')]);
    expect(ch.content.indexOf('***')).toBe('Before.\n\n'.length);
  });
});

describe('epigraph / subtitle fields (decision 18A)', () => {
  it('a > quote line directly under the title becomes the epigraph, not content', async () => {
    const md = '# Chapter One\n\n> The night was long.\n\nBody text begins here.\n';
    const chapters = detectChapters(md);
    expect(chapters.length).toBe(1);
    const ch = chapters[0]!;
    expect(ch.epigraph).toBe('The night was long.');
    expect(ch.content).toBe('Body text begins here.');

    const zip = await openZip(await buildEpub(makeState(md)));
    const entry = zip.file('OEBPS/chapter-1.xhtml');
    expect(entry).not.toBeNull();
    const xhtml = await entry!.async('string');
    expect(xhtml).toContain('class="epigraph"');
    expect(xhtml).not.toContain('class="subtitle"');
    const titleAt = xhtml.indexOf('<h1');
    const epigraphAt = xhtml.indexOf('class="epigraph"');
    const bodyAt = xhtml.indexOf('Body text begins here.');
    expect(titleAt).toBeGreaterThan(-1);
    expect(epigraphAt).toBeGreaterThan(titleAt);
    expect(bodyAt).toBeGreaterThan(epigraphAt);
    expect(xhtml.split('The night was long.').length - 1).toBe(1);
    expect(xhtml.split('Body text begins here.').length - 1).toBe(1);
  }, 120000);

  it('renders no epigraph or subtitle for a plain chapter', async () => {
    const md = '# Chapter One\n\nOnly body text.\n';
    const ch = detectChapters(md)[0]!;
    expect(ch.epigraph).toBe('');
    expect(ch.subtitle).toBe('');
    expect(ch.content).toBe('Only body text.');

    const zip = await openZip(await buildEpub(makeState(md)));
    const entry = zip.file('OEBPS/chapter-1.xhtml');
    expect(entry).not.toBeNull();
    const xhtml = await entry!.async('string');
    expect(xhtml).not.toContain('class="epigraph"');
    expect(xhtml).not.toContain('class="subtitle"');
    expect(xhtml).toContain('Only body text.');
    expect(xhtml.split('Only body text.').length - 1).toBe(1);
  }, 120000);

  it('renders epigraph then subtitle between the title and the first body paragraph', async () => {
    const md =
      '# The Lighthouse\n\n> The night was long.\n\n*Be not afraid.*\n\nPlain body here.\n';
    const ch = detectChapters(md)[0]!;
    expect(ch.epigraph).toBe('The night was long.');
    expect(ch.subtitle).toBe('Be not afraid.');
    expect(ch.content).toBe('Plain body here.');

    const state = makeState(md);
    const zip = await openZip(await buildEpub(state));
    const entry = zip.file('OEBPS/chapter-1.xhtml');
    expect(entry).not.toBeNull();
    const xhtml = await entry!.async('string');
    const titleAt = xhtml.indexOf('<h1');
    const epigraphAt = xhtml.indexOf('class="epigraph"');
    const subtitleAt = xhtml.indexOf('class="subtitle"');
    const bodyAt = xhtml.indexOf('Plain body here.');
    expect(titleAt).toBeGreaterThan(-1);
    expect(epigraphAt).toBeGreaterThan(titleAt);
    expect(subtitleAt).toBeGreaterThan(epigraphAt);
    expect(bodyAt).toBeGreaterThan(subtitleAt);
    for (const text of ['The night was long.', 'Be not afraid.', 'Plain body here.']) {
      expect(xhtml.split(text).length - 1, text).toBe(1);
    }

    const pdf = await buildPdf(state, '6x9');
    expect(pdf.pageCount).toBeGreaterThanOrEqual(1);
    expect(pdf.blob.size).toBeGreaterThan(1000);
  }, 120000);
});

// ---------------------------------------------------------------------------
// import errors (decision 10A) + legacy .doc (decision 2B)
// ---------------------------------------------------------------------------

describe('parseManuscriptFile errors', () => {
  it('rejects .xyz with the real ERR_IMPORT_INVALID_FORMAT wording, and still imports a supported extension', async () => {
    const file = textFile('manuscript.xyz', 'not a book');
    const err = await parseManuscriptFile(file).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(AppError);
    const appErr = err as AppError;
    expect(appErr.code).toBe('ERR_IMPORT_INVALID_FORMAT');

    // Must be the catalog factory's exact sentence — an incidental TypeError
    // (or any other throw) cannot satisfy this.
    const parts = /^Expected (.+) file format, but detected (.+)\.$/.exec(appErr.message);
    expect(parts).not.toBeNull();
    expect(appErr.message).toBe(ERR_IMPORT_INVALID_FORMAT(parts![1]!, parts![2]!).message);
    expect(parts![2]!.toLowerCase()).toContain('xyz');
    expect(appErr.title).toBe(ERR_IMPORT_INVALID_FORMAT('', '').title);
    expect(appErr.remediation).toBe(ERR_IMPORT_INVALID_FORMAT('', '').remediation);

    // The user-facing guidance names the formats that *are* supported.
    const guidance = `${appErr.message} ${appErr.remediation}`;
    for (const ext of ['.docx', '.rtf', '.md', '.txt']) {
      expect(guidance, ext).toContain(ext);
    }

    // Same entry point, supported extension: real import still works.
    const ok = await parseManuscriptFile(
      textFile(
        'book.md',
        '# Chapter One\n\nShe thought, *I must leave*, but **he** refused.\n',
        'text/markdown',
      ),
    );
    expect(ok.markdown).toContain('# Chapter One');
    expect(ok.markdown).toContain('She thought, *I must leave*, but **he** refused.');
  }, 60000);

  it('rejects non-OLE2 .doc bytes with the specific encrypted/invalid-format catalog error', async () => {
    const bytes = new TextEncoder().encode('this is definitely not a CFB document');
    // Not the OLE2/CFB magic number D0 CF 11 E0 A1 B1 1A E1.
    expect(Array.from(bytes.slice(0, 4))).not.toEqual([0xd0, 0xcf, 0x11, 0xe0]);
    const bogus = new File([bytes as unknown as BlobPart], 'legacy.doc', {
      type: 'application/msword',
    });

    const err = await parseManuscriptFile(bogus).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(AppError);
    const appErr = err as AppError;
    expect(['ERR_IMPORT_ENCRYPTED_FILE', 'ERR_IMPORT_INVALID_FORMAT']).toContain(appErr.code);

    if (appErr.code === 'ERR_IMPORT_ENCRYPTED_FILE') {
      const expected = ERR_IMPORT_ENCRYPTED_FILE();
      expect(appErr.message).toBe(expected.message);
      expect(appErr.title).toBe(expected.title);
      expect(appErr.remediation).toBe(expected.remediation);
      expect(appErr.message).toContain('legacy .doc');
    } else {
      const parts = /^Expected (.+) file format, but detected (.+)\.$/.exec(appErr.message);
      expect(parts).not.toBeNull();
      expect(appErr.message).toBe(ERR_IMPORT_INVALID_FORMAT(parts![1]!, parts![2]!).message);
      expect(appErr.title).toBe(ERR_IMPORT_INVALID_FORMAT('', '').title);
      expect(appErr.remediation).toBe(ERR_IMPORT_INVALID_FORMAT('', '').remediation);
    }
    expect(appErr.subsystem).toBe('IMPORT');
  }, 60000);
});

// ---------------------------------------------------------------------------
// 6. EPUB XHTML output
// ---------------------------------------------------------------------------

describe('6. EPUB XHTML output', () => {
  it('renders <em>/<strong> with no literal asterisks in the chapter body', async () => {
    const state = makeState('# Chapter One\n\nShe thought, *I must leave*, but **he** refused.\n');
    const zip = await openZip(await buildEpub(state));
    const entry = zip.file('OEBPS/chapter-1.xhtml');
    expect(entry).not.toBeNull();
    const xhtml = await entry!.async('string');
    expect(xhtml).toContain('<em>I must leave</em>');
    expect(xhtml).toContain('<strong>he</strong>');

    const bodyStart = xhtml.indexOf('<body');
    expect(bodyStart).toBeGreaterThan(-1);
    const bodyText = xhtml.slice(bodyStart).replace(/<[^>]*>/g, '');
    expect(bodyText).not.toContain('*');
    expect(bodyText).toContain('I must leave');
    expect(bodyText).toContain('he');
  }, 120000);

  it('renders a recognised epigraph and subtitle under the chapter title (decision 18A)', async () => {
    const state = makeState(
      '# The Lighthouse\n\n> The night was long.\n\n*Be not afraid.*\n\nPlain body here.\n',
    );
    const zip = await openZip(await buildEpub(state));
    const entry = zip.file('OEBPS/chapter-1.xhtml');
    expect(entry).not.toBeNull();
    const xhtml = await entry!.async('string');
    const titleAt = xhtml.indexOf('<h1');
    const epigraphAt = xhtml.indexOf('class="epigraph"');
    const epigraphTextAt = xhtml.indexOf('The night was long.');
    const subtitleAt = xhtml.indexOf('class="subtitle"');
    const subtitleTextAt = xhtml.indexOf('Be not afraid.');
    const bodyAt = xhtml.indexOf('Plain body here.');
    expect(titleAt).toBeGreaterThan(-1);
    expect(epigraphAt).toBeGreaterThan(titleAt);
    expect(epigraphTextAt).toBeGreaterThan(epigraphAt);
    expect(subtitleAt).toBeGreaterThan(epigraphTextAt);
    expect(subtitleTextAt).toBeGreaterThan(subtitleAt);
    expect(bodyAt).toBeGreaterThan(subtitleTextAt);
    // The body text sits in a real paragraph opened after the subtitle element.
    expect(xhtml.slice(subtitleTextAt, bodyAt)).toContain('<p');
    for (const text of ['The night was long.', 'Be not afraid.', 'Plain body here.']) {
      expect(xhtml.split(text).length - 1, text).toBe(1);
    }
  }, 120000);
});

// ---------------------------------------------------------------------------
// 7. PDF layout runner
// ---------------------------------------------------------------------------

type DrawnRun = { str: string; x: number; y: number; font: string; style: string };
type FakeDoc = Parameters<typeof renderStyledParagraphs>[0];
type RenderOpts = Parameters<typeof renderStyledParagraphs>[2];

// Monospace measurement model: every character (space included) is 6 units.
const CHAR_W = 6;

/** Hand-written jsPDF stand-in recording each drawn run plus its active font. */
function makeFakeDoc() {
  const drawn: DrawnRun[] = [];
  const pageCalls: string[] = [];
  let font = '';
  let style = '';
  const fake = {
    setFont(family: string, fontStyle?: string): void {
      font = family;
      style = fontStyle ?? '';
    },
    setFontSize(_size: number): void {},
    getTextWidth(text: string): number {
      return text.length * CHAR_W;
    },
    getTextDimensions(text: string): { w: number; h: number } {
      return { w: text.length * CHAR_W, h: 12 };
    },
    text(str: string, x: number, y: number, _opts?: unknown): void {
      drawn.push({ str, x, y, font, style });
    },
    textWithLink(str: string, x: number, y: number, _opts?: unknown): void {
      drawn.push({ str, x, y, font, style });
    },
  };
  return { doc: fake as unknown as FakeDoc, drawn, pageCalls };
}

function renderOpts(maxWidth: number, pageCalls: string[]): RenderOpts {
  return {
    x: 0,
    y: 0,
    maxWidth,
    lineHeight: 12,
    pageH: 1000,
    margin: 50,
    bodyFont: 'Test',
    bodySize: 10,
    dropCaps: false,
    firstLineSmallCaps: false,
    paragraphIndent: false,
    sceneBreakOrnament: '***',
    finishPage: () => { pageCalls.push('finish'); },
    newPage: () => { pageCalls.push('new'); },
  };
}

const isBoldRun = (r: DrawnRun): boolean => /bold/i.test(`${r.font} ${r.style}`);
const isItalicRun = (r: DrawnRun): boolean => /italic|oblique/i.test(`${r.font} ${r.style}`);
const runsContaining = (drawn: DrawnRun[], word: string): DrawnRun[] =>
  drawn.filter((d) => d.str.includes(word));

describe('7. PDF layout runner', () => {
  it('draws bold / italic / bold-italic runs with matching fonts and no literal markers', async () => {
    // Each styled segment is a single word, so the runner must draw it as its own
    // run carrying that span's font.
    const content = 'Alpha *emphasised* beta **strongword** gamma ***bothstyles*** delta.';
    const { doc, drawn, pageCalls } = makeFakeDoc();
    renderStyledParagraphs(doc, content, renderOpts(120, pageCalls));

    expect(drawn.length).toBeGreaterThan(0);
    const allText = drawn.map((d) => d.str).join('');
    expect(allText).not.toContain('*');
    expect(allText).not.toContain('_');
    // Nothing dropped, duplicated or reordered by the layout runner.
    expect(allText.replace(/\s+/g, '')).toBe('Alphaemphasisedbetastrongwordgammabothstylesdelta.');

    const expected: Array<[string, boolean, boolean]> = [
      ['Alpha', false, false],
      ['emphasised', false, true],
      ['beta', false, false],
      ['strongword', true, false],
      ['gamma', false, false],
      ['bothstyles', true, true],
      ['delta.', false, false],
    ];
    for (const [word, bold, italic] of expected) {
      const runs = runsContaining(drawn, word);
      expect(runs.length, word).toBeGreaterThan(0);
      for (const run of runs) {
        expect(isBoldRun(run), `${word} bold`).toBe(bold);
        expect(isItalicRun(run), `${word} italic`).toBe(italic);
      }
    }

    // Real export end-to-end: no-crash guard with the measured page count.
    const state = makeState(
      '# Chapter One\n\nShe thought, *I must leave*, but **he** refused. ***Both*** were certain.\n',
    );
    const result = await buildPdf(state, '6x9');
    expect(result.pageCount).toBe(6);
    expect(result.blob.size).toBeGreaterThan(1000);
  }, 120000);

  it('splits an over-long word with hyphens, every fragment fitting the line (decision 15B)', async () => {
    const longWord = 'supercalifragilistic'.repeat(12);
    const maxWidth = 120; // 20 monospace characters per line
    const { doc, drawn, pageCalls } = makeFakeDoc();
    renderStyledParagraphs(doc, `Before ${longWord} after.`, renderOpts(maxWidth, pageCalls));

    expect(drawn.length).toBeGreaterThan(2);
    // Every drawn fragment fits inside the text column.
    for (const run of drawn) {
      expect(run.str.length * CHAR_W, run.str).toBeLessThanOrEqual(maxWidth + 1e-6);
      expect(run.x + run.str.length * CHAR_W, run.str).toBeLessThanOrEqual(maxWidth + 1e-6);
    }
    // The word is broken across lines, each break marked with a hyphen.
    const hyphenated = drawn.filter((d) => d.str.endsWith('-'));
    expect(hyphenated.length).toBeGreaterThanOrEqual(2);
    for (const run of hyphenated) {
      expect(longWord).toContain(run.str.slice(0, -1));
    }
    // The fragments reconstruct the full word, with the surrounding text intact.
    const collapsed = drawn.map((d) => d.str).join('').replace(/[\s-]/g, '');
    expect(collapsed).toBe(`Before${longWord}after.`);

    // Real export end-to-end: no-crash guard with the measured page count.
    const state = makeState(`# Chapter One\n\nBefore ${longWord} after.\n`);
    const result = await buildPdf(state, '6x9');
    expect(result.pageCount).toBe(6);
    expect(result.blob.size).toBeGreaterThan(1000);
  }, 120000);
});