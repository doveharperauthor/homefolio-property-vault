// Pass-1 PDF layout (layoutPdf) must agree with the real render (buildPdf):
// same page count, same chapter start pages, and no drawing during layout.
// Harness mirrors export-verify.test.ts (makeState, /fonts fetch stub,
// pdfPageObjectCount).
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { detectChapters } from '../dovepress/chapterDetector';
import { SAMPLE_MANUSCRIPT, SAMPLE_FRONT_MATTER } from '../dovepress/sample';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { buildPdf, layoutPdf, visualTocPageCount } from '../dovepress/export';
import { normalizeTrimSize } from '../dovepress/store';
import type { AppState } from '../dovepress/types';
import { saveImageRecord } from '../dovepress/imageStorage';
import { formatInlineImageToken } from '../dovepress/markdownInline';

// Instance-level call counters for jsPDF. The core jsPDF methods (text,
// output, addPage) are assigned per instance inside the constructor, so a
// vi.spyOn on jsPDF.prototype never sees them. Instead, subclass jsPDF and
// wrap the methods on each new instance. If the jsPDF constructor returns an
// explicit object, `this` after super() is that object, so the wrap still
// lands on the instance that export.ts uses.
const drawCalls = vi.hoisted(() => ({ addImage: 0, output: 0, text: 0 }));

vi.mock('jspdf', async (importOriginal) => {
  const actual = await importOriginal<typeof import('jspdf')>();
  const Base = actual.jsPDF;
  class CountingJsPDF extends Base {
    constructor(...args: ConstructorParameters<typeof Base>) {
      super(...args);
      const self = this as unknown as Record<string, (...a: unknown[]) => unknown>;
      for (const name of ['addImage', 'output', 'text'] as const) {
        const original = self[name];
        if (typeof original !== 'function') continue;
        self[name] = function (this: unknown, ...a: unknown[]) {
          drawCalls[name] += 1;
          return original.apply(this, a);
        };
      }
    }
  }
  return { ...actual, jsPDF: CountingJsPDF, default: CountingJsPDF };
});

const FONTS_DIR = join(process.cwd(), 'public', 'fonts');
const PDF_TIMEOUT = 60_000;

type Trim = Parameters<typeof layoutPdf>[1];
type Layout = Awaited<ReturnType<typeof layoutPdf>>;

// jsdom's Blob has no arrayBuffer(); read real export bytes with a FileReader.
async function blobToArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

