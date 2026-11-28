import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  saveImageRecord,
  getImageUrl,
  pruneUnreferencedImages,
} from '../dovepress/imageStorage';
import { logger } from '../dovepress/logger';
import { DEFAULT_THEMES } from '../dovepress/themes';
import type { AppState, StoredImageRecord } from '../dovepress/types';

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
    id: 'img-1', fileName: 'photo.jpg', mimeType: 'image/jpeg', width: 800, height: 600,
    byteLength: bytes.byteLength, aspectRatio: 800 / 600, addedAt: Date.now(), data: bytes.buffer, ...overrides,
  };
}

function makePruneState(coverImageId: string | null): AppState {
  return {
    chapters: [{ id: 'c1', title: 'One', content: 'Body\n\n![Kept](image:img_keep){align=center}', order: 0 }],
    cover: coverImageId === null ? null : { imageId: coverImageId, fileName: 'cover.jpg', width: 800, height: 1200 },
    themes: [DEFAULT_THEMES[0]!], activeThemeId: DEFAULT_THEMES[0]!.id,
    frontMatter: { customFields: [] },
  } as unknown as AppState;
}

describe('media operation logging', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('logs image save success with no binary payload', async () => {
    await resetMediaDatabase();
    const infoSpy = vi.spyOn(logger, 'info');

    await saveImageRecord(makeRecord({ id: 'img_log1' }));

    const call = infoSpy.mock.calls.find((args) => args[1] === 'Image saved');
    expect(call).toBeTruthy();
    const [subsystem, , metadata] = call as unknown as [string, string, Record<string, unknown>];
    expect(subsystem).toBe('MEDIA');
    expect(metadata).toBeTruthy();
    expect(Object.keys(metadata).sort()).toEqual(['bytes', 'imageId', 'mimeType', 'storage']);

    for (const value of Object.values(metadata)) {
      const text = String(value);
      expect(text.length).toBeLessThanOrEqual(64);
      expect(text).not.toContain('data:');
      expect(text).not.toContain('base64');
    }
  });

  it('logs missing image when getImageUrl returns null', async () => {
    await resetMediaDatabase();
    const warnSpy = vi.spyOn(logger, 'warn');

    const url = await getImageUrl('img_absent_xyz');

    expect(url).toBeNull();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith('MEDIA', 'Image record not found', {
      imageId: 'img_absent_xyz',
    });

    const metadata = warnSpy.mock.calls[0]![2] as Record<string, unknown>;
    expect(Object.keys(metadata)).toEqual(['imageId']);
    for (const value of Object.values(metadata)) {
      const text = String(value);
      expect(text).not.toContain('blob:');
      expect(text).not.toContain('data:');
      expect(text).not.toContain('http');
    }
  });

  it('prune logs summary even with zero deletions', async () => {
    await resetMediaDatabase();
    const infoSpy = vi.spyOn(logger, 'info');

    const result = await pruneUnreferencedImages(makePruneState(null), []);

    expect(result.deleted).toBe(0);
    expect(infoSpy).toHaveBeenCalledWith('STORAGE', 'Pruned unreferenced images', {
      requested: 0,
      deleted: 0,
      failed: 0,
      bytesFreed: 0,
    });
  });
});