// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import JSZip from 'jszip';
import { detectChapters } from '../dovepress/chapterDetector';
import { SAMPLE_MANUSCRIPT, SAMPLE_FRONT_MATTER } from '../dovepress/sample';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { FONT_FILES } from '../dovepress/fontCatalog';
import { buildEpub, buildPdf } from '../dovepress/export';
import { runPreflightInspection } from '../dovepress/preflight';
import {
  saveCustomFont,
  loadCustomFontData,
  clearAllCustomFonts,
} from '../dovepress/customFontStorage';
import { registerCustomFontInBrowser } from '../dovepress/customFontCatalog';
import {
  serializeProjectBackupWithFonts,
  parseProjectBackupFile,
  restoreCustomFontsFromBackup,
} from '../dovepress/backup';
import type { FontFormat, FontStyleVariant } from '../dovepress/parsers/fontParser';
import type { AppState } from '../dovepress/types';

const FONTS_DIR = join(process.cwd(), 'public', 'fonts');
const REAL_TTF = 'CrimsonText-Regular.ttf';
const CRIMSON_FILE = 'CrimsonText-Stored-Regular.ttf';
const ZEBRA_FILE = 'ZebraSerif-Stored-Bold.woff';
const HEADING_FONT = 'Playfair Display';

// Real font bytes from disk — the exporters must embed exactly these.
function fontFileBuffer(name: string): ArrayBuffer {
  const bytes = readFileSync(join(FONTS_DIR, name));
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

const crimsonBuffer = fontFileBuffer(REAL_TTF);
const zebraBuffer = fontFileBuffer(REAL_TTF);

// Export helpers hand back either a JSZip, a Blob or raw bytes; normalise so the
// assertions can inspect archive entries the same way in every case.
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

// jsdom's Blob has no arrayBuffer(); read real export bytes with a FileReader.
async function blobToArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

function entryBySuffix(zip: JSZip, suffix: string) {
  const name = Object.keys(zip.files).find((n) => n.endsWith(suffix));
  return name === undefined ? undefined : zip.files[name];
}

function makeState(bodyFont: string): AppState {
  const romance = DEFAULT_THEMES.find((t) => t.id === 'romance-regency')!;
  return {
    frontMatter: SAMPLE_FRONT_MATTER,
    chapters: detectChapters(SAMPLE_MANUSCRIPT),
    cover: null,
    themes: [
      ...DEFAULT_THEMES,
      { ...romance, id: 'verify-theme', name: 'Verify', bodyFont, headingFont: HEADING_FONT },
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
  };
}

const ttfState = makeState('Crimson Text');
const woffState = makeState('Zebra Serif');

// jsdom ships no FontFace / document.fonts — stub that browser boundary only.
class StubFontFace {
  family: string;
  style: string;
  weight: string;
  status = 'loaded';
  constructor(family: string, _source: unknown, descriptors?: { style?: string; weight?: string | number }) {
    this.family = family;
    this.style = descriptors?.style ?? 'normal';
    this.weight = String(descriptors?.weight ?? '400');
  }
  load(): Promise<StubFontFace> {
    return Promise.resolve(this);
  }
}

interface SeedFont {
  family: string;
  style: FontStyleVariant;
  format: FontFormat;
  fileName: string;
  data: ArrayBuffer;
}

async function seedFont(seed: SeedFont): Promise<void> {
  const record = {
    ...seed,
    id: seed.family + '__' + seed.style,
    byteLength: seed.data.byteLength,
  };
  const saved = await saveCustomFont(record);
  await registerCustomFontInBrowser(saved);
}

beforeAll(async () => {
  vi.stubGlobal('FontFace', StubFontFace);
  const faces = new Set<unknown>();
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: {
      add: (face: unknown) => {
        faces.add(face);
        return face;
      },
      delete: (face: unknown) => faces.delete(face),
      has: (face: unknown) => faces.has(face),
      check: () => true,
      ready: Promise.resolve(),
      forEach: (cb: (face: unknown) => void) => faces.forEach(cb),
      [Symbol.iterator]: () => faces[Symbol.iterator](),
    },
  });

  // export.ts fetches the built-in /fonts/*.ttf at runtime; serve them from disk.
  vi.stubGlobal('fetch', async (input: unknown) => {
    const url = String(input);
    const name = url.slice(url.lastIndexOf('/') + 1);
    const buffer = fontFileBuffer(name);
    return { ok: true, status: 200, arrayBuffer: async () => buffer };
  });

  await seedFont({
    family: 'Crimson Text',
    style: 'normal',
    format: 'ttf',
    fileName: CRIMSON_FILE,
    data: crimsonBuffer,
  });
  await seedFont({
    family: 'Zebra Serif',
    style: 'bold',
    format: 'woff',
    fileName: ZEBRA_FILE,
    data: zebraBuffer,
  });
}, 60000);

