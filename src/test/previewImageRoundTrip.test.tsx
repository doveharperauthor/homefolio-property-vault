// Round 18 item 1 tests 8a/8b — Preview renders an appended chapter image
// token, and the token round-trips insert → save → reload → render.
// Lives in its own file (like phase3FullscreenProofing.test.tsx) because
// binaryMediaPipeline.test.tsx calls vi.resetModules(), which breaks the
// lazy panel imports' shared store module and makes App mount fail.
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import App from '../dovepress/App';
import { DEFAULT_THEMES } from '../dovepress/themes';
import type { AppState } from '../dovepress/types';
import { saveImageRecord } from '../dovepress/imageStorage';
import { listAllImageMetadata, getImageRecord } from '../dovepress/imageStorage';
import type { StoredImageRecord } from '../dovepress/types';
import {
  appendImageTokenToChapter,
  formatInlineImageToken,
} from '../dovepress/markdownInline';
import { serializeChaptersToMarkdown } from '../dovepress/chapterFormat';

const STORAGE_KEY = 'dovepress-state';

// The round-trip test mounts the full App (26 preset cards); slow in jsdom
// under parallel load — the slowest test in the suite, ~30s in a full run.
// Assertions unchanged; this only raises the harness wall-clock limit for
// this file, same as layoutHierarchy.
vi.setConfig({ testTimeout: 60_000 });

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

// Full state shape copied from phase3FullscreenProofing.test.tsx: the load
// path discards a seeded state that lacks frontMatter/books, so the minimal
// shape must not be used here.
function makeState(
  chapterContent: string,
  overrides: Partial<AppState> = {},
): AppState {
  return {
    frontMatter: {
      title: 'The Harbor Bells',
      author: 'Mira Vale',
      penName: 'M. Vale',
      dedication: 'For the keepers of small lights.',
      copyrightText: 'Copyright 2024 Mira Vale. All rights reserved.',
      aboutAuthor: 'Mira Vale writes short books about the sea.',
    },
    chapters: [{ id: 'chapter-one', title: 'Dawn Sails', content: chapterContent, order: 0 }],
    cover: null,
    series: [],
    themes: DEFAULT_THEMES,
    activeThemeId: 'modern-minimal',
    books: [
      {
        id: 'book-one',
        title: 'The Harbor Bells',
        seriesId: null,
        seriesPosition: null,
        themeOverride: null,
        dropCapsOverride: null,
        bodyFontOverride: null,
        headingFontOverride: null,
        sceneBreakOrnamentOverride: null,
      },
    ],
    activeBookId: 'book-one',
    viewMode: 'scroll',
    deviceMode: 'phone',
    activePanel: 'preview',
    rawText: '',
    isSaving: false,
    lastSaved: 0,
    setupDone: true,
    ...overrides,
  } as AppState;
}

function normalize(text: string | null): string {
  return (text ?? '').replace(/\s+/g, ' ').toLowerCase();
}

async function openTab(label: RegExp): Promise<void> {
  await waitFor(() => {
    const nodes = Array.from(
      document.querySelectorAll<HTMLElement>('[role="tab"], button'),
    );
    const tab = nodes.find((n) => label.test(normalize(n.textContent)));
    if (!tab) throw new Error(`tab not found: ${label}`);
    fireEvent.click(tab);
  });
}

function panelRoot(): HTMLElement {
  const heading = screen.getByRole('heading', { name: 'Preview & Proofing' });
  const root = heading.parentElement;
  if (!root) throw new Error('preview panel root was not rendered');
  return root;
}

// Preview paginates one sequence item per page and opens on the title
// page — jump to the chapter page before asserting on its content.
// Inline page jump is gone (Round 23 Phase 4): jump via the fullscreen
// Options sheet. Changing the sheet select closes the sheet; fullscreen
// stays open.
function selectPage(title: string): void {
  fireEvent.click(screen.getByRole('button', { name: /open fullscreen proofing/i }));
  fireEvent.click(screen.getByRole('button', { name: 'Proofing options' }));
  const sheet = screen.getByRole('dialog', { name: 'Proofing options' });
  const select = within(sheet).getByRole('combobox') as HTMLSelectElement;
  const option = Array.from(select.options).find(
    (o) => normalize(o.textContent) === normalize(title),
  );
  if (!option) throw new Error(`page option not found: ${title}`);
  fireEvent.change(select, { target: { value: option.value } });
}

