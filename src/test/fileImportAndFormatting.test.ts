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
import { detectChapters } from '../dovepress/chapterDetector';
import { SAMPLE_FRONT_MATTER } from '../dovepress/sample';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { buildEpub, buildPdf } from '../dovepress/export';
import type { AppState } from '../dovepress/types';

const FONTS_DIR = join(process.cwd(), 'public', 'fonts');

type AnyFn = (...args: any[]) => any;

const MODULE_SPECS = [
  '../dovepress/chapterFormat',
  '../dovepress/fileImport',
  '../dovepress/fileImports',
  '../dovepress/importers',
  '../dovepress/import',
  '../dovepress/imports',
  '../dovepress/inlineFormat',
  '../dovepress/inlineFormatting',
  '../dovepress/markdown',
  '../dovepress/markdownInline',
  '../dovepress/chapterDetector',
  '../dovepress/rtf',
  '../dovepress/rtfReader',
  '../dovepress/docx',
  '../dovepress/export',
  '../dovepress/formatting',
  '../dovepress/parsers',
  '../dovepress/parse',
  '../dovepress/utils',
];

const moduleCache = new Map<string, Record<string, unknown> | null>();

async function loadModule(spec: string): Promise<Record<string, unknown> | null> {
  if (moduleCache.has(spec)) return moduleCache.get(spec) ?? null;
  let mod: Record<string, unknown> | null = null;
  try {
    mod = (await import(/* @vite-ignore */ spec)) as Record<string, unknown>;
  } catch {
    mod = null;
  }
  moduleCache.set(spec, mod);
  return mod;
}

/** Resolve an export by name across the dovepress modules. */
async function api(name: string): Promise<AnyFn> {
  for (const spec of MODULE_SPECS) {
    const mod = await loadModule(spec);
    const fn = mod ? mod[name] : undefined;
    if (typeof fn === 'function') return fn as AnyFn;
  }
  throw new Error(`Expected export "${name}" was not found in any dovepress module`);
}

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

/** Normalise whatever an importer hands back into Markdown text. */
function toText(out: unknown): string {
  if (typeof out === 'string') return out;
  if (typeof out === 'object' && out !== null) {
    const rec = out as Record<string, unknown>;
    for (const key of ['markdown', 'text', 'content', 'rawText', 'body', 'value']) {
      const v = rec[key];
      if (typeof v === 'string') return v;
    }
  }
  return '';
}

/**
 * Call an importer with the first argument shape that yields output matching
 * `probe` (File vs. raw string vs. bytes). Returns the last output so a mismatch
 * is reported by the assertion rather than swallowed here.
 */
async function callWithShapes(fn: AnyFn, args: unknown[], probe?: RegExp): Promise<string> {
  let last = '';
  let firstError: unknown = null;
  for (const arg of args) {
    try {
      const out = toText(await fn(arg));
      last = out;
      if (!probe || probe.test(out)) return out;
    } catch (err) {
      if (firstError === null) firstError = err;
    }
  }
  if (last === '' && firstError !== null) throw firstError;
  return last;
}

function textFile(name: string, text: string, type = 'text/plain'): File {
  return new File([text], name, { type });
}

function chapterText(ch: unknown): string {
  const rec = ch as Record<string, unknown>;
  for (const key of ['content', 'text', 'body', 'markdown', 'rawText']) {
    const v = rec[key];
    if (typeof v === 'string') return v;
  }
  return '';
}

function chapterField(ch: unknown, keys: string[]): string {
  const rec = ch as Record<string, unknown>;
  for (const key of keys) {
    const v = rec[key];
    if (typeof v === 'string') return v;
  }
  return '';
}

// ---------------------------------------------------------------------------
// inline span normalisation
// ---------------------------------------------------------------------------

type Span = { text: string; bold: boolean; italic: boolean };

function truthy(v: unknown): boolean {
  return v === true;
}

