import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { AppProvider } from '../dovepress/store';
import { BackupLibraryControls } from '../dovepress/panels/ProjectSetup';
import { saveImageRecord, getImageRecord } from '../dovepress/imageStorage';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { formatBytes } from '../dovepress/imageOptimizer';
import type { AppState, StoredImageRecord } from '../dovepress/types';

const STORAGE_KEY = 'dovepress-state';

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

// Full state shape (copied from chapterControls.test.tsx's makeState): the
// load path discards a seeded state that lacks frontMatter/books.
function makeState(overrides: Partial<AppState> = {}): AppState {
  return {
    frontMatter: { title: 'Test Book', author: 'Test Author', penName: '', dedication: '', copyrightText: '', aboutAuthor: '', customFields: [] },
    chapters: [{ id: 'c1', title: 'Chapter One', content: 'Body text.', order: 0 }],
    cover: null,
    series: [],
    themes: [DEFAULT_THEMES[0]!],
    activeThemeId: DEFAULT_THEMES[0]!.id,
    books: [{ id: 'book-1', title: 'Test Book', seriesId: null, seriesPosition: null, themeOverride: null, dropCapsOverride: null, bodyFontOverride: null, headingFontOverride: null, sceneBreakOrnamentOverride: null }],
    activeBookId: 'book-1',
    viewMode: 'scroll',
    deviceMode: 'print',
    activePanel: 'chapters',
    rawText: '',
    isSaving: false,
    lastSaved: 0,
    ...overrides,
  } as AppState;
}

function seed(state: AppState): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function renderControls() {
  return render(
    <AppProvider>
      <BackupLibraryControls />
    </AppProvider>,
  );
}

async function openPruneDialog(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Delete unused images' }));
  await waitFor(() =>
    expect(screen.getByText(/These images are not used anywhere/)).toBeTruthy(),
  );
}

describe('Prune dialog (r18 item 4)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await resetMediaDatabase();
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('prune preview lists every unreferenced image with name, dimensions, size and addedAt', async () => {
    const addedA = Date.UTC(2026, 0, 15, 12, 0, 0);
    const addedB = Date.UTC(2026, 2, 3, 9, 30, 0);
    await saveImageRecord(makeRecord({ id: 'img_u1', fileName: 'alpha.png', mimeType: 'image/png', width: 800, height: 600, addedAt: addedA }));
    await saveImageRecord(makeRecord({ id: 'img_u2', fileName: 'beta.png', mimeType: 'image/png', width: 400, height: 300, addedAt: addedB }));
    seed(makeState());
    renderControls();
    await openPruneDialog();
    expect(screen.getByText('alpha.png')).toBeTruthy();
    expect(screen.getByText('beta.png')).toBeTruthy();
    expect(screen.getByText(/800×600px/)).toBeTruthy();
    expect(screen.getByText(/400×300px/)).toBeTruthy();
    expect(screen.getAllByText(new RegExp(formatBytes(8).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))).toHaveLength(2);
    const dateRe = (t: number) => new RegExp(new Date(t).toLocaleDateString().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    expect(screen.getByText(dateRe(addedA))).toBeTruthy();
    expect(screen.getByText(dateRe(addedB))).toBeTruthy();
    await waitFor(() => expect(document.querySelectorAll('img').length).toBe(2));
  });

  it('prune preview never lists a referenced image', async () => {
    await saveImageRecord(makeRecord({ id: 'img_ch', fileName: 'chapter.png', mimeType: 'image/png' }));
    await saveImageRecord(makeRecord({ id: 'img_cover', fileName: 'cover.png', mimeType: 'image/png' }));
    await saveImageRecord(makeRecord({ id: 'img_sb', fileName: 'scene.png', mimeType: 'image/png' }));
    await saveImageRecord(makeRecord({ id: 'img_matter', fileName: 'matter.png', mimeType: 'image/png' }));
    await saveImageRecord(makeRecord({ id: 'img_orphan', fileName: 'orphan.png', mimeType: 'image/png' }));
    const state = makeState({
      chapters: [{ id: 'c1', title: 'Chapter One', content: 'Body\n\n![Ch](image:img_ch){align=center}', order: 0 }],
      cover: { imageId: 'img_cover', fileName: 'cover.jpg', width: 800, height: 1200 },
      themes: [{ ...DEFAULT_THEMES[0]!, sceneBreakType: 'image', sceneBreakImageId: 'img_sb' }],
      frontMatter: { title: 'Test Book', author: 'Test Author', penName: '', dedication: '', copyrightText: '', aboutAuthor: '', customFields: [{ id: 'cf1', label: 'Note', value: 'See below.\n\n![M](image:img_matter){align=center}', placement: 'front' }] },
    });
    seed(state);
    renderControls();
    await openPruneDialog();
    expect(screen.queryByText('chapter.png')).toBeNull();
    expect(screen.queryByText('cover.png')).toBeNull();
    expect(screen.queryByText('scene.png')).toBeNull();
    expect(screen.queryByText('matter.png')).toBeNull();
    expect(screen.getByText('orphan.png')).toBeTruthy();
    expect(screen.getByText(/Delete 1 unused image/)).toBeTruthy();
  });

  it('confirm deletes the previewed orphans and reports the count', async () => {
    await saveImageRecord(makeRecord({ id: 'img_del1', fileName: 'del1.png', mimeType: 'image/png' }));
    await saveImageRecord(makeRecord({ id: 'img_del2', fileName: 'del2.png', mimeType: 'image/png' }));
    seed(makeState());
    renderControls();
    await openPruneDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Delete 2 images' }));
    await waitFor(async () => {
      expect(await getImageRecord('img_del1')).toBeNull();
      expect(await getImageRecord('img_del2')).toBeNull();
      // Inside the waitFor: the dialog closes on the same state update as
      // the delete, so a synchronous check here can race the re-render.
      expect(screen.queryByText('del1.png')).toBeNull();
      expect(screen.queryByText('del2.png')).toBeNull();
    });
  });
});