afterAll(() => {
  vi.unstubAllGlobals();
});

describe('custom font export integration', () => {
  it('bundles the stored custom TTF in the EPUB next to the built-in heading font', async () => {
    const zip = await openZip(await buildEpub(ttfState));

    const fontEntry = entryBySuffix(zip, 'fonts/' + CRIMSON_FILE);
    expect(fontEntry).toBeDefined();
    const stored = await fontEntry!.async('uint8array');
    expect(Buffer.from(stored).equals(Buffer.from(crimsonBuffer))).toBe(true);

    const css = await entryBySuffix(zip, 'style.css')!.async('string');
    const face = css.split('@font-face').find((block) => block.includes('"Crimson Text"'));
    expect(face).toBeDefined();
    expect(face).toContain(`url("fonts/${CRIMSON_FILE}")`);
    expect(face).toContain('font-weight: 400');
    expect(face).toContain('font-style: normal');

    const opf = await entryBySuffix(zip, 'content.opf')!.async('string');
    expect(opf).toContain(`href="fonts/${CRIMSON_FILE}"`);
    expect(opf).toContain('media-type="font/ttf"');

    const headingFiles = FONT_FILES[HEADING_FONT];
    expect(headingFiles).toBeDefined();
    for (const file of Object.values(headingFiles!)) {
      if (!file) continue;
      expect(entryBySuffix(zip, 'fonts/' + file)).toBeDefined();
    }
  }, 60000);

  it('embeds the stored custom TTF in the print PDF', async () => {
    const result = await buildPdf(ttfState, '6x9');
    expect(result.fontsEmbedded).toContain('Crimson Text');
    const bytes = new Uint8Array(await blobToArrayBuffer(result.blob));
    expect(Buffer.from(bytes).toString('latin1')).toContain('/FontFile2');
  }, 120000);

  it('refuses to build a print PDF with a WOFF custom font', async () => {
    const err: unknown = await buildPdf(woffState, '6x9').then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(Error);
    expect(err).toMatchObject({ code: 'EXPORT_FONT_UNAVAILABLE' });
    const message = (err as Error).message;
    expect(message).toContain('Zebra Serif');
    expect(message).toContain('TTF or OTF');
  }, 60000);

  it('warns in preflight about WOFF fonts and stays quiet for TTF fonts', () => {
    const woffReport = runPreflightInspection(woffState, 20);
    const issue = woffReport.issues.find((i) => i.id.startsWith('custom-font-woff-pdf'));
    expect(issue).toBeDefined();
    expect(issue!.severity).toBe('warning');
    expect(issue!.description).toBe(
      'Print PDF requires TTF or OTF font. Please import the .ttf version of Zebra Serif for print readiness.',
    );

    const ttfReport = runPreflightInspection(ttfState, 20);
    expect(ttfReport.issues.some((i) => i.id.startsWith('custom-font-woff-pdf'))).toBe(false);
  });

  it('round-trips custom font bytes through a .dovepress backup', async () => {
    const json = await serializeProjectBackupWithFonts(ttfState);
    const envelope = parseProjectBackupFile(json);
    const entry = envelope.customFonts?.find((f) => f.family === 'Crimson Text');
    expect(entry).toBeDefined();
    expect(entry!.base64.length).toBeGreaterThan(0);

    await clearAllCustomFonts();
    expect(await loadCustomFontData('Crimson Text__normal')).toBeNull();

    await restoreCustomFontsFromBackup(envelope.customFonts!);
    const restored = await loadCustomFontData('Crimson Text__normal');
    expect(restored).not.toBeNull();
    expect(Buffer.from(new Uint8Array(restored!)).equals(Buffer.from(crimsonBuffer))).toBe(true);
  }, 60000);
});