function normalizeSpans(raw: unknown): Span[] {
  let arr: unknown[] = [];
  if (Array.isArray(raw)) arr = raw;
  else if (typeof raw === 'object' && raw !== null) {
    const rec = raw as Record<string, unknown>;
    if (Array.isArray(rec['spans'])) arr = rec['spans'] as unknown[];
    else if (Array.isArray(rec['tokens'])) arr = rec['tokens'] as unknown[];
  }
  const out: Span[] = [];
  const push = (span: Span) => {
    if (span.text === '') return;
    const prev = out[out.length - 1];
    if (prev && prev.bold === span.bold && prev.italic === span.italic) {
      prev.text += span.text;
      return;
    }
    out.push({ ...span });
  };
  for (const item of arr) {
    if (typeof item === 'string') {
      push({ text: item, bold: false, italic: false });
      continue;
    }
    if (typeof item !== 'object' || item === null) continue;
    const s = item as Record<string, unknown>;
    const text = String(s['text'] ?? s['content'] ?? s['value'] ?? '');
    const style = String(s['style'] ?? s['kind'] ?? s['type'] ?? s['format'] ?? '').toLowerCase();
    const marks = Array.isArray(s['marks']) ? (s['marks'] as unknown[]).map((m) => String(m)) : [];
    const bold =
      truthy(s['bold']) || truthy(s['b']) || style.includes('bold') || style === 'strong' || marks.includes('bold');
    const italic =
      truthy(s['italic']) || truthy(s['i']) ||
      style.includes('italic') || style.includes('oblique') || style === 'em' || marks.includes('italic');
    push({ text, bold, italic });
  }
  return out;
}

function spanFor(spans: Span[], needle: string): Span {
  const found = spans.find((s) => s.text.includes(needle));
  if (!found) throw new Error(`No span containing "${needle}" in ${JSON.stringify(spans)}`);
  return found;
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
    activeThemeId: 'clean',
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
    const parseDocx = await api('parseDocx');
    const file = await makeDocxFile();
    const md = await callWithShapes(parseDocx, [file, await blobToArrayBuffer(file)], /I must leave/);
    expect(md).toMatch(/\*I must leave\*/);
    expect(md).toMatch(/\*\*he\*\*/);
    expect(md).toContain('She thought,');
    expect(md).not.toContain('<w:');
    expect(md).not.toContain('<em>');
    expect(md).not.toContain('<strong>');
  }, 60000);

  it('parseManuscriptFile routes .docx through the DOCX reader', async () => {
    const parseManuscriptFile = await api('parseManuscriptFile');
    const file = await makeDocxFile();
    const md = toText(await parseManuscriptFile(file));
    expect(md).toMatch(/\*I must leave\*/);
    expect(md).toMatch(/\*\*he\*\*/);
  }, 60000);
});

// ---------------------------------------------------------------------------
// 2. RTF import
// ---------------------------------------------------------------------------

describe('2. RTF import', () => {
  it('converts \\i and \\b control words to * and ** Markdown', async () => {
    const parseRtf = await api('parseRtf');
    const md = await callWithShapes(
      parseRtf,
      [RTF_SIMPLE, textFile('manuscript.rtf', RTF_SIMPLE, 'application/rtf')],
      /I must leave/,
    );
    expect(md).toMatch(/\*I must leave\s*\*/);
    expect(md).toMatch(/\*\*he\s*\*\*/);
    expect(md).not.toContain('\\i');
    expect(md).not.toContain('\\b');
    expect(md).not.toContain('\\rtf');
  }, 60000);

  it('restores bold-only after a nested {\\b ... {\\i ...} ...} group', async () => {
    const parseRtf = await api('parseRtf');
    const parseInlineFormatting = await api('parseInlineFormatting');
    const md = await callWithShapes(
      parseRtf,
      [RTF_NESTED, textFile('nested.rtf', RTF_NESTED, 'application/rtf')],
      /bold-only/,
    );
    const spans = normalizeSpans(await parseInlineFormatting(md));

    const outer = spanFor(spans, 'bold-only');
    expect(outer.bold).toBe(true);
    expect(outer.italic).toBe(false);

    const inner = spanFor(spans, 'both');
    expect(inner.italic).toBe(true);

    const plain = spanFor(spans, 'plain');
    expect(plain.bold).toBe(false);
    expect(plain.italic).toBe(false);
  }, 60000);
});

// ---------------------------------------------------------------------------
// 3. Markdown import + chapter detection (decision 4B)
// ---------------------------------------------------------------------------