describe('PreviewPanel renders an appended chapter image token (r18 item 1)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('renders an appended chapter image token as an img in Preview, with no placeholder text', async () => {
    await resetMediaDatabase();
    await saveImageRecord(makeRecord({ id: 'img_preview1', mimeType: 'image/png', fileName: 'p1.png' }));
    const token = formatInlineImageToken({
      imageId: 'img_preview1',
      altText: 'A lighthouse',
      caption: 'The light',
      alignment: 'center',
    });
    const content = appendImageTokenToChapter('The harbor bells rang at dawn.', token);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(makeState(content)));
    render(<App />);
    await openTab(/\bread\b/);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Preview & Proofing' })).toBeTruthy());
    selectPage('Dawn Sails');
    await waitFor(() => expect(screen.getByRole('img')).toBeTruthy());
    expect(document.body.textContent ?? '').not.toContain('Loading image…');
    expect(document.body.textContent ?? '').not.toContain('Image missing');
    expect(document.body.textContent ?? '').not.toContain('![A lighthouse](image:');
  });

  it('token survives serialize → localStorage reload and renders in thumbnail and Preview', async () => {
    await resetMediaDatabase();
    await saveImageRecord(makeRecord({ id: 'img_roundtrip1', mimeType: 'image/png', fileName: 'rt.png' }));
    const token = formatInlineImageToken({
      imageId: 'img_roundtrip1',
      altText: 'Round trip',
      alignment: 'center',
    });
    const content = appendImageTokenToChapter('Body text.', token);
    const chapter = { id: 'chapter-one', title: 'Dawn Sails', content, order: 0 };
    const rawText = serializeChaptersToMarkdown([chapter] as never);
    expect(rawText).toContain(token);
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(makeState(content, { activePanel: 'chapters', rawText })),
    );
    render(<App />);
    // Chapters tab: thumbnail renders the img.
    await openTab(/\bchapters\b/);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Chapters' })).toBeTruthy());
    await waitFor(() => expect(screen.getByRole('img')).toBeTruthy());
    // Text Editor tab: the token string is present verbatim in the raw markdown textarea.
    await openTab(/\bwrite\b/);
    await waitFor(() => expect(document.querySelector('textarea')).toBeTruthy());
    expect((document.querySelector('textarea') as HTMLTextAreaElement).value).toContain(token);
    // Preview tab: the figure renders (jump to the chapter page first —
    // Preview opens on the title page).
    await openTab(/\bread\b/);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Preview & Proofing' })).toBeTruthy());
    selectPage('Dawn Sails');
    await waitFor(() => expect(screen.getByRole('img')).toBeTruthy());
  });
});

describe('PreviewPanel image edit (r18 item 2)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('tapping a preview figure edits the caption in place and the token round-trips', async () => {
    await resetMediaDatabase();
    await saveImageRecord(makeRecord({ id: 'img_prev_edit1', mimeType: 'image/png', fileName: 'pe.png' }));
    const token = formatInlineImageToken({
      imageId: 'img_prev_edit1',
      altText: 'A lighthouse',
      caption: 'The light',
      alignment: 'center',
    });
    const content = appendImageTokenToChapter('The harbor bells rang at dawn.', token);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(makeState(content)));
    render(<App />);
    await openTab(/\bread\b/);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Preview & Proofing' })).toBeTruthy());
    selectPage('Dawn Sails');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit image: A lighthouse' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Edit image: A lighthouse' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Edit image' })).toBeTruthy());
    const captionInput = screen.getByLabelText('Caption') as HTMLInputElement;
    expect(captionInput.value).toBe('The light');
    fireEvent.change(captionInput, { target: { value: 'The new light' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save edit' }));
    await waitFor(() => expect(screen.getByText('The new light')).toBeTruthy());
    expect(screen.getAllByRole('button', { name: /Edit image:/ })).toHaveLength(1);

    // The edited token is in the serialized manuscript: switch to Text Editor
    // and check the raw markdown textarea carries the new caption.
    await openTab(/\bwrite\b/);
    await waitFor(() => expect(document.querySelector('textarea')).toBeTruthy());
    expect((document.querySelector('textarea') as HTMLTextAreaElement).value).toContain('The new light');
    expect((document.querySelector('textarea') as HTMLTextAreaElement).value).not.toContain('\"The light\"');
  });
});

