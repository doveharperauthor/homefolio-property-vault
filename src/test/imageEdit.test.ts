import 'fake-indexeddb/auto';
import { describe, it, expect, vi } from 'vitest';
import type React from 'react';
import { replaceChapterImageToken } from '../dovepress/imageEdit';
import { saveImageRecord, getImageRecord } from '../dovepress/imageStorage';
import { DEFAULT_THEMES } from '../dovepress/themes';
import type { AppState, StoredImageRecord } from '../dovepress/types';
import type { AppAction } from '../dovepress/store';
import { formatInlineImageToken } from '../dovepress/markdownInline';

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

function makeState(
  chapters: { id: string; title: string; content: string; order: number }[]
): AppState {
  return {
    chapters,
    cover: null,
    themes: [DEFAULT_THEMES[0]!],
    activeThemeId: DEFAULT_THEMES[0]!.id,
    frontMatter: { customFields: [] },
  } as unknown as AppState;
}

const OLD_TOKEN_TEXT = '![Alt](image:img_old "Cap"){align=center}';

describe('replaceChapterImageToken', () => {
  it('replaces token in place and dispatches UPDATE_CHAPTER + SET_RAW_TEXT', async () => {
    await resetMediaDatabase();
    const state = makeState([
      { id: 'c1', title: 'One', content: `Before.\n\n${OLD_TOKEN_TEXT}\n\nAfter.`, order: 0 },
    ]);
    const dispatch = vi.fn() as unknown as React.Dispatch<AppAction>;
    const newToken = formatInlineImageToken({
      imageId: 'img_new',
      altText: 'Alt',
      caption: 'Cap',
      alignment: 'center',
    });

    const ok = await replaceChapterImageToken({
      state,
      dispatch,
      chapterId: 'c1',
      index: 0,
      token: { imageId: 'img_old', altText: 'Alt', caption: 'Cap', alignment: 'center' },
      newToken,
      oldImageId: 'img_old',
    });

    expect(ok).toBe(true);
    expect(dispatch).toHaveBeenCalledTimes(2);
    const updateCall = (dispatch as unknown as { mock: { calls: unknown[][] } }).mock.calls[0] as [
      AppAction,
    ];
    expect(updateCall[0].type).toBe('UPDATE_CHAPTER');
    const updatedContent = (updateCall[0] as { payload: { content: string } }).payload.content;
    expect(updatedContent).toContain(newToken);
    expect(updatedContent).not.toContain('img_old');
    expect(updatedContent.indexOf('Before.')).toBeLessThan(updatedContent.indexOf(newToken));
    expect(updatedContent.indexOf(newToken)).toBeLessThan(updatedContent.indexOf('After.'));
    const rawCall = (dispatch as unknown as { mock: { calls: unknown[][] } }).mock.calls[1] as [
      AppAction,
    ];
    expect(rawCall[0].type).toBe('SET_RAW_TEXT');
    expect((rawCall[0] as { payload: string }).payload).toContain(newToken);
  });

  it('returns false and dispatches nothing on imageId mismatch', async () => {
    await resetMediaDatabase();
    const state = makeState([
      { id: 'c1', title: 'One', content: `Before.\n\n${OLD_TOKEN_TEXT}\n\nAfter.`, order: 0 },
    ]);
    const dispatch = vi.fn() as unknown as React.Dispatch<AppAction>;
    const newToken = formatInlineImageToken({
      imageId: 'img_new',
      altText: 'Alt',
      caption: 'Cap',
      alignment: 'center',
    });

    const ok = await replaceChapterImageToken({
      state,
      dispatch,
      chapterId: 'c1',
      index: 0,
      token: { imageId: 'img_wrong', altText: 'Alt', caption: 'Cap', alignment: 'center' },
      newToken,
      oldImageId: 'img_wrong',
    });

    expect(ok).toBe(false);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('deletes old record when unreferenced', async () => {
    // Contract under test: the reference scan runs against the POST-edit
    // content (updatedState), so the chapter being edited no longer counts
    // as referencing the old id even though the input state still holds it.
    await resetMediaDatabase();
    await saveImageRecord(makeRecord({ id: 'img_old' }));
    await saveImageRecord(makeRecord({ id: 'img_new' }));
    const state = makeState([
      { id: 'c1', title: 'One', content: `Before.\n\n${OLD_TOKEN_TEXT}\n\nAfter.`, order: 0 },
    ]);
    const dispatch = vi.fn() as unknown as React.Dispatch<AppAction>;
    const newToken = formatInlineImageToken({
      imageId: 'img_new',
      altText: 'Alt',
      caption: 'Cap',
      alignment: 'center',
    });

    const ok = await replaceChapterImageToken({
      state,
      dispatch,
      chapterId: 'c1',
      index: 0,
      token: { imageId: 'img_old', altText: 'Alt', caption: 'Cap', alignment: 'center' },
      newToken,
      oldImageId: 'img_old',
    });

    expect(ok).toBe(true);
    expect(await getImageRecord('img_old')).toBeNull();
    expect(await getImageRecord('img_new')).not.toBeNull();
  });

  it('keeps old record when referenced elsewhere', async () => {
    await resetMediaDatabase();
    await saveImageRecord(makeRecord({ id: 'img_old' }));
    await saveImageRecord(makeRecord({ id: 'img_new' }));
    const state = makeState([
      { id: 'c1', title: 'One', content: `Before.\n\n${OLD_TOKEN_TEXT}\n\nAfter.`, order: 0 },
      { id: 'c2', title: 'Two', content: `More.\n\n${OLD_TOKEN_TEXT}`, order: 1 },
    ]);
    const dispatch = vi.fn() as unknown as React.Dispatch<AppAction>;
    const newToken = formatInlineImageToken({
      imageId: 'img_new',
      altText: 'Alt',
      caption: 'Cap',
      alignment: 'center',
    });

    const ok = await replaceChapterImageToken({
      state,
      dispatch,
      chapterId: 'c1',
      index: 0,
      token: { imageId: 'img_old', altText: 'Alt', caption: 'Cap', alignment: 'center' },
      newToken,
      oldImageId: 'img_old',
    });

    expect(ok).toBe(true);
    expect(await getImageRecord('img_old')).not.toBeNull();
    expect(await getImageRecord('img_new')).not.toBeNull();
  });
});