describe('3. Markdown import', () => {
  it('keeps inline Markdown intact and splits chapters on any # / ## heading', async () => {
    const parseMarkdownFile = await api('parseMarkdownFile');
    const md = await callWithShapes(
      parseMarkdownFile,
      [textFile('book.md', MD_CHAPTERS, 'text/markdown'), MD_CHAPTERS],
      /Chapter One/,
    );
    expect(md).toContain('*I must leave*');
    expect(md).toContain('**he**');

    const chapters = detectChapters(md);
    expect(chapters.map((c) => c.title)).toEqual(['Chapter One', 'A Strange Heading', 'Chapter Two']);
    expect(chapters.length).toBe(3);
    expect(chapterText(chapters[0])).toContain('*I must leave*');
    expect(chapters[0]!.title).not.toContain('#');
    expect(chapters[1]!.title).not.toContain('#');
  });

  it('plainTitle strips heading hashes for TOC / running headers (decision 16)', async () => {
    const plainTitle = await api('plainTitle');
    expect(plainTitle('# Chapter One')).toBe('Chapter One');
    expect(plainTitle('## Chapter Two')).toBe('Chapter Two');
    const styled = String(plainTitle('# *Chapter* One'));
    expect(styled).not.toContain('#');
    expect(styled).toContain('Chapter');
    expect(styled).toContain('One');
  });

  it('parseTextFile passes plain text through unchanged', async () => {
    const parseTextFile = await api('parseTextFile');
    const text = 'Just a paragraph.\n\nAnd another one.';
    const out = await callWithShapes(parseTextFile, [textFile('book.txt', text), text], /Just a paragraph/);
    expect(out).toContain('Just a paragraph.');
    expect(out).toContain('And another one.');
  });
});

// ---------------------------------------------------------------------------
// 4. HTML import
// ---------------------------------------------------------------------------

describe('4. HTML import', () => {
  it('converts <p><em>Thoughts</em></p> into *Thoughts*', async () => {
    const parseHtmlFile = await api('parseHtmlFile');
    const html = '<html><body><p><em>Thoughts</em></p><p><strong>He</strong> refused.</p></body></html>';
    const md = await callWithShapes(
      parseHtmlFile,
      [textFile('book.html', html, 'text/html'), html],
      /Thoughts/,
    );
    expect(md).toMatch(/\*Thoughts\*/);
    expect(md).toMatch(/\*\*He\*\*/);
    expect(md).not.toContain('<em>');
    expect(md).not.toContain('<strong>');
    expect(md).not.toContain('<p>');
  }, 60000);
});

// ---------------------------------------------------------------------------
// 5. Inline tokenizer (decision 6)
// ---------------------------------------------------------------------------

describe('5. Inline tokenizer', () => {
  it('produces the exact spans for a mixed italic/bold sentence', async () => {
    const parseInlineFormatting = await api('parseInlineFormatting');
    const spans = normalizeSpans(
      await parseInlineFormatting('She thought, *I must leave*, but **he** refused.'),
    );
    expect(spans).toEqual([
      { text: 'She thought, ', bold: false, italic: false },
      { text: 'I must leave', bold: false, italic: true },
      { text: ', but ', bold: false, italic: false },
      { text: 'he', bold: true, italic: false },
      { text: ' refused.', bold: false, italic: false },
    ]);
  });

  it('keeps _ inside a word literal', async () => {
    const parseInlineFormatting = await api('parseInlineFormatting');
    const spans = normalizeSpans(await parseInlineFormatting('snake_case_name stays literal'));
    expect(spans).toEqual([{ text: 'snake_case_name stays literal', bold: false, italic: false }]);
  });

  it('keeps stray unmatched * and _ markers as literal text', async () => {
    const parseInlineFormatting = await api('parseInlineFormatting');
    const input = 'a * b _ c and 2 * 3 * 4_';
    const spans = normalizeSpans(await parseInlineFormatting(input));
    expect(spans.every((s) => !s.bold && !s.italic)).toBe(true);
    expect(spans.map((s) => s.text).join('')).toBe(input);
  });

  it('honours \\* and \\_ escapes', async () => {
    const parseInlineFormatting = await api('parseInlineFormatting');
    const spans = normalizeSpans(await parseInlineFormatting('literal \\*stars\\* and \\_bars\\_'));
    expect(spans.every((s) => !s.bold && !s.italic)).toBe(true);
    expect(spans.map((s) => s.text).join('')).toBe('literal *stars* and _bars_');
  });

  it('markdownToHtmlInline emits <em>/<strong> and never leaks markers', async () => {
    const markdownToHtmlInline = await api('markdownToHtmlInline');
    const html = String(await markdownToHtmlInline('She thought, *I must leave*, but **he** refused.'));
    expect(html).toContain('<em>I must leave</em>');
    expect(html).toContain('<strong>he</strong>');
    expect(html).not.toContain('*');

    expect(String(await markdownToHtmlInline('snake_case_name'))).toBe('snake_case_name');

    const escaped = String(await markdownToHtmlInline('literal \\*stars\\*'));
    expect(escaped).not.toContain('<em>');
    expect(escaped).toContain('stars');
    expect(escaped).not.toContain('\\');
  });
});

// ---------------------------------------------------------------------------
// scene breaks (decision 17) + epigraphs (decision 18A)
// ---------------------------------------------------------------------------

