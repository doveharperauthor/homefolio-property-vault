// Fix round 2 (item 2): matter-page PDF routing — the chapter-text routine
// (renderStyledParagraphs) runs ONLY on custom matter pages that actually
// contain an image; every other custom page keeps the old line-by-line
// layout (drawLinkedText). jspdf is a THIRD-PARTY boundary, so it is the
// only thing mocked here — every app code path runs for real.
// fake-indexeddb FIRST, per repo precedent (see customFontStorage.test.ts).
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { detectChapters } from '../dovepress/chapterDetector';
import { SAMPLE_MANUSCRIPT, SAMPLE_FRONT_MATTER } from '../dovepress/sample';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { buildPdf } from '../dovepress/export';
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

describe('Matter-page PDF routing (fix round 2, item 2)', () => {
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

  it('PDF: a custom matter page without an image keeps its line-by-line layout', async () => {
    const state = makeState();
    state.chapters = [
      { id: 'c1', title: 'One', content: 'Plain body text.', order: 0, includeInToc: true },
    ];
    state.frontMatter = {
      ...SAMPLE_FRONT_MATTER,
      customFields: [
        {
          id: 'cf-lines',
          label: 'Lines',
          value: 'Line one\nLine two\nLine three',
          placement: 'front',
        },
      ],
    };
    const result = await buildPdf(state, '6x9');
    expect(result.warnings).toHaveLength(0);
    const doc = renderDoc();
    const texts = doc.drawn.map((t) => t.text);
    // Each source line drawn as its own line — not reflowed into one
    // flowing paragraph (the old chapter-routine behaviour joined them
    // into a single "Line one Line two Line three" call).
    expect(texts).toContain('Line one');
    expect(texts).toContain('Line two');
    expect(texts).toContain('Line three');
    expect(texts).not.toContain('Line one Line two Line three');
    // The three lines sit on three distinct, increasing baselines.
    const lineYs = ['Line one', 'Line two', 'Line three'].map(
      (line) => doc.drawn.find((t) => t.text === line)?.y,
    );
    expect(lineYs[0]).toBeDefined();
    expect(lineYs[1]).toBeGreaterThan(lineYs[0]!);
    expect(lineYs[2]).toBeGreaterThan(lineYs[1]!);
    // No image on the page, so nothing was drawn as an image.
    expect(doc.calls.addImage).toHaveLength(0);
  });

  it('PDF: a custom matter page with an image still prints the image (and its text)', async () => {
    await saveImageRecord(
      makeRecord({ id: 'img_matter_mix', mimeType: 'image/png', fileName: 'matter.png', width: 400, height: 200 }),
    );
    const state = makeState();
    state.chapters = [
      { id: 'c1', title: 'One', content: 'Plain body text.', order: 0, includeInToc: true },
    ];
    state.frontMatter = {
      ...SAMPLE_FRONT_MATTER,
      customFields: [
        {
          id: 'cf-mixed',
          label: 'Mixed',
          value: 'A short intro line\n\n![Matter pic](image:img_matter_mix){align=center}\n\nA closing line',
          placement: 'front',
        },
      ],
    };
    const result = await buildPdf(state, '6x9');
    expect(result.warnings).toHaveLength(0);
    const doc = renderDoc();
    const drawn = doc.calls.addImage;
    expect(drawn).toHaveLength(1);
    expect(drawn[0]!.format).toBe('PNG');
    expect(String(drawn[0]!.data)).toContain('data:image/png;base64');
    // The surrounding text still prints, and the token never leaks as raw code.
    const texts = doc.drawn.map((t) => t.text);
    expect(texts).toContain('A short intro line');
    expect(texts).toContain('A closing line');
    expect(doc.drawn.some((t) => t.text.includes('image:img_matter_mix'))).toBe(false);
  });

  it('PDF: scene-break image is drawn only when type is image', async () => {
    await resetMediaDatabase();
    await saveImageRecord(makeRecord({ id: 'img_scene_pdf', mimeType: 'image/png', fileName: 'scene.png' }));
    const sceneContent = 'First para.\n\n***\n\nSecond para.';
    const withImage = makeState();
    withImage.chapters = [{ id: 'c1', title: 'One', content: sceneContent, order: 0, includeInToc: true }];
    withImage.themes = [{ ...DEFAULT_THEMES.find((t) => t.id === 'modern-minimal')!, sceneBreakType: 'image', sceneBreakImageId: 'img_scene_pdf' }];
    withImage.activeThemeId = withImage.themes[0]!.id;
    const resultImage = await buildPdf(withImage, '6x9');
    expect(resultImage.warnings).toHaveLength(0);
    const docImage = renderDoc();
    expect(docImage.calls.addImage).toHaveLength(1);
    expect(docImage.calls.addImage[0]!.format).toBe('PNG');
    expect(String(docImage.calls.addImage[0]!.data)).toContain('data:image/png;base64');

    resetRecordingDocs();
    const withText = makeState();
    withText.chapters = [{ id: 'c1', title: 'One', content: sceneContent, order: 0, includeInToc: true }];
    withText.themes = [{ ...DEFAULT_THEMES.find((t) => t.id === 'modern-minimal')!, sceneBreakType: 'text' }];
    withText.activeThemeId = withText.themes[0]!.id;
    const resultText = await buildPdf(withText, '6x9');
    expect(resultText.warnings).toHaveLength(0);
    const docText = renderDoc();
    expect(docText.calls.addImage).toHaveLength(0);
    expect(docText.drawn.map((t) => t.text)).toContain('* * *');
  });

  it('PDF: a custom matter page without an image prints the writer’s typed scene-break mark', async () => {
    const state = makeState();
    state.chapters = [
      { id: 'c1', title: 'One', content: 'Plain body text.', order: 0, includeInToc: true },
    ];
    state.themes = state.themes.map((t) =>
      t.id === 'verify-theme' ? { ...t, sceneBreakOrnament: '' } : t,
    );
    state.frontMatter = {
      ...SAMPLE_FRONT_MATTER,
      customFields: [
        {
          id: 'cf-break-lines',
          label: 'Break lines',
          value: 'Opening line\n\n---\n\nClosing line',
          placement: 'front',
        },
      ],
    };
    const result = await buildPdf(state, '6x9');
    expect(result.warnings).toHaveLength(0);
    const doc = renderDoc();
    const texts = doc.drawn.map((t) => t.text);
    expect(texts).toContain('---');
    expect(texts).not.toContain('***');
  });

  it('PDF: a custom matter page with an image prints the writer’s typed scene-break mark', async () => {
    await saveImageRecord(
      makeRecord({ id: 'img_matter_break', mimeType: 'image/png', fileName: 'matter.png', width: 400, height: 200 }),
    );
    const state = makeState();
    state.chapters = [
      { id: 'c1', title: 'One', content: 'Plain body text.', order: 0, includeInToc: true },
    ];
    state.themes = state.themes.map((t) =>
      t.id === 'verify-theme' ? { ...t, sceneBreakOrnament: '' } : t,
    );
    state.frontMatter = {
      ...SAMPLE_FRONT_MATTER,
      customFields: [
        {
          id: 'cf-break-mixed',
          label: 'Break mixed',
          value: 'A short intro line\n\n---\n\n![Matter pic](image:img_matter_break){align=center}\n\nA closing line',
          placement: 'front',
        },
      ],
    };
    const result = await buildPdf(state, '6x9');
    expect(result.warnings).toHaveLength(0);
    const doc = renderDoc();
    expect(doc.calls.addImage).toHaveLength(1);
    const texts = doc.drawn.map((t) => t.text);
    expect(texts).toContain('---');
    expect(texts).not.toContain('***');
  });
});