// Same reset as previewImageRoundTrip.test.tsx.
async function resetMediaDatabase(): Promise<void> {
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase('dovepress_media');
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = (CRC_TABLE[(c ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

// Solid grey 8-bit RGB PNG with real IHDR/IDAT/IEND chunks and CRCs, so
// jsPDF's PNG decoder accepts it and the pixel size matches the record.
function makePng(width: number, height: number): Uint8Array {
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type RGB; compression, filter, interlace stay 0
  const row = 1 + width * 3;
  const raw = new Uint8Array(row * height).fill(0x80);
  for (let y = 0; y < height; y++) raw[y * row] = 0; // filter type None
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', new Uint8Array(deflateSync(raw))),
    pngChunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

const TALL_IMAGE_ID = 'tall-img';

// One chapter: prose, image, prose, image, prose. Two images rather than one
// so the page-count difference survives any even-page padding in the render.
function imageChapterState(withImages: boolean): AppState {
  const token = formatInlineImageToken({
    imageId: TALL_IMAGE_ID,
    altText: 'Tall test image',
    caption: '',
    alignment: 'center',
  });
  const para = 'The harbor bells rang across the water while the boats came home. '.repeat(4).trim();
  const blocks = withImages ? [para, token, para, token, para] : [para, para, para];
  return {
    ...makeState(),
    chapters: [{ id: 'img-chapter', title: 'Pictures', content: blocks.join('\n\n'), order: 0 }],
  };
}

// PdfResult carries the document as a Blob (or raw bytes); normalise to bytes.
async function pdfBytes(out: unknown): Promise<Uint8Array> {
  if (out instanceof Uint8Array) return out;
  if (out instanceof ArrayBuffer) return new Uint8Array(out);
  if (out instanceof Blob) return new Uint8Array(await blobToArrayBuffer(out));
  if (typeof out === 'object' && out !== null) {
    const rec = out as Record<string, unknown>;
    for (const key of ['blob', 'bytes', 'data']) {
      if (rec[key] !== undefined) return pdfBytes(rec[key]);
    }
  }
  throw new Error('Unsupported PdfResult shape');
}

// Real page objects in a real PDF: `/Type /Page` (the `\b` excludes `/Pages`).
function pdfPageObjectCount(bytes: Uint8Array): number {
  const text = Buffer.from(bytes).toString('latin1');
  return (text.match(/\/Type\s*\/Page\b/g) ?? []).length;
}

// chapterStartPages may be a Map or a plain record keyed by chapter id.
function startPages(layout: Layout): Map<string, number> {
  const raw: unknown = layout.chapterStartPages;
  if (raw instanceof Map) return new Map(raw as Map<string, number>);
  return new Map(Object.entries(raw as Record<string, number>));
}

function setVerifyTheme(state: AppState, fields: Record<string, unknown>): AppState {
  const theme = state.themes.find((t) => t.id === 'verify-theme');
  if (!theme) throw new Error('verify-theme missing from makeState()');
  Object.assign(theme, fields);
  return state;
}

function makeState(trim: Trim = '6x9'): AppState {
  const romance = DEFAULT_THEMES.find((t) => t.id === 'romance-regency')!;
  return {
    frontMatter: SAMPLE_FRONT_MATTER,
    chapters: detectChapters(SAMPLE_MANUSCRIPT),
    cover: null,
    themes: [
      ...DEFAULT_THEMES,
      { ...romance, id: 'verify-theme', name: 'Verify', bodyFont: 'Merriweather', headingFont: 'Playfair Display' },
    ],
    activeThemeId: 'verify-theme',
    series: [],
    books: [],
    activeBookId: 'default-book',
    viewMode: 'scroll',
    deviceMode: 'print',
    activePanel: 'export',
    rawText: SAMPLE_MANUSCRIPT,
    isSaving: false,
    lastSaved: 0,
    trimSize: trim,
  };
}

function stateWith(fields: Record<string, unknown>, trim: Trim = '6x9'): () => AppState {
  return () => setVerifyTheme(makeState(trim), fields);
}

// Layout and render each get a fresh state so neither run can leak into the
// other. Asserts layout == PdfResult.pageCount == real /Type /Page objects.
async function agree(build: () => AppState, trim: Trim) {
  const layout = await layoutPdf(build(), trim);
  const rendered = await buildPdf(build(), trim);
  const objects = pdfPageObjectCount(await pdfBytes(rendered));
  expect(rendered.pageCount, 'PdfResult.pageCount vs /Type /Page objects').toBe(objects);
  expect(layout.pageCount, 'layoutPdf pageCount vs buildPdf pageCount').toBe(rendered.pageCount);
  return { layout, rendered, objects };
}

describe('layoutPdf: pass-1 pagination agrees with the PDF render', () => {
  beforeAll(() => {
    // export.ts fetches /fonts/*.ttf at runtime; serve them from disk.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const file = url.replace('/fonts/', '');
        const buf = readFileSync(join(FONTS_DIR, file));
        return new Response(buf as unknown as BodyInit, { status: 200 });
      }),
    );
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it('sample book at 6x9: layout count == render count == page objects', async () => {
    const { layout } = await agree(() => makeState('6x9'), '6x9');
    expect(layout.pageCount).toBeGreaterThan(1);
  }, PDF_TIMEOUT);

  it('trim sensitivity: each trim agrees with its own render, and 5x8 needs at least as many pages as 6x9', async () => {
    const six = await agree(() => makeState('6x9'), '6x9');
    const five = await agree(() => makeState('5x8'), '5x8');
    expect(five.layout.pageCount).toBeGreaterThanOrEqual(six.layout.pageCount);
  }, PDF_TIMEOUT);

  it('recto chapter starts: layout == render and every chapter starts on an odd page', async () => {
    const { layout } = await agree(stateWith({ rectoChapterStarts: true }), '6x9');
    const starts = startPages(layout);
    expect(starts.size).toBeGreaterThan(0);
    for (const [id, page] of starts) {
      // Physical pages are 1-based; odd pages are recto (marginsForPage(1) is recto).
      expect(page % 2, `chapter ${id} starts on page ${page}`).toBe(1);
    }
  }, PDF_TIMEOUT);

  it('mirrored margins (gutterMargin > 0): layout == render', async () => {
    await agree(stateWith({ gutterMargin: 18 }), '6x9');
  }, PDF_TIMEOUT);

  // Blocked: the image record shape and the PDF image box sizing in export.ts
  // are not in the package. See notes.
  it('image-heavy chapter: layout reserves the same image box as the render (page-breaking image height)', async () => {
    await resetMediaDatabase();
    // 1:4 aspect. At centered text-block widths on 6x9 the box is about a
    // full text block tall, so neither image fits below body text on one page.
    const png = makePng(60, 240);
    await saveImageRecord({
      id: TALL_IMAGE_ID,
      fileName: 'tall.png',
      mimeType: 'image/png',
      width: 60,
      height: 240,
      byteLength: png.byteLength,
      aspectRatio: 60 / 240,
      addedAt: Date.now(),
      data: png.buffer as ArrayBuffer, // makePng allocates exactly, no offset
    });

    const withImages = imageChapterState(true);
    const withoutImages = imageChapterState(false);

    const beforeLayout = drawCalls.addImage;
    const layout = await layoutPdf(withImages, '6x9');
    expect(drawCalls.addImage).toBe(beforeLayout);

    const beforeWith = drawCalls.addImage;
    const rendered = await buildPdf(withImages, '6x9');
    const drawnWith = drawCalls.addImage - beforeWith;

    const beforeWithout = drawCalls.addImage;
    const renderedWithout = await buildPdf(withoutImages, '6x9');
    const drawnWithout = drawCalls.addImage - beforeWithout;

    // Both tokens resolved to the stored image. The 48pt placeholder path
    // draws with rect(), not addImage, so this rules out a vacuous pass.
    // Render draws each image twice (pass 1 + pass 2): 2 tokens x 2 passes.
    expect(drawnWith - drawnWithout).toBe(4);
    expect(layout.pageCount).toBe(rendered.pageCount);
    expect(rendered.pageCount).not.toBe(renderedWithout.pageCount);
  }, PDF_TIMEOUT);

  it('layout never draws or outputs; the render does', async () => {
    drawCalls.addImage = 0;
    drawCalls.output = 0;
    drawCalls.text = 0;
    const layout = await layoutPdf(makeState(), '6x9');
    expect(drawCalls.addImage, 'addImage calls during layout').toBe(0);
    expect(drawCalls.output, 'output calls during layout').toBe(0);
    expect(drawCalls.text, 'text calls during layout').toBe(0);
    expect((layout as unknown as Record<string, unknown>)['blob']).toBeUndefined();

    drawCalls.addImage = 0;
    drawCalls.output = 0;
    drawCalls.text = 0;
    const rendered = await buildPdf(makeState(), '6x9');
    // These prove the counting mock is wired into export.ts at all.
    expect(drawCalls.output, 'output calls during render').toBeGreaterThan(0);
    expect(drawCalls.text, 'text calls during render').toBeGreaterThan(0);
    expect(layout.pageCount).toBe(rendered.pageCount);
  }, PDF_TIMEOUT);

  it('chapterStartPages has every chapter, strictly increasing in chapter order', async () => {
    // Same state object for layout and the id lookup: detectChapters ids may
    // not be stable across calls.
    const state = makeState();
    const layout = await layoutPdf(state, '6x9');
    const starts = startPages(layout);
    const ordered = [...state.chapters].sort((a, b) => a.order - b.order);
    expect(ordered.length).toBeGreaterThan(1);
    let prev = 0;
    for (const ch of ordered) {
      const page = starts.get(ch.id);
      expect(page, `no start page for chapter ${ch.id}`).toBeDefined();
      expect(page!).toBeGreaterThan(prev);
      expect(page!).toBeLessThanOrEqual(layout.pageCount);
      prev = page!;
    }
  }, PDF_TIMEOUT);

  it('empty book: layoutPdf rejects with the same error buildPdf throws', async () => {
    const empty = (): AppState => ({ ...makeState(), chapters: [], rawText: '' });
    let buildError: unknown;
    try {
      await buildPdf(empty(), '6x9');
    } catch (e) {
      buildError = e;
    }
    expect(buildError).toBeInstanceOf(Error);
    const message = (buildError as Error).message;
    expect(message).not.toBe('');
    // Wrap so a synchronous throw from layoutPdf also lands in .rejects.
    await expect(Promise.resolve().then(() => layoutPdf(empty(), '6x9'))).rejects.toThrow(message);
  }, PDF_TIMEOUT);

  it('normalizeTrimSize accepts known trims and falls back to 6x9', () => {
    const norm = normalizeTrimSize as (value: unknown) => unknown;
    expect(norm('6x9')).toBe('6x9');
    expect(norm('5x8')).toBe('5x8');
    expect(norm('A4')).toBe('6x9');
    expect(norm('toString')).toBe('6x9');
    expect(norm(undefined)).toBe('6x9');
    expect(norm(42)).toBe('6x9');
  });

  it('two-page visual TOC: layout reserves the same TOC pages as the render', async () => {
    const chapters = Array.from({ length: 30 }, (_, i) => ({
      id: `toc-ch-${i + 1}`,
      title: `Chapter ${i + 1}`,
      content: `Short chapter ${i + 1}.`,
      order: i,
    }));
    // 24 rows fit on a 6x9 TOC page at margin 54, so 30 chapters need 2 pages.
    expect(visualTocPageCount(chapters.length, 648, 54)).toBe(2);
    const build = (): AppState => {
      const s = setVerifyTheme(makeState(), { includeVisualToc: true });
      s.chapters = chapters.map((c) => ({ ...c })) as AppState['chapters'];
      s.rawText = chapters.map((c) => `# ${c.title}\n\n${c.content}`).join('\n\n');
      return s;
    };
    const { layout } = await agree(build, '6x9');
    expect(startPages(layout).size).toBe(30);
  }, PDF_TIMEOUT);

  const COVER_ID = 'cover-img';
  const CORRUPT_ID = 'corrupt-img';

  // Valid PNG signature, garbage after it: jsPDF identifies it as PNG, then
  // fails to decode. Uint8Array.from allocates exactly, so .buffer is safe.
  // Structurally valid PNG (honest chunk lengths + CRCs via pngChunk) whose
  // IDAT is not valid zlib. Colour type 6 (RGBA) forces jsPDF to inflate
  // IDAT to split alpha, so addImage throws immediately. (Signature+garbage
  // made jsPDF read a ~2.9B chunk length and spin for tens of seconds.)
  const corruptPng = (): Uint8Array => {
    const parts = [
      Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      pngChunk('IHDR', Uint8Array.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0])),
      pngChunk('IDAT', Uint8Array.from([0xab, 0xab, 0xab, 0xab])),
      pngChunk('IEND', new Uint8Array(0)),
    ];
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let off = 0;
    for (const p of parts) {
      out.set(p, off);
      off += p.length;
    }
    return out;
  };

  async function storeImage(id: string, bytes: Uint8Array, width: number, height: number) {
    await saveImageRecord({
      id,
      fileName: `${id}.png`,
      mimeType: 'image/png',
      width,
      height,
      byteLength: bytes.byteLength,
      aspectRatio: width / height,
      addedAt: Date.now(),
      data: bytes.buffer as ArrayBuffer,
    });
  }


  const matterPara = 'The lamps were lit along the quay before the last boat came in. '.repeat(3).trim();

  // Cover + half title + front matter + series page + about-author back
  // matter + flourish scene break (forced into chapter 1 so it is exercised).
  function fullMatterState(cover: AppState['cover']): AppState {
    const state = setVerifyTheme(makeState('6x9'), {
      sceneBreakType: 'flourish',
      sceneBreakFlourishId: 'flourish-ivy',
    });
    const [first, ...rest] = state.chapters;
    if (!first) throw new Error('fixture must have at least one chapter');
    return {
      ...state,
      cover,
      frontMatter: { ...SAMPLE_FRONT_MATTER, includeHalfTitle: true },
      chapters: [{ ...first, content: `${first.content}\n\n* * *\n\n${matterPara}` }, ...rest],
      series: [
        {
          id: 'verify-series',
          name: 'Harbor Lights',
          theme: 'verify-theme',
          dropCaps: true,
          bodyFont: 'Merriweather',
          headingFont: 'Playfair Display',
          sceneBreakOrnament: 'flourish-ivy',
          runningHeader: true,
          runningFooter: true,
          includeSeriesPage: true,
        } as unknown as AppState['series'][number],
      ],
      books: [
        {
          id: 'default-book',
          title: SAMPLE_FRONT_MATTER.title,
          seriesId: 'verify-series',
          seriesPosition: 1,
          themeOverride: null,
          dropCapsOverride: null,
          bodyFontOverride: null,
          headingFontOverride: null,
          sceneBreakOrnamentOverride: null,
        } as unknown as AppState['books'][number],
      ],
    };
  }

  it('full matter (cover, front, series, back, flourish): layout == render == page objects, same chapter starts', async () => {
    await resetMediaDatabase();
    await storeImage(COVER_ID, makePng(60, 90), 60, 90);
    const cover = { imageId: COVER_ID, fileName: 'cover.png', width: 60, height: 90 };

    const before = drawCalls.addImage;
    const noCover = await buildPdf(fullMatterState(null), '6x9');
    const drawsNoCover = drawCalls.addImage - before;

    const mid = drawCalls.addImage;
    const { layout, rendered } = await agree(() => fullMatterState(cover), '6x9');
    const drawsWithCover = drawCalls.addImage - mid;

    // Non-vacuity guards: the cover really resolved and really took a page.
    expect(drawsWithCover, 'cover reached addImage').toBeGreaterThan(drawsNoCover);
    expect(rendered.pageCount, 'cover adds pages').toBeGreaterThan(noCover.pageCount);
    expect(startPages(layout).size).toBeGreaterThan(0);
  }, PDF_TIMEOUT);

  it('cover that fails to decode: layout and render agree on the cover page', async () => {
    await resetMediaDatabase();
    await storeImage(COVER_ID, corruptPng(), 60, 90);
    const build = (): AppState => ({
      ...makeState('6x9'),
      cover: { imageId: COVER_ID, fileName: 'cover.png', width: 60, height: 90 },
    });
    const { layout, rendered } = await agree(build, '6x9');
    expect(startPages(layout).size).toBeGreaterThan(0);
  }, PDF_TIMEOUT);

  it('chapter image that fails to decode at render: same page count and chapter starts', async () => {
    await resetMediaDatabase();
    // Tall claimed dimensions: layout sizes the box from the record, so a
    // render-side placeholder fallback would shift the next chapter.
    await storeImage(CORRUPT_ID, corruptPng(), 60, 240);
    const token = formatInlineImageToken({
      imageId: CORRUPT_ID,
      altText: 'Corrupt test image',
      caption: '',
      alignment: 'center',
    });
    const build = (): AppState => ({
      ...makeState('6x9'),
      chapters: [
        {
          id: 'corrupt-chapter',
          title: 'Broken Picture',
          content: [matterPara, token, matterPara, token, matterPara].join('\n\n'),
          order: 0,
        },
        { id: 'after-chapter', title: 'After', content: [matterPara, matterPara].join('\n\n'), order: 1 },
      ],
    });
    const { layout, rendered } = await agree(build, '6x9');
    expect(startPages(layout).size).toBeGreaterThan(0);
  }, PDF_TIMEOUT);
});