describe('Scene-break image round-trip (r18 item 3)', () => {
  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  const originalToBlob = HTMLCanvasElement.prototype.toBlob;
  const originalCreateImageBitmap = globalThis.createImageBitmap;

  beforeEach(async () => {
    localStorage.clear();
    await resetMediaDatabase();
    // Canvas boundary stubs (verbatim from binaryMediaPipeline.test.tsx's
    // imageOptimizer describe): jsdom has no real pixel pipeline, and the
    // ThemesPanel file picker runs optimizeImage.
    HTMLCanvasElement.prototype.getContext = vi.fn(function (this: HTMLCanvasElement) {
      return {
        drawImage: vi.fn(),
        getImageData: () => {
          const pixelCount = this.width * this.height;
          const data = new Uint8ClampedArray(pixelCount * 4).fill(255);
          return { data, width: this.width, height: this.height } as unknown as ImageData;
        },
      };
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.toBlob = vi.fn(function (
      this: HTMLCanvasElement,
      callback: (blob: Blob | null) => void,
      type?: string,
    ) {
      callback(new Blob([new Uint8Array([1, 2, 3])], { type: type ?? 'image/jpeg' }));
    }) as unknown as typeof HTMLCanvasElement.prototype.toBlob;
    globalThis.createImageBitmap = vi.fn(async () => ({
      width: 3000,
      height: 2000,
      close: vi.fn(),
    })) as unknown as typeof createImageBitmap;
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    HTMLCanvasElement.prototype.toBlob = originalToBlob;
    globalThis.createImageBitmap = originalCreateImageBitmap;
  });

  it('set image → reload → scene-break figure renders; switch to text → reload → ornament renders and record is gone', async () => {
    const modernMinimal = DEFAULT_THEMES.find((t) => t.id === 'modern-minimal')!;
    const customTheme = { ...modernMinimal, id: 'custom-rt', name: 'Custom Round Trip', sceneBreakType: 'text' as const };
    const content = 'First para.\n\n***\n\nSecond para.';
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(makeState(content, { themes: [customTheme], activeThemeId: 'custom-rt' })),
    );
    render(<App />);
    // Wait for the workspace to finish mounting (the App shows
    // 'Loading...' first; tab clicks before that are swallowed).
    await waitFor(() => expect(screen.queryByText('Loading...')).toBeNull());
    // Themes tab: the custom builder is collapsed on mount — expand it.
    await openTab(/\bdesign\b/);
    await waitFor(() => expect(screen.getByRole('button', { name: /Customise this theme/ })).toBeTruthy(), { timeout: 10000 });
    fireEvent.click(screen.getByRole('button', { name: /Customise this theme/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'CUSTOM IMAGE' })).toBeTruthy(), { timeout: 10000 });
    fireEvent.click(screen.getByRole('button', { name: 'CUSTOM IMAGE' }));
    const file = new File([new Uint8Array([1, 2, 3])], 'sb.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Scene-break image file'), { target: { files: [file] } });
    await waitFor(() => expect(document.querySelector('figure img')).toBeTruthy());
    const picked = await listAllImageMetadata();
    expect(picked).toHaveLength(1);
    const sceneId = picked[0]!.id;
    // Persist → reload: wait until localStorage carries the committed theme,
    // then remount the App (fresh loadFromStorage path).
    await waitFor(() => {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as AppState;
      const theme = saved.themes?.find((t) => t.id === 'custom-rt');
      expect(theme?.sceneBreakType).toBe('image');
      expect(theme?.sceneBreakImageId).toBe(sceneId);
    });
    cleanup();
    render(<App />);
    // Wait for the workspace to finish mounting (the App shows
    // 'Loading...' first; tab clicks before that are swallowed).
    await waitFor(() => expect(screen.queryByText('Loading...')).toBeNull());
    await openTab(/\bread\b/);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Preview & Proofing' })).toBeTruthy());
    selectPage('Dawn Sails');
    await waitFor(() => expect(document.querySelector('figure img')).toBeTruthy());
    expect(await getImageRecord(sceneId)).not.toBeNull();
    // Switch back to text, then reload again.
    await openTab(/\bdesign\b/);
    await waitFor(() => expect(screen.getByRole('button', { name: /Customise this theme/ })).toBeTruthy(), { timeout: 10000 });
    fireEvent.click(screen.getByRole('button', { name: /Customise this theme/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'TEXT GLYPH' })).toBeTruthy(), { timeout: 10000 });
    fireEvent.click(screen.getByRole('button', { name: 'TEXT GLYPH' }));
    await waitFor(async () => {
      expect(await listAllImageMetadata()).toHaveLength(0);
    });
    await waitFor(() => {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as AppState;
      const theme = saved.themes?.find((t) => t.id === 'custom-rt');
      expect(theme?.sceneBreakType).toBe('text');
      expect(theme?.sceneBreakImageId).toBeUndefined();
    });
    cleanup();
    render(<App />);
    // Wait for the workspace to finish mounting (the App shows
    // 'Loading...' first; tab clicks before that are swallowed).
    await waitFor(() => expect(screen.queryByText('Loading...')).toBeNull());
    await openTab(/\bread\b/);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Preview & Proofing' })).toBeTruthy());
    selectPage('Dawn Sails');
    await waitFor(() => expect(document.body.textContent ?? '').toContain('* * *'));
    expect(document.querySelector('figure img')).toBeNull();
  }, 30000);
});