describe('scene-break whole-line rule', () => {
  it('recognises the listed markers only when they are the whole line', async () => {
    const isSceneBreakLine = await api('isSceneBreakLine');
    for (const line of ['*', '**', '***', '* * *', '#', '##', '###', '---', '----', '❧']) {
      expect(isSceneBreakLine(line), line).toBe(true);
    }
    for (const line of ['***words***', '### Chapter One', 'text ***', '*** text', '   ', '-----x']) {
      expect(isSceneBreakLine(line), line).toBe(false);
    }
  });

  it('detectChapters turns a whole-line *** into a break, not content markers', () => {
    const chapters = detectChapters('# Chapter One\n\nBefore.\n\n***\n\nAfter.\n');
    expect(chapters.length).toBe(1);
    const text = chapterText(chapters[0]);
    expect(text).toContain('Before.');
    expect(text).toContain('After.');
  });
});

describe('epigraph / subtitle fields (decision 18A)', () => {
  it('a > quote line directly under the title becomes the epigraph, not content', () => {
    const chapters = detectChapters(
      '# Chapter One\n\n> The night was long.\n\nBody text begins here.\n',
    );
    expect(chapters.length).toBe(1);
    const ch = chapters[0]!;
    const epigraph = chapterField(ch, ['epigraph', 'epigraphText']);
    expect(epigraph).toContain('The night was long.');
    const text = chapterText(ch);
    expect(text).toContain('Body text begins here.');
    expect(text).not.toContain('The night was long.');
  });

  it('chapters expose the two new fields even when the source marks nothing', () => {
    const ch = detectChapters('# Chapter One\n\nOnly body text.\n')[0]! as unknown as Record<
      string,
      unknown
    >;
    expect('epigraph' in ch || 'epigraphText' in ch).toBe(true);
    expect('subtitle' in ch || 'subtitleText' in ch).toBe(true);
    expect(chapterField(ch, ['epigraph', 'epigraphText'])).toBe('');
    expect(chapterField(ch, ['subtitle', 'subtitleText'])).toBe('');
  });
});

// ---------------------------------------------------------------------------
// import errors (decision 10A) + legacy .doc (decision 2B)
// ---------------------------------------------------------------------------

describe('parseManuscriptFile errors', () => {
  it('rejects an unknown extension with an inline-friendly error message', async () => {
    const parseManuscriptFile = await api('parseManuscriptFile');
    const file = textFile('manuscript.xyz', 'not a book');
    let message = '';
    try {
      await parseManuscriptFile(file);
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }
    expect(message).not.toBe('');
    expect(message).toMatch(/\.xyz|xyz|unsupported|unknown|not supported|cannot|can't/i);
  });

  it('parseDoc surfaces a failure for bytes that are not a legacy .doc', async () => {
    const parseDoc = await api('parseDoc');
    const bogus = textFile('legacy.doc', 'this is definitely not a CFB document', 'application/msword');
    let failed = false;
    try {
      const out = await parseDoc(bogus);
      if (typeof out === 'object' && out !== null && 'error' in (out as Record<string, unknown>)) {
        failed = true;
      }
    } catch {
      failed = true;
    }
    expect(failed).toBe(true);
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
    expect(xhtml).toContain('class="epigraph"');
    expect(xhtml).toContain('The night was long.');
    expect(xhtml).toContain('class="subtitle"');
    expect(xhtml).toContain('Be not afraid.');
    expect(xhtml).toContain('Plain body here.');
  }, 120000);
});

// ---------------------------------------------------------------------------
// 7. PDF layout runner
// ---------------------------------------------------------------------------

describe('7. PDF layout runner', () => {
  it('builds a PDF containing bold and italic runs', async () => {
    const state = makeState(
      '# Chapter One\n\nShe thought, *I must leave*, but **he** refused. ***Both*** were certain.\n',
    );
    const result = await buildPdf(state, '6x9');
    expect(result.pageCount).toBeGreaterThanOrEqual(1);
    expect(result.blob).toBeTruthy();
    expect(result.blob.size).toBeGreaterThan(1000);
  }, 120000);

  it('builds without error when a single word is longer than the line (decision 15B)', async () => {
    // No exported hyphenation helper is assumed here; the word-by-word layout must
    // simply survive an over-long word (broken with a hyphen at the break).
    const longWord = 'supercalifragilistic'.repeat(12);
    const state = makeState(`# Chapter One\n\nBefore ${longWord} after.\n`);
    const result = await buildPdf(state, '6x9');
    expect(result.pageCount).toBeGreaterThanOrEqual(1);
    expect(result.blob.size).toBeGreaterThan(1000);
  }, 120000);
});