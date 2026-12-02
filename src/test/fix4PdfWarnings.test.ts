// Fix 4 (Push 2 fix round): missing-image warnings at export (item 9) and
// matter-page images in the PDF (item 10). jspdf is a THIRD-PARTY boundary,
// so it is the only thing mocked here — every app code path runs for real.
// fake-indexeddb FIRST, per repo precedent (see customFontStorage.test.ts).
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { detectChapters } from '../dovepress/chapterDetector';
import { SAMPLE_MANUSCRIPT, SAMPLE_FRONT_MATTER } from '../dovepress/sample';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { buildEpub, buildPdf } from '../dovepress/export';
import { saveImageRecord } from '../dovepress/imageStorage';
import type { AppState, StoredImageRecord } from '../dovepress/types';
import { renderDoc, resetRecordingDocs } from './helpers/recordingPdf';

vi.mock('jspdf', async () => {
  const { RecordingJsPDF } = await import('./helpers/recordingPdf');
  return { jsPDF: RecordingJsPDF };
});

const FONTS_DIR = join(process.cwd(), 'public', 'fonts');

/** Deletes the real fake-indexeddb database between tests so records don't leak. */
async function resetMediaDatabase(): Promise<void> {
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase('dovepress_media');
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

function makeRecord(overrides: Partial<StoredImageRecord> = {}): StoredImageRecord {
  const bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  return {
    id: 'img-1',
    fileName: 'photo.jpg',
    mimeType: 'image/jpeg',
    width: 800,
    height: 600,
    byteLength: bytes.byteLength,
    aspectRatio: 800 / 600,
    addedAt: Date.now(),
    data: bytes.buffer,
    ...overrides,
  };
}

function makeState(): AppState {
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
  };
}

describe('Export warnings + matter images (fix 4, items 9 + 10)', () => {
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
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  beforeEach(async () => {
    await resetMediaDatabase();
    resetRecordingDocs();
  });

  it('PDF: a missing chapter image produces one warning naming the id, and the export still completes (item 9)', async () => {
    const state = makeState();
    state.chapters = [
      {
        id: 'c1',
        title: 'One',
        content: 'Body text\n\n![Map of the valley](image:img_pdf_gone){align=center}\n\nMore body',
        order: 0,
        includeInToc: true,
      },
    ];
    const result = await buildPdf(state, '6x9');
    expect(result.pageCount).toBeGreaterThan(0);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('img_pdf_gone');
    expect(result.warnings[0]).toContain('could not be found');
  });

  it('PDF: a WebP chapter image renders with no warning (item 9, webp support)', async () => {
    await saveImageRecord(
      makeRecord({ id: 'img_pdf_webp', mimeType: 'image/webp', fileName: 'pic.webp' }),
    );
    const state = makeState();
    state.chapters = [
      {
        id: 'c1',
        title: 'One',
        content: 'Body text\n\n![Webby](image:img_pdf_webp){align=center}',
        order: 0,
        includeInToc: true,
      },
    ];
    const result = await buildPdf(state, '6x9');
    expect(result.warnings).toHaveLength(0);
    const webpCalls = renderDoc().calls.addImage.filter((c) => c.format === 'WEBP');
    expect(webpCalls).toHaveLength(1);
  });

  it('PDF: a custom matter-page image is drawn as a real image, not a placeholder (item 10)', async () => {
    await saveImageRecord(
      makeRecord({ id: 'img_matter_pic', mimeType: 'image/png', fileName: 'matter.png', width: 400, height: 200 }),
    );
    const state = makeState();
    state.chapters = [
      { id: 'c1', title: 'One', content: 'Plain body text.', order: 0, includeInToc: true },
    ];
    state.frontMatter = {
      ...SAMPLE_FRONT_MATTER,
      customFields: [
        {
          id: 'cf-matter',
          label: 'A Note',
          value: '![Matter pic](image:img_matter_pic){align=center}',
          placement: 'front',
        },
      ],
    };
    const result = await buildPdf(state, '6x9');
    expect(result.warnings).toHaveLength(0);
    // The render pass drew the matter image as a real image (PNG data).
    const drawn = renderDoc().calls.addImage;
    expect(drawn).toHaveLength(1);
    expect(drawn[0]!.format).toBe('PNG');
    expect(String(drawn[0]!.data)).toContain('data:image/png;base64');
    // And the token never leaked into the drawn text as raw code.
    expect(renderDoc().drawn.some((t) => t.text.includes('image:img_matter_pic'))).toBe(false);
  });

  it('EPUB: a missing chapter image pushes one warning into the provided array and still exports (item 9)', async () => {
    const state = makeState();
    state.chapters = [
      {
        id: 'c1',
        title: 'One',
        content: 'Body text\n\n![Map of the valley](image:img_epub_gone){align=center}',
        order: 0,
        includeInToc: true,
      },
    ];
    const warnings: string[] = [];
    const blob = await buildEpub(state, warnings);
    expect(blob.size).toBeGreaterThan(0);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('img_epub_gone');
    expect(warnings[0]).toContain('could not be found');
  });

  it('PDF: a WebP cover is drawn on the cover page with no warning (fix 5, investigation e)', async () => {
    await saveImageRecord(
      makeRecord({ id: 'img_cover_webp', mimeType: 'image/webp', fileName: 'cover.webp', width: 1600, height: 2560 }),
    );
    const state = makeState();
    state.cover = { imageId: 'img_cover_webp', fileName: 'cover.webp', width: 1600, height: 2560 };
    const result = await buildPdf(state, '6x9');
    expect(result.warnings).toHaveLength(0);
    const webpCalls = renderDoc().calls.addImage.filter((c) => c.format === 'WEBP');
    expect(webpCalls.length).toBeGreaterThan(0);
  });

  it('PDF: an ornament theme with no scene breaks in any chapter produces no warning for the unused ornament (fix 5)', async () => {
    const state = makeState();
    state.chapters = [
      { id: 'c1', title: 'One', content: 'Plain body text, no scene breaks.', order: 0, includeInToc: true },
    ];
    const theme = state.themes.find((t) => t.id === 'verify-theme')!;
    theme.sceneBreakType = 'image';
    theme.sceneBreakImageId = 'img_orn_unused';
    const result = await buildPdf(state, '6x9');
    expect(result.warnings).toHaveLength(0);
    expect(result.warnings.join(' ')).not.toContain('img_orn_unused');
  });

  it('PDF: an active text-break theme with a stale sceneBreakImageId produces no warning when a scene break exists (fix 6)', async () => {
    const state = makeState();
    state.chapters = [
      { id: 'c1', title: 'One', content: 'Body text\n\n***\n\nMore body', order: 0, includeInToc: true },
    ];
    const theme = state.themes.find((t) => t.id === 'verify-theme')!;
    theme.sceneBreakType = 'text';
    theme.sceneBreakImageId = 'img_orn_stale';
    const result = await buildPdf(state, '6x9');
    expect(result.warnings).toHaveLength(0);
    expect(result.warnings.join(' ')).not.toContain('img_orn_stale');
  });
});
