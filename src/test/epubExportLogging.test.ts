import 'fake-indexeddb/auto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import JSZip from 'jszip';
import { buildEpub } from '../dovepress/export';
import { saveImageRecord } from '../dovepress/imageStorage';
import { logger } from '../dovepress/logger';
import { DEFAULT_THEMES } from '../dovepress/themes';
import type { AppState } from '../dovepress/types';

// jsdom's Blob may not implement arrayBuffer(); shim it via FileReader.
if (!Blob.prototype.arrayBuffer) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (Blob.prototype as any).arrayBuffer = function arrayBuffer(this: Blob) {
    return new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(this);
    });
  };
}

async function resetMediaDatabase(): Promise<void> {
  const dbs = typeof indexedDB.databases === 'function' ? await indexedDB.databases() : [];
  await Promise.all(
    dbs.map(
      (db) =>
        new Promise<void>((resolve) => {
          if (!db.name) return resolve();
          const req = indexedDB.deleteDatabase(db.name);
          req.onsuccess = () => resolve();
          req.onerror = () => resolve();
          req.onblocked = () => resolve();
        }),
    ),
  );
}

function makeEpubState(
  chapters: Array<{ id: string; title: string; content: string; order: number }>,
  themePatch: Record<string, unknown> = {},
): AppState {
  const theme = { ...DEFAULT_THEMES[0]!, ...themePatch };
  return {
    chapters: chapters.map((c) => ({ ...c, includeInToc: true })),
    parts: [],
    cover: null,
    frontMatter: {
      title: 'T',
      author: 'A',
      subtitle: '',
      series: '',
      volume: '',
      copyrightYear: '',
      dedication: '',
      epigraph: '',
      language: 'en',
      customFields: [],
    },
    themes: [theme],
    activeThemeId: theme.id,
    series: [],
    books: [],
    activeBookId: 'default-book',
    viewMode: 'scroll',
    deviceMode: 'print',
    activePanel: 'export',
    rawText: '',
    isSaving: false,
    lastSaved: 0,
    storageError: null,
    darkMode: false,
  } as unknown as AppState;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('EPUB export logging (r18 item 7)', () => {
  const FONTS_DIR = join(process.cwd(), 'public', 'fonts');

  beforeAll(() => {
    // export.ts fetches /fonts/*.ttf at runtime; serve them from disk
    // (same stub as binaryMediaPipeline.test.tsx's EPUB describe).
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const file = String(url).replace('/fonts/', '');
        const buf = readFileSync(join(FONTS_DIR, file));
        return new Response(buf as unknown as BodyInit, { status: 200 });
      }),
    );
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });
  it('epub export reports missing image count', async () => {
    await resetMediaDatabase();
    const warnSpy = vi.spyOn(logger, 'warn');
    const infoSpy = vi.spyOn(logger, 'info');
    const state = makeEpubState([
      {
        id: 'c1',
        title: 'One',
        content: 'Body text.\n\n![Missing pic](image:img_missing_epub){align=center}',
        order: 0,
      },
    ]);
    const blob = await buildEpub(state);
    expect(blob.size).toBeGreaterThan(0);
    expect(warnSpy).toHaveBeenCalledWith('EPUB', 'Image missing; exported alt-text placeholder', {
      imageId: 'img_missing_epub',
      chapterIndex: 0,
    });
    const completed = infoSpy.mock.calls.find((call) => call[1] === 'EPUB export completed');
    expect(completed).toBeTruthy();
    const meta = completed![2] as Record<string, unknown>;
    expect(meta['imagesMissing']).toBe(1);
    expect(meta['imagesEmbedded']).toBe(0);
  });

  it('epub export completed logs byte size and duration on success', async () => {
    await resetMediaDatabase();
    vi.spyOn(logger, 'warn');
    const infoSpy = vi.spyOn(logger, 'info');
    const state = makeEpubState([
      { id: 'c1', title: 'One', content: 'Plain body text with no images.', order: 0 },
    ]);
    const blob = await buildEpub(state);
    expect(blob.size).toBeGreaterThan(0);
    const completed = infoSpy.mock.calls.find((call) => call[1] === 'EPUB export completed');
    expect(completed).toBeTruthy();
    const meta = completed![2] as Record<string, unknown>;
    expect(meta['bytes'] as number).toBeGreaterThan(0);
    expect(meta['durationMs'] as number).toBeGreaterThanOrEqual(0);
  });

  it('image scene break emits fig-scene img and includes the image in the manifest', async () => {
    await resetMediaDatabase();
    const bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    await saveImageRecord({
      id: 'img_scene_epub',
      fileName: 'scene.png',
      mimeType: 'image/png',
      width: 800,
      height: 600,
      byteLength: bytes.byteLength,
      aspectRatio: 800 / 600,
      addedAt: Date.now(),
      data: bytes.buffer,
    });
    const state = makeEpubState(
      [{ id: 'c1', title: 'One', content: 'First para.\n\n***\n\nSecond para.', order: 0 }],
      { sceneBreakType: 'image', sceneBreakImageId: 'img_scene_epub' },
    );
    const blob = await buildEpub(state);
    expect(blob.size).toBeGreaterThan(0);
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const names = Object.keys(zip.files);
    const xhtmlNames = names.filter((n) => n.endsWith('.xhtml') || n.endsWith('.html'));
    expect(xhtmlNames.length).toBeGreaterThan(0);
    let foundFig = false;
    for (const name of xhtmlNames) {
      const text = await zip.file(name)!.async('string');
      if (text.includes('fig-scene')) foundFig = true;
    }
    expect(foundFig).toBe(true);
    expect(names.some((n) => n.endsWith('images/img_scene_epub.png'))).toBe(true);
    const opfName = names.find((n) => n.endsWith('.opf'));
    expect(opfName).toBeTruthy();
    const opf = await zip.file(opfName!)!.async('string');
    expect(opf).toContain('images/img_scene_epub.png');
  });
});