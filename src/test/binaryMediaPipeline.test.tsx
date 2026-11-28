// fake-indexeddb FIRST, per repo precedent (see customFontStorage.test.ts).
import 'fake-indexeddb/auto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  deleteImageRecord,
  getImageBlob,
  getImageRecord,
  getImageUrl,
  listAllImageMetadata,
  listUnreferencedImages,
  pruneUnreferencedImages,
  saveImageRecord,
} from '../dovepress/imageStorage';
import { logger } from '../dovepress/logger';
import {
  chooseEncodingFormat,
  computeScaledDimensions,
  formatBytes,
  optimizeImage,
  readCoverFile,
} from '../dovepress/imageOptimizer';
import {
  ERR_IMAGE_NOT_FOUND,
  ERR_IMAGE_OPTIMIZE_FAILED,
  ERR_IMAGE_STORAGE_QUOTA,
  ERR_IMAGE_UNSUPPORTED_FORMAT,
} from '../dovepress/errors';
import JSZip from 'jszip';
import React from 'react';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { appReducer } from '../dovepress/store';
import { buildEpub, buildProjectZip, renderStyledParagraphs } from '../dovepress/export';
import type { ResolvedPdfImage } from '../dovepress/export';
import {
  parseProjectBackupFile,
  restoreImagesFromBackup,
  serializeProjectBackupWithFonts,
} from '../dovepress/backup';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { ChapterImageFigure } from '../dovepress/components/ChapterImageFigure';
import { hasLegacyCoverDataUrl, migrateLegacyCover } from '../dovepress/coverMigration';
import {
  INLINE_IMAGE_PATTERN,
  parseInlineImageToken,
  extractInlineImageTokens,
  formatInlineImageToken,
  appendImageTokenToChapter,
} from '../dovepress/markdownInline';
import InsertImageModal from '../dovepress/components/InsertImageModal';
import * as imageStorage from '../dovepress/imageStorage';
import type { AppState, CoverImage, StoredImageRecord } from '../dovepress/types';

/** Deletes the real fake-indexeddb database between tests so records don't leak across tests. */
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

describe('imageStorage', () => {
  beforeEach(async () => {
    await resetMediaDatabase();
  });

  it('round-trips bytes exactly through save and getImageRecord', async () => {
    const record = makeRecord();
    await saveImageRecord(record);
    const loaded = await getImageRecord(record.id);
    expect(loaded).not.toBeNull();
    expect(new Uint8Array(loaded!.data)).toEqual(new Uint8Array(record.data));
    expect(loaded!.mimeType).toBe('image/jpeg');
  });

  it('returns null from getImageRecord when the id is absent', async () => {
    const loaded = await getImageRecord('does-not-exist');
    expect(loaded).toBeNull();
  });

  it('getImageBlob returns a Blob with the record mimeType', async () => {
    const record = makeRecord({ id: 'img-blob', mimeType: 'image/png' });
    await saveImageRecord(record);
    const blob = await getImageBlob(record.id);
    expect(blob).not.toBeNull();
    expect(blob!.type).toBe('image/png');
  });

  it('getImageUrl returns the same blob: URL string on repeat calls', async () => {
    const record = makeRecord({ id: 'img-url' });
    await saveImageRecord(record);
    const first = await getImageUrl(record.id);
    const second = await getImageUrl(record.id);
    expect(first).not.toBeNull();
    expect(first).toMatch(/^blob:/);
    expect(second).toBe(first);
  });

  it('concurrent getImageUrl calls for one id share one object URL', async () => {
    const record = makeRecord({ id: 'img-race' });
    await saveImageRecord(record);
    const createSpy = vi.spyOn(URL, 'createObjectURL');
    const [first, second] = await Promise.all([
      getImageUrl(record.id),
      getImageUrl(record.id),
    ]);
    expect(first).not.toBeNull();
    expect(first).toMatch(/^blob:/);
    expect(second).toBe(first);
    // Without in-flight dedup the second caller would create a second URL
    // that nothing ever revokes (the registry keeps only the last one).
    expect(createSpy).toHaveBeenCalledTimes(1);
    createSpy.mockRestore();
  });

  it('a missing-image warn fires again after the record returns and goes missing', async () => {
    const warnSpy = vi.spyOn(logger, 'warn');
    expect(await getImageUrl('img-ghost')).toBeNull();
    expect(warnSpy).toHaveBeenCalledWith('MEDIA', 'Image record not found', { imageId: 'img-ghost' });
    warnSpy.mockClear();
    await saveImageRecord(makeRecord({ id: 'img-ghost' }));
    expect(await getImageUrl('img-ghost')).not.toBeNull();
    await deleteImageRecord('img-ghost');
    expect(await getImageUrl('img-ghost')).toBeNull();
    expect(warnSpy).toHaveBeenCalledWith('MEDIA', 'Image record not found', { imageId: 'img-ghost' });
    warnSpy.mockRestore();
  });

  it('getImageUrl returns null when the record is absent', async () => {
    const url = await getImageUrl('nope');
    expect(url).toBeNull();
  });

  it('deleteImageRecord revokes the cached object URL and subsequent get returns null', async () => {
    const record = makeRecord({ id: 'img-delete' });
    await saveImageRecord(record);
    const url = await getImageUrl(record.id);
    expect(url).not.toBeNull();

    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL');
    await deleteImageRecord(record.id);
    expect(revokeSpy).toHaveBeenCalledWith(url);
    revokeSpy.mockRestore();

    const loaded = await getImageRecord(record.id);
    expect(loaded).toBeNull();
  });

  it('deleting a missing id is a no-op, not an error', async () => {
    await expect(deleteImageRecord('never-existed')).resolves.toBeUndefined();
  });

  it('listAllImageMetadata returns metadata without data, sorted by addedAt, for multiple records', async () => {
    const earlier = makeRecord({ id: 'img-a', fileName: 'a.jpg', addedAt: 1000 });
    const later = makeRecord({ id: 'img-b', fileName: 'b.jpg', addedAt: 2000 });
    // Save in reverse order to prove the sort, not insertion order.
    await saveImageRecord(later);
    await saveImageRecord(earlier);

    const metadata = await listAllImageMetadata();
    expect(metadata).toHaveLength(2);
    expect(metadata.map((m) => m.id)).toEqual(['img-a', 'img-b']);
    for (const entry of metadata) {
      expect(entry).not.toHaveProperty('data');
    }
  });
});

describe('imageOptimizer: computeScaledDimensions (pure geometry)', () => {
  it('scales a 6000x4000 landscape image to 2048x1365 (Math.round on the shorter edge)', () => {
    const result = computeScaledDimensions(6000, 4000);
    expect(result).toEqual({ width: 2048, height: 1365 });
  });

  it('preserves aspect ratio to the closest integer pixel (spec 0.01% is unachievable in integers at this scale: 2048/1365 errs 0.024%, and 1365 is already the closest integer to the ideal 1365.33)', () => {
    const result = computeScaledDimensions(6000, 4000);
    const idealHeight = (4000 * 2048) / 6000;
    expect(Math.abs(result.height - idealHeight)).toBeLessThan(1);
    expect(result.width).toBe(2048);
  });

  it('leaves images already under MAX_DIMENSION unchanged', () => {
    const result = computeScaledDimensions(1024, 768);
    expect(result).toEqual({ width: 1024, height: 768 });
  });

  it('clamps the height edge for a portrait 4000x6000 image', () => {
    const result = computeScaledDimensions(4000, 6000);
    expect(result.height).toBe(2048);
    expect(result.width).toBe(1365);
  });
});

describe('imageOptimizer: chooseEncodingFormat (pure alpha-scan decision)', () => {
  // jsdom's stubbed canvas has no real pixel pipeline (getContext/getImageData
  // are not implemented), so the alpha-transparency decision is tested here
  // directly against the extracted pure function rather than through a faked
  // canvas draw -> getImageData round trip. This is the "test the decision
  // function you extracted" path called out in the task.

  it('chooses JPEG when every pixel is fully opaque', () => {
    // Two opaque RGBA pixels.
    const data = new Uint8ClampedArray([10, 20, 30, 255, 40, 50, 60, 255]);
    expect(chooseEncodingFormat({ data })).toBe('image/jpeg');
  });

  it('chooses PNG when any pixel has alpha < 255', () => {
    // First pixel opaque, second pixel partially transparent.
    const data = new Uint8ClampedArray([10, 20, 30, 255, 40, 50, 60, 128]);
    expect(chooseEncodingFormat({ data })).toBe('image/png');
  });
});

describe('imageOptimizer: optimizeImage encode path (canvas boundary stubbed here only)', () => {
  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  const originalToBlob = HTMLCanvasElement.prototype.toBlob;
  const originalCreateImageBitmap = globalThis.createImageBitmap;

  function stubCanvasForOpaqueEncode() {
    // getContext: drawImage is a no-op; getImageData returns a small fully
    // opaque buffer sized to the canvas's own (already-downscaled) dimensions,
    // matching the "do the alpha scan on the downscaled canvas" requirement.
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
  }

  beforeEach(() => {
    stubCanvasForOpaqueEncode();
    // Fake source decode: bypass createImageBitmap entirely by making it
    // reject so the HTMLImageElement fallback path is NOT hit either —
    // instead we stub createImageBitmap to resolve with a fake bitmap-like
    // object exposing width/height and a no-op close(), which is all this
    // module needs from a real ImageBitmap for the encode path under test.
    globalThis.createImageBitmap = vi.fn(async () => ({
      width: 3000,
      height: 2000,
      close: vi.fn(),
    })) as unknown as typeof createImageBitmap;
  });

  // Restore the real canvas boundary after EVERY test in this describe,
  // so later describes/files never see the stubbed canvas or bitmap.
  afterEach(() => {
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    HTMLCanvasElement.prototype.toBlob = originalToBlob;
    globalThis.createImageBitmap = originalCreateImageBitmap;
  });

  it('encodes a 3000x2000 opaque source as JPEG at <= 2048 on the longest edge', async () => {
    const file = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }) as unknown as File;
    const result = await optimizeImage(file, 'big-photo.jpg');
    expect(result.mimeType).toBe('image/jpeg');
    expect(Math.max(result.width, result.height)).toBeLessThanOrEqual(2048);
    expect(result.originalWidth).toBe(3000);
    expect(result.originalHeight).toBe(2000);
  });

  it('throws ERR_IMAGE_UNSUPPORTED_FORMAT for an unsupported input type', async () => {
    const file = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/gif' }) as unknown as File;
    await expect(optimizeImage(file, 'anim.gif')).rejects.toMatchObject({
      code: 'ERR_IMAGE_UNSUPPORTED_FORMAT',
    });
  });

  it('readCoverFile keeps the exact bytes and takes dimensions from the bitmap, never re-encoding (fix 5, item 11)', async () => {
    const bytes = new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
    const file = new File([bytes], 'cover.jpg', { type: 'image/jpeg' });
    const result = await readCoverFile(file);
    expect(result.mimeType).toBe('image/jpeg');
    expect(result.width).toBe(3000);
    expect(result.height).toBe(2000);
    expect(result.byteLength).toBe(bytes.byteLength);
    expect(new Uint8Array(result.data)).toEqual(bytes);
  });

  it('readCoverFile throws ERR_IMAGE_UNSUPPORTED_FORMAT for an unsupported input type (fix 5, item 11)', async () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'anim.gif', { type: 'image/gif' });
    await expect(readCoverFile(file)).rejects.toMatchObject({
      code: 'ERR_IMAGE_UNSUPPORTED_FORMAT',
    });
  });

  it('wraps decode failures as ERR_IMAGE_OPTIMIZE_FAILED, never a raw error', async () => {
    globalThis.createImageBitmap = vi.fn(async () => {
      throw new Error('boom');
    }) as unknown as typeof createImageBitmap;
    // Force the HTMLImageElement fallback to also fail by never firing onload.
    const originalImage = globalThis.Image;
    globalThis.Image = class {
      onerror: (() => void) | null = null;
      onload: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onerror?.());
      }
    } as unknown as typeof Image;

    const file = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }) as unknown as File;
    await expect(optimizeImage(file, 'broken.jpg')).rejects.toMatchObject({
      code: 'ERR_IMAGE_OPTIMIZE_FAILED',
    });

    globalThis.Image = originalImage;
  });

});

describe('imageOptimizer: formatBytes', () => {
  it('formats bytes, KB, and MB with the expected units', () => {
    expect(formatBytes(500)).toBe('500 B');
    expect(formatBytes(348 * 1024)).toBe('348.0KB');
    expect(formatBytes(Math.round(6.2 * 1024 * 1024))).toBe('6.2MB');
  });
});

describe('error catalog: MEDIA subsystem factories', () => {
  it('ERR_IMAGE_OPTIMIZE_FAILED returns subsystem MEDIA with the expected code', () => {
    const err = ERR_IMAGE_OPTIMIZE_FAILED('photo.jpg', 'decode failed');
    expect(err.subsystem).toBe('MEDIA');
    expect(err.code).toBe('ERR_IMAGE_OPTIMIZE_FAILED');
  });

  it('ERR_IMAGE_STORAGE_QUOTA names the file in its message', () => {
    const err = ERR_IMAGE_STORAGE_QUOTA('vacation-photo.png');
    expect(err.subsystem).toBe('MEDIA');
    expect(err.code).toBe('ERR_IMAGE_STORAGE_QUOTA');
    expect(err.message).toContain('vacation-photo.png');
  });

  it('ERR_IMAGE_NOT_FOUND returns subsystem MEDIA, warning severity', () => {
    const err = ERR_IMAGE_NOT_FOUND('img-123');
    expect(err.subsystem).toBe('MEDIA');
    expect(err.code).toBe('ERR_IMAGE_NOT_FOUND');
    expect(err.severity).toBe('warning');
  });

  it('ERR_IMAGE_UNSUPPORTED_FORMAT returns subsystem MEDIA with the expected code', () => {
    const err = ERR_IMAGE_UNSUPPORTED_FORMAT('image/gif');
    expect(err.subsystem).toBe('MEDIA');
    expect(err.code).toBe('ERR_IMAGE_UNSUPPORTED_FORMAT');
  });
});

describe('types: CoverImage without dataUrl type-checks', () => {
  it('accepts a CoverImage literal with no dataUrl (tsc enforces this at compile time)', () => {
    const cover: CoverImage = {
      imageId: 'img-cover-1',
      fileName: 'cover.jpg',
      width: 1600,
      height: 2400,
    };
    expect(cover.dataUrl).toBeUndefined();
    expect(cover.imageId).toBe('img-cover-1');
  });
});

describe('storage decoupling: binaries never land in localStorage (edge case 1a)', () => {
  it('saving image records does not change the dovepress-state blob byte length', async () => {
    localStorage.setItem('dovepress-state', JSON.stringify({ chapters: [], note: 'seed' }));
    const before = localStorage.getItem('dovepress-state')!.length;
    const big = new Uint8Array(200 * 1024).fill(7);
    for (let i = 0; i < 3; i++) {
      await saveImageRecord({
        id: `img-big-${i}`,
        fileName: `big-${i}.jpg`,
        mimeType: 'image/jpeg',
        width: 800,
        height: 600,
        byteLength: big.byteLength,
        aspectRatio: 800 / 600,
        addedAt: 1000 + i,
        data: big.buffer.slice(0),
      });
    }
    const after = localStorage.getItem('dovepress-state')!;
    expect(after.length).toBe(before);
    expect(after).toBe(JSON.stringify({ chapters: [], note: 'seed' }));
    localStorage.removeItem('dovepress-state');
  });
});

describe('coverMigration: legacy dataUrl cover (edge case 1b)', () => {
  beforeEach(async () => {
    await resetMediaDatabase();
  });

  function legacyCover(): CoverImage {
    // Small valid base64 payload (bytes 0..9); migration only decodes bytes,
    // it never parses image content.
    const bytes = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const base64 = btoa(String.fromCharCode(...bytes));
    return {
      // Legacy shape predates the required imageId field.
      dataUrl: `data:image/jpeg;base64,${base64}`,
      fileName: 'old.jpg',
      width: 100,
      height: 100,
    } as unknown as CoverImage;
  }

  it('migrates a legacy cover into image storage and a second call is a no-op', async () => {
    const cover = legacyCover();
    expect(hasLegacyCoverDataUrl(cover)).toBe(true);
    const result = await migrateLegacyCover(cover, cover.dataUrl ?? null);
    expect(result.status).toBe('migrated');
    expect(result.imageId).toMatch(/^img_cover_/);
    const stored = await getImageRecord(result.imageId!);
    expect(stored).not.toBeNull();
    expect(new Uint8Array(stored!.data)).toEqual(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]));
    expect(stored!.fileName).toBe('old.jpg');

    const migratedCover: CoverImage = {
      imageId: result.imageId!,
      fileName: 'old.jpg',
      width: 100,
      height: 100,
    };
    expect(hasLegacyCoverDataUrl(migratedCover)).toBe(false);
    const second = await migrateLegacyCover(migratedCover, null);
    expect(second.status).toBe('no-legacy-cover');
  });

  it('keeps the fallback on malformed base64 instead of losing the cover', async () => {
    const cover = {
      dataUrl: 'data:image/jpeg;base64,!!!not-base64!!!',
      fileName: 'bad.jpg',
      width: 100,
      height: 100,
    } as unknown as CoverImage;
    const result = await migrateLegacyCover(cover, cover.dataUrl ?? null);
    expect(result.status).toBe('failed-keeping-fallback');
    expect(result.imageId).toBeUndefined();
  });

  it('returns no-legacy-cover when there is no cover at all', async () => {
    const result = await migrateLegacyCover(null, null);
    expect(result.status).toBe('no-legacy-cover');
  });

  it('migrates a legacy WebP cover instead of discarding it as unsupported', async () => {
    const bytes = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const base64 = btoa(String.fromCharCode(...bytes));
    const cover = {
      dataUrl: `data:image/webp;base64,${base64}`,
      fileName: 'old.webp',
      width: 100,
      height: 100,
    } as unknown as CoverImage;
    expect(hasLegacyCoverDataUrl(cover)).toBe(true);
    const result = await migrateLegacyCover(cover, cover.dataUrl ?? null);
    expect(result.status).toBe('migrated');
    const stored = await getImageRecord(result.imageId!);
    expect(stored).not.toBeNull();
    expect(stored!.mimeType).toBe('image/webp');
    expect(new Uint8Array(stored!.data)).toEqual(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]));
  });
});

describe('store reducer: SET_COVER_IMAGE_ID', () => {
  it('sets imageId and drops the dataUrl key, and is a no-op when cover is null', () => {
    const withCover = {
      cover: {
        imageId: 'img_old',
        fileName: 'c.jpg',
        width: 10,
        height: 10,
        dataUrl: 'data:image/jpeg;base64,AAAA',
      },
    } as unknown as AppState;
    const next = appReducer(withCover, { type: 'SET_COVER_IMAGE_ID', payload: { imageId: 'img_new' } });
    expect(next.cover?.imageId).toBe('img_new');
    expect(next.cover).not.toHaveProperty('dataUrl');
    expect(next.cover?.fileName).toBe('c.jpg');

    const withoutCover = { cover: null } as unknown as AppState;
    const same = appReducer(withoutCover, { type: 'SET_COVER_IMAGE_ID', payload: { imageId: 'img_x' } });
    expect(same.cover).toBeNull();
  });
});

describe('export cover resolution via buildProjectZip', () => {
  beforeEach(async () => {
    await resetMediaDatabase();
  });

  it('bundles the stored cover binary when the record exists', async () => {
    const bytes = new Uint8Array([9, 8, 7, 6]);
    await saveImageRecord({
      id: 'img-zip-cover',
      fileName: 'cover.jpg',
      mimeType: 'image/jpeg',
      width: 100,
      height: 150,
      byteLength: bytes.byteLength,
      aspectRatio: 100 / 150,
      addedAt: 1000,
      data: bytes.buffer,
    });
    const state = {
      cover: { imageId: 'img-zip-cover', fileName: 'cover.jpg', width: 100, height: 150 },
      frontMatter: { title: 'T' },
    } as unknown as AppState;
    const blob = await buildProjectZip(state);
    const zip = await JSZip.loadAsync(blob);
    expect(zip.file('cover.jpg')).not.toBeNull();
    const meta = JSON.parse(await zip.file('cover.json')!.async('text')) as { fileName: string };
    expect(meta.fileName).toBe('cover.jpg');
    const stored = new Uint8Array(await zip.file('cover.jpg')!.async('arraybuffer'));
    expect(stored).toEqual(bytes);
  });

  it('exports without a cover and does not throw when the record is missing', async () => {
    const state = {
      cover: { imageId: 'img-gone', fileName: 'gone.jpg', width: 100, height: 150 },
      frontMatter: { title: 'T' },
    } as unknown as AppState;
    const blob = await buildProjectZip(state);
    const zip = await JSZip.loadAsync(blob);
    expect(zip.file('cover.jpg')).toBeNull();
    expect(zip.file('cover.json')).toBeNull();
    expect(zip.file('dovepress-project.json')).not.toBeNull();
  });
});
describe('inline image tokens: parse / extract / format / append (Phase 3)', () => {
  it('parses a full token with caption and align=left exactly', () => {
    const token = parseInlineImageToken('![A river at dawn](image:img_abc123 "Morning light"){align=left}');
    expect(token).toEqual({
      imageId: 'img_abc123',
      altText: 'A river at dawn',
      caption: 'Morning light',
      alignment: 'left',
    });
  });

  it('defaults alignment to center and caption to undefined when absent', () => {
    expect(parseInlineImageToken('![Alt](image:img_1)')).toEqual({
      imageId: 'img_1',
      altText: 'Alt',
      alignment: 'center',
    });
    expect(parseInlineImageToken('![Alt](image:img_1 "Cap")')?.caption).toBe('Cap');
  });

  it('rejects an unknown align value instead of coercing it', () => {
    expect(parseInlineImageToken('![Alt](image:img_1){align=diagonal}')).toBeNull();
  });

  it('rejects ordinary markdown images, plain links, and empty alt', () => {
    expect(parseInlineImageToken('![a](http://x/y.jpg)')).toBeNull();
    expect(parseInlineImageToken('[text](image:img_1)')).toBeNull();
    expect(parseInlineImageToken('![](image:img_1)')).toBeNull();
    expect(parseInlineImageToken('not a token at all')).toBeNull();
    expect(parseInlineImageToken('![Alt](image:img_1){align=center} trailing words')).toBeNull();
  });

  it('exposes the pattern for whole-paragraph matching', () => {
    expect(INLINE_IMAGE_PATTERN.test('![Alt](image:img_1){align=full}')).toBe(true);
    expect(INLINE_IMAGE_PATTERN.test('![Alt](http://x/y.jpg)')).toBe(false);
  });

  it('extracts tokens paragraph by paragraph, in order, and skips embedded tokens', () => {
    const content = [
      'First paragraph.',
      '',
      '![One](image:img_a){align=left}',
      '',
      'Some text ![Two](image:img_b) inside a paragraph.',
      '',
      '![Three](image:img_c "See it")',
    ].join('\n');
    const tokens = extractInlineImageTokens(content);
    expect(tokens.map((t) => t.imageId)).toEqual(['img_a', 'img_c']);
    expect(extractInlineImageTokens('No images here.')).toEqual([]);
  });

  it('round-trips format -> parse, including a caption with a double quote', () => {
    const token = { imageId: 'img_q', altText: 'Say it', caption: 'He said "hello"', alignment: 'right' as const };
    const formatted = formatInlineImageToken(token);
    expect(formatted).toBe('![Say it](image:img_q "He said \\"hello\\""){align=right}');
    expect(parseInlineImageToken(formatted)).toEqual(token);
  });

  it('appends a token as its own paragraph with exactly one blank line', () => {
    expect(appendImageTokenToChapter('Once upon a time.', '![A](image:img_1){align=center}')).toBe(
      'Once upon a time.\n\n![A](image:img_1){align=center}',
    );
    expect(appendImageTokenToChapter('', '![A](image:img_1){align=center}')).toBe(
      '![A](image:img_1){align=center}',
    );
    expect(appendImageTokenToChapter('Text.\n\n\n', '![A](image:img_1){align=center}')).toBe(
      'Text.\n\n![A](image:img_1){align=center}',
    );
  });
});

describe('InsertImageModal', () => {
  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  const originalToBlob = HTMLCanvasElement.prototype.toBlob;
  const originalCreateImageBitmap = globalThis.createImageBitmap;

  beforeEach(async () => {
    await resetMediaDatabase();
    // Same canvas boundary stubs as the optimizeImage tests: drawImage is a
    // no-op, getImageData returns fully opaque pixels, toBlob yields 3 bytes.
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
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    HTMLCanvasElement.prototype.toBlob = originalToBlob;
    globalThis.createImageBitmap = originalCreateImageBitmap;
  });

  it('renders alt/caption/alignment controls with Confirm disabled and no file', () => {
    render(<InsertImageModal chapterTitle="Chapter One" onClose={() => {}} onInsert={() => {}} />);
    expect(screen.getByLabelText('Alt Text')).toBeInTheDocument();
    expect(screen.getByLabelText('Caption')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'CENTER' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeDisabled();
  });

  it('selecting a file + typing alt enables Confirm and calls onInsert with a token', async () => {
    const user = userEvent.setup();
    const onInsert = vi.fn();
    render(<InsertImageModal chapterTitle="Chapter One" onClose={() => {}} onInsert={onInsert} />);
    const file = new File([new Uint8Array([1, 2, 3])], 'photo.jpg', { type: 'image/jpeg' });
    await user.upload(screen.getByTestId('insert-image-file-input'), file);
    await waitFor(() => expect(screen.getByTestId('optimize-readout')).toBeInTheDocument());
    expect(screen.getByTestId('optimize-readout')).toHaveTextContent('Original:');
    expect(screen.getByTestId('optimize-readout')).toHaveTextContent('Optimized:');
    await user.type(screen.getByLabelText('Alt Text'), 'A river');
    await user.click(screen.getByRole('button', { name: 'LEFT' }));
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(onInsert).toHaveBeenCalledTimes(1));
    const token = onInsert.mock.calls[0]![0] as string;
    expect(token).toMatch(/^!\[A river\]\(image:img_[A-Za-z0-9_]+\)\{align=left\}$/);
    // The binary was actually stored under the token's id.
    const id = token.match(/image:(img_[A-Za-z0-9_]+)/)![1]!;
    const stored = await getImageRecord(id);
    expect(stored).not.toBeNull();
    expect(stored!.fileName).toBe('photo.jpg');
  });

  it('edit mode pre-fills and keeps imageId for metadata-only change', async () => {
    await saveImageRecord(makeRecord({ id: 'img_edit1', mimeType: 'image/png', fileName: 'edit.png' }));
    const saveSpy = vi.spyOn(imageStorage, 'saveImageRecord');
    const onInsert = vi.fn();
    const onReplace = vi.fn();
    const user = userEvent.setup();
    render(
      <InsertImageModal
        chapterTitle="Chapter One"
        onClose={() => {}}
        onInsert={onInsert}
        onReplace={onReplace}
        existing={{
          token: { imageId: 'img_edit1', altText: 'Old alt', caption: 'Old cap', alignment: 'left' },
          index: 0,
        }}
      />,
    );

    const altInput = screen.getByLabelText(/Alt Text/i) as HTMLInputElement;
    const captionInput = screen.getByLabelText(/Caption/i) as HTMLInputElement;
    expect(altInput.value).toBe('Old alt');
    expect(captionInput.value).toBe('Old cap');
    expect(screen.getByRole('button', { name: 'LEFT' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => {
      expect(screen.getByRole('img')).toBeInTheDocument();
    });

    await user.clear(altInput);
    await user.type(altInput, 'New alt');

    await user.click(screen.getByRole('button', { name: 'Edit image' }));

    await waitFor(() => {
      expect(onReplace).toHaveBeenCalledTimes(1);
    });
    const [newToken, oldImageId] = onReplace.mock.calls[0]!;
    expect(newToken).toMatch(/^!\[New alt\]\(image:img_edit1 "Old cap"\)\{align=left\}$/);
    expect(oldImageId).toBe('img_edit1');
    expect(saveSpy).not.toHaveBeenCalled();
    const stillThere = await getImageRecord('img_edit1');
    expect(stillThere).not.toBeNull();
  });

  it('edit mode with new file saves new record and returns new id', async () => {
    await saveImageRecord(makeRecord({ id: 'img_edit1', mimeType: 'image/png', fileName: 'edit.png' }));
    const onInsert = vi.fn();
    const onReplace = vi.fn();
    const user = userEvent.setup();
    render(
      <InsertImageModal
        chapterTitle="Chapter One"
        onClose={() => {}}
        onInsert={onInsert}
        onReplace={onReplace}
        existing={{
          token: { imageId: 'img_edit1', altText: 'Old alt', alignment: 'center' },
          index: 0,
        }}
      />,
    );

    const file = new File([new Uint8Array([1, 2, 3])], 'replacement.jpg', { type: 'image/jpeg' });
    const fileInput = screen.getByTestId('insert-image-file-input') as HTMLInputElement;
    await user.upload(fileInput, file);

    await waitFor(() => expect(screen.getByTestId('optimize-readout')).toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Edit image' }));

    await waitFor(() => {
      expect(onReplace).toHaveBeenCalledTimes(1);
    });
    const [newToken, oldImageId] = onReplace.mock.calls[0]!;
    expect(oldImageId).toBe('img_edit1');
    const newId = newToken.match(/image:(img_[A-Za-z0-9_]+)/)![1]!;
    expect(newId).not.toBe('img_edit1');

    const newRecord = await getImageRecord(newId);
    expect(newRecord).not.toBeNull();
    expect(newRecord!.fileName).toBe('replacement.jpg');

    const oldRecord = await getImageRecord('img_edit1');
    expect(oldRecord).not.toBeNull();
  });

  it('edit mode replace failure unlocks the modal instead of sticking on Saving…', async () => {
    await saveImageRecord(makeRecord({ id: 'img_edit1', mimeType: 'image/png', fileName: 'edit.png' }));
    const onInsert = vi.fn();
    const onReplace = vi.fn().mockResolvedValue(false);
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <InsertImageModal
        chapterTitle="Chapter One"
        onClose={onClose}
        onInsert={onInsert}
        onReplace={onReplace}
        existing={{
          token: { imageId: 'img_edit1', altText: 'Old alt', caption: 'Old cap', alignment: 'left' as const },
          index: 0,
        }}
      />,
    );

    await user.clear(screen.getByLabelText(/Alt Text/i));
    await user.type(screen.getByLabelText(/Alt Text/i), 'New alt');
    await user.click(screen.getByRole('button', { name: 'Edit image' }));

    await waitFor(() => expect(screen.getByText(/Could not replace that image/)).toBeTruthy());
    // Unlocked: the confirm button is back to "Edit image" and enabled, and
    // Escape closes the modal — both were disabled while isSaving stayed true.
    expect(screen.getByRole('button', { name: 'Edit image' })).toBeEnabled();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('edit mode with new file deletes the new record when replace fails', async () => {
    await saveImageRecord(makeRecord({ id: 'img_edit1', mimeType: 'image/png', fileName: 'edit.png' }));
    const onInsert = vi.fn();
    const onReplace = vi.fn().mockResolvedValue(false);
    const user = userEvent.setup();
    render(
      <InsertImageModal
        chapterTitle="Chapter One"
        onClose={() => {}}
        onInsert={onInsert}
        onReplace={onReplace}
        existing={{
          token: { imageId: 'img_edit1', altText: 'Old alt', caption: 'Old cap', alignment: 'left' as const },
          index: 0,
        }}
      />,
    );

    const file = new File([new Uint8Array([1, 2, 3])], 'replacement.jpg', { type: 'image/jpeg' });
    const fileInput = screen.getByTestId('insert-image-file-input') as HTMLInputElement;
    await user.upload(fileInput, file);

    await waitFor(() => expect(screen.getByTestId('optimize-readout')).toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Edit image' }));

    await waitFor(() => {
      expect(onReplace).toHaveBeenCalledTimes(1);
    });
    const [newToken] = onReplace.mock.calls[0]!;
    const newId = (newToken as string).match(/image:(img_[A-Za-z0-9_]+)/)![1]!;
    expect(newId).not.toBe('img_edit1');
    await waitFor(() => expect(screen.getByText(/Could not replace that image/)).toBeTruthy());
    // The new record is referenced by nothing, so the failed replace must
    // not leave it orphaned in storage; the old record is untouched.
    expect(await getImageRecord(newId)).toBeNull();
    expect(await getImageRecord('img_edit1')).not.toBeNull();
  });
});

describe('EPUB export: image bundling (Phase 4.2)', () => {
  const FONTS_DIR = join(process.cwd(), 'public', 'fonts');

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

  function makeEpubState(
    chapters: { id: string; title: string; content: string; order: number }[],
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

  async function epubZip(state: AppState): Promise<JSZip> {
    const blob = await buildEpub(state);
    // jsdom's Blob has no arrayBuffer(); read it with a FileReader instead.
    const ab = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(blob);
    });
    return JSZip.loadAsync(ab);
  }

  it('bundles a referenced image exactly once even when two chapters use it (edge case 5: dedup)', async () => {
    await resetMediaDatabase();
    const id = 'img_epub_shared';
    await saveImageRecord(makeRecord({ id, mimeType: 'image/png', fileName: 'shared.png' }));
    const token = `![Shared](image:${id}){align=center}`;
    const zip = await epubZip(
      makeEpubState([
        { id: 'c1', title: 'One', content: `First body\n\n${token}\n\nMore text`, order: 0 },
        { id: 'c2', title: 'Two', content: `Second body\n\n${token}`, order: 1 },
      ]),
    );
    const imageFiles = Object.keys(zip.files).filter(
      (n) => n.startsWith('OEBPS/images/') && !zip.files[n]!.dir,
    );
    expect(imageFiles).toEqual([`OEBPS/images/${id}.png`]);
    const opf = await zip.file('OEBPS/content.opf')?.async('string');
    expect(opf).toBeTruthy();
    expect(opf!.match(/id="img-img_epub_shared"/g)?.length).toBe(1);
    const ch1 = await zip.file('OEBPS/chapter-1.xhtml')?.async('string');
    const ch2 = await zip.file('OEBPS/chapter-2.xhtml')?.async('string');
    expect(ch1).toContain(`images/${id}.png`);
    expect(ch2).toContain(`images/${id}.png`);
  });

  it('excludes unreferenced (orphan) images from the EPUB entirely', async () => {
    await resetMediaDatabase();
    await saveImageRecord(makeRecord({ id: 'img_epub_orphan', mimeType: 'image/png' }));
    const zip = await epubZip(
      makeEpubState([{ id: 'c1', title: 'One', content: 'Plain body, no images.', order: 0 }]),
    );
    expect(Object.keys(zip.files).filter((n) => n.startsWith('OEBPS/images/'))).toEqual([]);
    const opf = await zip.file('OEBPS/content.opf')?.async('string');
    expect(opf).not.toContain('img_epub_orphan');
  });

  it('renders a placeholder for a missing image instead of failing the export (edge case 6)', async () => {
    await resetMediaDatabase();
    const zip = await epubZip(
      makeEpubState([
        { id: 'c1', title: 'One', content: 'Body\n\n![Gone](image:img_epub_missing){align=center}', order: 0 },
      ]),
    );
    const ch1 = await zip.file('OEBPS/chapter-1.xhtml')?.async('string');
    expect(ch1).toContain('image-missing');
    expect(ch1).toContain('Gone');
    const opf = await zip.file('OEBPS/content.opf')?.async('string');
    expect(opf).not.toContain('img_epub_missing');
  });

  it('renders the scene-break image ornament when set, and falls back to text when its record is missing', async () => {
    await resetMediaDatabase();
    const id = 'img_epub_orn';
    await saveImageRecord(makeRecord({ id, mimeType: 'image/png', fileName: 'orn.png' }));
    const withOrn = await epubZip(
      makeEpubState(
        [{ id: 'c1', title: 'One', content: 'Body\n\n* * *\n\nMore body', order: 0 }],
        { sceneBreakType: 'image', sceneBreakImageId: id },
      ),
    );
    const chWith = await withOrn.file('OEBPS/chapter-1.xhtml')?.async('string');
    expect(chWith).toContain('fig-scene');
    expect(chWith).toContain(`images/${id}.png`);

    await resetMediaDatabase();
    const withoutOrn = await epubZip(
      makeEpubState(
        [{ id: 'c1', title: 'One', content: 'Body\n\n* * *\n\nMore body', order: 0 }],
        { sceneBreakType: 'image', sceneBreakImageId: 'img_epub_gone' },
      ),
    );
    const chWithout = await withoutOrn.file('OEBPS/chapter-1.xhtml')?.async('string');
    expect(chWithout).not.toContain('fig-scene');
    expect(chWithout).toContain('scene-break');
  });

  it('does NOT bundle the scene-break ornament when no chapter has a scene break (fix 5)', async () => {
    await resetMediaDatabase();
    const id = 'img_epub_orn_unused';
    await saveImageRecord(makeRecord({ id, mimeType: 'image/png', fileName: 'orn.png' }));
    const zip = await epubZip(
      makeEpubState(
        [{ id: 'c1', title: 'One', content: 'Plain body, no scene breaks here.', order: 0 }],
        { sceneBreakType: 'image', sceneBreakImageId: id },
      ),
    );
    const opf = await zip.file('OEBPS/content.opf')?.async('string');
    expect(opf).not.toContain(id);
    expect(zip.file(`OEBPS/images/${id}.png`)).toBeNull();
    const ch1 = await zip.file('OEBPS/chapter-1.xhtml')?.async('string');
    expect(ch1).not.toContain('fig-scene');
  });

  it('gives the scene-break ornament an empty alt (decorative, not read aloud) (fix 5)', async () => {
    await resetMediaDatabase();
    const id = 'img_epub_orn';
    await saveImageRecord(makeRecord({ id, mimeType: 'image/png', fileName: 'orn.png' }));
    const zip = await epubZip(
      makeEpubState(
        [{ id: 'c1', title: 'One', content: 'Body\n\n* * *\n\nMore body', order: 0 }],
        { sceneBreakType: 'image', sceneBreakImageId: id },
      ),
    );
    const ch1 = await zip.file('OEBPS/chapter-1.xhtml')?.async('string');
    expect(ch1).toContain('fig-scene');
    expect(ch1).toContain('alt=""');
    expect(ch1).not.toContain('Scene break ornament');
  });

  it('writes the figure and image-missing CSS into the EPUB stylesheet', async () => {
    await resetMediaDatabase();
    const zip = await epubZip(
      makeEpubState([{ id: 'c1', title: 'One', content: 'Plain body.', order: 0 }]),
    );
    const css = await zip.file('OEBPS/style.css')?.async('string');
    expect(css).toContain('figure.fig-center');
    expect(css).toContain('figure.fig-scene');
    expect(css).toContain('.image-missing');
  });

  it('renders an own-line token with no blank lines around it as a figure (Item 2)', async () => {
    await resetMediaDatabase();
    const id = 'img_epub_ownline';
    await saveImageRecord(makeRecord({ id, mimeType: 'image/png', fileName: 'own.png' }));
    const zip = await epubZip(
      makeEpubState([
        {
          id: 'c1',
          title: 'One',
          content: `First body\n![Own line](image:${id}){align=center}\nMore text`,
          order: 0,
        },
      ]),
    );
    const ch = await zip.file('OEBPS/chapter-1.xhtml')?.async('string');
    expect(ch).toContain('<figure');
    expect(ch).toContain(`images/${id}.png`);
    expect(ch).not.toContain('![Own line]');
  });
});

describe('ChapterImageFigure (Phase 4.1)', () => {
  it('renders the stored image once its URL resolves', async () => {
    await resetMediaDatabase();
    await saveImageRecord(makeRecord({ id: 'img_fig', mimeType: 'image/png', fileName: 'fig.png' }));
    render(
      <ChapterImageFigure
        token={{ imageId: 'img_fig', altText: 'A figure', alignment: 'center' }}
      />,
    );
    const img = await screen.findByAltText('A figure');
    expect(img.getAttribute('src')).toMatch(/^blob:/);
    cleanup();
  });

  it('shows the alt text as a placeholder when the image record is missing', async () => {
    await resetMediaDatabase();
    render(
      <ChapterImageFigure
        token={{ imageId: 'img_fig_gone', altText: 'Missing figure', alignment: 'center' }}
      />,
    );
    await waitFor(() => expect(screen.getByText('Missing figure')).toBeTruthy());
    expect(screen.queryByRole('img')).toBeNull();
    cleanup();
  });
});

describe('PDF export: inline images in renderStyledParagraphs (Phase 4.3)', () => {
  type FakeDoc = Parameters<typeof renderStyledParagraphs>[0];
  type FakeOpts = Parameters<typeof renderStyledParagraphs>[2];
  type ImgCall = { format: string; x: number; y: number; w: number; h: number };
  type TextCall = { str: string; x: number; y: number };

  function makeFakeDoc() {
    const images: ImgCall[] = [];
    const texts: TextCall[] = [];
    const rects: { x: number; y: number; w: number; h: number }[] = [];
    const events: string[] = [];
    const doc = {
      setFont(_family: string, _style: string): void {},
      setFontSize(_size: number): void {},
      getTextWidth(text: string): number { return text.length * 6; },
      getTextDimensions(text: string): { w: number; h: number } {
        return { w: text.length * 6, h: 12 };
      },
      text(str: string, x: number, y: number, _opts?: unknown): void {
        texts.push({ str, x, y });
        events.push('text');
      },
      textWithLink(str: string, x: number, y: number, _opts?: unknown): void {
        texts.push({ str, x, y });
        events.push('text');
      },
      // Same monospace model as getTextWidth (6 units/char): word-wrap to maxWidth.
      splitTextToSize(text: string, maxWidth: number): string[] {
        const maxChars = Math.max(1, Math.floor(maxWidth / 6));
        const lines: string[] = [];
        let cur = '';
        for (const word of text.split(/\s+/)) {
          if (word === '') continue;
          if (cur === '') {
            cur = word;
          } else if (cur.length + 1 + word.length <= maxChars) {
            cur += ' ' + word;
          } else {
            lines.push(cur);
            cur = word;
          }
        }
        if (cur !== '' || lines.length === 0) lines.push(cur);
        return lines;
      },
      addImage(_dataUrl: string, format: string, x: number, y: number, w: number, h: number): void {
        images.push({ format, x, y, w, h });
        events.push('addImage');
      },
      rect(x: number, y: number, w: number, h: number): void {
        rects.push({ x, y, w, h });
      },
    };
    return { doc: doc as unknown as FakeDoc, images, texts, rects, events };
  }

  function makeOpts(
    overrides: Partial<FakeOpts> = {},
  ): { opts: FakeOpts; pageCalls: string[]; events: string[] } {
    const pageCalls: string[] = [];
    const events: string[] = [];
    const opts: FakeOpts = {
      x: 0,
      y: 0,
      maxWidth: 400,
      lineHeight: 12,
      pageH: 1000,
      margin: 50,
      bodyFont: 'Test',
      bodySize: 10,
      dropCaps: false,
      firstLineSmallCaps: false,
      paragraphIndent: false,
      sceneBreakOrnament: '***',
      finishPage: () => { pageCalls.push('finish'); events.push('finish'); },
      newPage: () => { pageCalls.push('new'); events.push('new'); },
      ...overrides,
    };
    return { opts, pageCalls, events };
  }

  const img = (widthPt: number, heightPt: number, format: 'JPEG' | 'PNG' = 'JPEG'): ResolvedPdfImage => ({
    dataUrl: 'data:image/jpeg;base64,AAAA',
    format,
    widthPt,
    heightPt,
  });

  it('breaks to a new page BEFORE drawing an image near the bottom (edge case 4a)', () => {
    const fake = makeFakeDoc();
    const { opts, events } = makeOpts({
      y: 800,
      images: new Map([['img_pdf_bottom', img(400, 200)]]),
    });
    const endY = renderStyledParagraphs(
      fake.doc,
      '![Bottom](image:img_pdf_bottom){align=center}',
      opts,
    );
    // center: imgW = min(400*0.8, 400) = 320, imgH = 160, totalH = 172;
    // 800 + 172 = 972 > 1000 - 50, so newPage must fire; the draw landing at
    // y == margin (50) proves the break happened BEFORE the draw.
    expect(events.indexOf('new')).toBeGreaterThan(-1);
    expect(fake.images).toHaveLength(1);
    expect(fake.images[0]!.y).toBe(50); // top of the next page (margin)
    expect(fake.images[0]!.w).toBe(320);
    expect(fake.images[0]!.h).toBe(160);
    expect(endY).toBe(50 + 172);
  });

  it('clamps an enormous portrait image to printable height, keeping its ratio (edge case 4b)', () => {
    const fake = makeFakeDoc();
    const { opts } = makeOpts({
      images: new Map([['img_pdf_tall', img(300, 2000)]]),
    });
    renderStyledParagraphs(
      fake.doc,
      '![Tall](image:img_pdf_tall){align=full}',
      opts,
    );
    expect(fake.images).toHaveLength(1);
    // maxH = 1000 - 2*50 - 20 = 880; width scales proportionally: 880 / (2000/300) = 132.
    expect(fake.images[0]!.h).toBe(880);
    expect(fake.images[0]!.w).toBeCloseTo(132, 5);
    expect(fake.images[0]!.w / fake.images[0]!.h).toBeCloseTo(300 / 2000, 5);
  });

  it('draws a placeholder with alt text and never throws for a missing image (edge case 6)', () => {
    const fake = makeFakeDoc();
    const { opts } = makeOpts({
      images: new Map([['img_pdf_gone', null]]),
    });
    let endY = -1;
    expect(() => {
      endY = renderStyledParagraphs(
        fake.doc,
        '![Gone figure](image:img_pdf_gone){align=center}',
        opts,
      );
    }).not.toThrow();
    expect(fake.images).toHaveLength(0);
    expect(fake.rects).toHaveLength(1);
    expect(fake.texts.some((t) => t.str === 'Gone figure')).toBe(true);
    expect(endY).toBe(48 + 12); // placeholder 48pt + 12pt gap
  });

  it('renders the caption centered below the image', () => {
    const fake = makeFakeDoc();
    const { opts } = makeOpts({
      images: new Map([['img_pdf_cap', img(400, 200)]]),
    });
    renderStyledParagraphs(
      fake.doc,
      '![With caption](image:img_pdf_cap "A river at dawn"){align=center}',
      opts,
    );
    expect(fake.images).toHaveLength(1);
    const caption = fake.texts.find((t) => t.str === 'A river at dawn');
    expect(caption).toBeDefined();
    expect(caption!.y).toBeGreaterThan(fake.images[0]!.y + fake.images[0]!.h);
    expect(caption!.x).toBe(200); // centered on maxWidth 400
  });

  it('wraps a long caption to the text width and caps it at 3 lines', () => {
    const fake = makeFakeDoc();
    const { opts } = makeOpts({
      images: new Map([['img_pdf_longcap', img(400, 200)]]),
    });
    const longCaption =
      'A very long caption that keeps going on and on about the river at dawn ' +
      'with the mist and the birds and the light and everything else in the scene ' +
      'and then it keeps going further still past the hills and the far fields ' +
      'until there is nothing left to say about the morning at all';
    renderStyledParagraphs(
      fake.doc,
      `![Long caption](image:img_pdf_longcap "${longCaption}"){align=center}`,
      opts,
    );
    expect(fake.images).toHaveLength(1);
    const captionCalls = fake.texts.filter((t) => t.str !== 'Long caption');
    expect(captionCalls.length).toBeGreaterThan(1);
    expect(captionCalls.length).toBeLessThanOrEqual(3);
    // No caption line runs past the text width (400 units at 6/char = 66 chars).
    for (const call of captionCalls) {
      expect(call.str.length).toBeLessThanOrEqual(66);
    }
    expect(captionCalls[captionCalls.length - 1]!.str.endsWith('…')).toBe(true);
  });

  it('sizes images per alignment: center 80% or natural, full 100%, left/right 45%', () => {
    const cases: { align: string; expectedW: number; expectedX: number }[] = [
      { align: 'center', expectedW: 320, expectedX: 40 },
      { align: 'full', expectedW: 400, expectedX: 0 },
      { align: 'left', expectedW: 180, expectedX: 0 },
      { align: 'right', expectedW: 180, expectedX: 220 },
    ];
    for (const c of cases) {
      const fake = makeFakeDoc();
      const { opts } = makeOpts({
        images: new Map([['img_pdf_al', img(600, 300)]]),
      });
      renderStyledParagraphs(
        fake.doc,
        `![Aligned](image:img_pdf_al){align=${c.align}}`,
        opts,
      );
      expect(fake.images).toHaveLength(1);
      expect(fake.images[0]!.w).toBe(c.expectedW);
      expect(fake.images[0]!.x).toBe(c.expectedX);
      expect(fake.images[0]!.h).toBe(c.expectedW * 0.5);
    }
  });

  it('draws the scene-break image ornament when resolved, and falls back to text when missing', () => {
    const withImg = makeFakeDoc();
    const { opts } = makeOpts({
      images: new Map([['img_pdf_orn', img(200, 100)]]),
      sceneBreakImageId: 'img_pdf_orn',
    });
    renderStyledParagraphs(withImg.doc, 'Body\n\n* * *\n\nMore body', opts);
    expect(withImg.images).toHaveLength(1);
    expect(withImg.images[0]!.w).toBeLessThanOrEqual(160);

    const missing = makeFakeDoc();
    const { opts: opts2 } = makeOpts({
      images: new Map([['img_pdf_orn', null]]),
      sceneBreakImageId: 'img_pdf_orn',
    });
    renderStyledParagraphs(missing.doc, 'Body\n\n* * *\n\nMore body', opts2);
    expect(missing.images).toHaveLength(0);
    expect(missing.texts.some((t) => t.str === '***')).toBe(true);
  });

  it('reserves caption height when clamping a tall image, so image + caption stay inside the margins (fix 4, item 8)', () => {
    const fake = makeFakeDoc();
    const { opts, events } = makeOpts({
      y: 100,
      images: new Map([['img_pdf_tallcap', img(300, 2000)]]),
    });
    const twoLineCaption =
      'A very long caption that certainly wraps onto a second line because it is far too long';
    const endY = renderStyledParagraphs(
      fake.doc,
      `![Tall](image:img_pdf_tallcap "${twoLineCaption}"){align=full}`,
      opts,
    );
    // Caption wraps to 2 lines: captionH = 2*8*1.5 + 8 = 32, reserve = 44;
    // maxH = 1000 - 2*50 - 20 - 44 = 836, so totalH = 836 + 32 + 12 = 880.
    // y=100 + 880 = 980 > 950, so a page break fires BEFORE the draw.
    expect(events.indexOf('new')).toBeGreaterThan(-1);
    expect(fake.images).toHaveLength(1);
    expect(fake.images[0]!.y).toBe(50);
    expect(fake.images[0]!.h).toBe(836);
    expect(endY).toBe(50 + 880);
    expect(endY).toBeLessThanOrEqual(1000 - 50);
    const captionCalls = fake.texts.filter((t) => !t.str.startsWith('Tall'));
    expect(captionCalls).toHaveLength(2);
    for (const call of captionCalls) {
      expect(call.y).toBeLessThanOrEqual(1000 - 50);
    }
  });

  it('centers captions under left/right images, not under the page (fix 4, nice-to-have)', () => {
    for (const c of [
      { align: 'left', expectedCenterX: 90 },
      { align: 'right', expectedCenterX: 310 },
    ] as const) {
      const fake = makeFakeDoc();
      const { opts } = makeOpts({
        images: new Map([['img_pdf_capalign', img(400, 200)]]),
      });
      renderStyledParagraphs(
        fake.doc,
        `![With caption](image:img_pdf_capalign "A river at dawn"){align=${c.align}}`,
        opts,
      );
      const caption = fake.texts.find((t) => t.str === 'A river at dawn');
      expect(caption).toBeDefined();
      // left: imgW = 180 at x=0 -> center 90; right: imgW = 180 at x=220 -> center 310.
      expect(caption!.x).toBe(c.expectedCenterX);
    }
  });

  it('wraps long alt text inside the placeholder box instead of running off the page (fix 4, nice-to-have)', () => {
    const fake = makeFakeDoc();
    const { opts } = makeOpts({
      images: new Map([['img_pdf_longalt', null]]),
    });
    const longAlt =
      'A painstakingly detailed hand-drawn map of the entire valley showing every ' +
      'village and river and road and forest path and mountain pass in full colour ' +
      'with a legend and a compass rose and a scale bar and notes in the margins';
    renderStyledParagraphs(
      fake.doc,
      `![${longAlt}](image:img_pdf_longalt){align=center}`,
      opts,
    );
    expect(fake.images).toHaveLength(0);
    expect(fake.rects).toHaveLength(1);
    expect(fake.texts.length).toBeGreaterThan(1);
    // No alt line runs past the text width (400 units at 6/char = 66 chars).
    for (const call of fake.texts) {
      expect(call.str.length).toBeLessThanOrEqual(67);
    }
  });
});

describe('Backup / restore: images in .dovepress files (Phase 5)', () => {
  function makeBackupState(): AppState {
    return {
      chapters: [
        {
          id: 'c1',
          title: 'One',
          content: 'Body\n\n![Chapter image](image:img_bk_ch){align=center}',
          order: 0,
        },
      ],
      cover: { imageId: 'img_bk_cover', fileName: 'cover.jpg', width: 800, height: 1200 },
      themes: [
        {
          ...DEFAULT_THEMES[0]!,
          sceneBreakType: 'image',
          sceneBreakImageId: 'img_bk_orn',
        },
      ],
      activeThemeId: DEFAULT_THEMES[0]!.id,
      frontMatter: { title: 'T' },
    } as unknown as AppState;
  }

  it('round-trips referenced images (chapter + cover + ornament) and excludes orphans', async () => {
    await resetMediaDatabase();
    await saveImageRecord(makeRecord({ id: 'img_bk_ch', mimeType: 'image/png' }));
    await saveImageRecord(makeRecord({ id: 'img_bk_cover', mimeType: 'image/jpeg' }));
    await saveImageRecord(makeRecord({ id: 'img_bk_orn', mimeType: 'image/png' }));
    await saveImageRecord(makeRecord({ id: 'img_bk_orphan', mimeType: 'image/png' }));

    const json = await serializeProjectBackupWithFonts(makeBackupState());
    const envelope = parseProjectBackupFile(json);
    const ids = (envelope.images ?? []).map((i) => i.id).sort();
    expect(ids).toEqual(['img_bk_ch', 'img_bk_cover', 'img_bk_orn']);
    const chapterEntry = envelope.images!.find((i) => i.id === 'img_bk_ch')!;
    expect(chapterEntry.fileName).toBe('photo.jpg');
    expect(chapterEntry.mimeType).toBe('image/png');

    // Wipe the store, restore from the envelope, bytes must match exactly.
    await resetMediaDatabase();
    expect(await getImageRecord('img_bk_ch')).toBeNull();
    await restoreImagesFromBackup(envelope.images!);
    const restored = await getImageRecord('img_bk_ch');
    expect(restored).not.toBeNull();
    expect(new Uint8Array(restored!.data)).toEqual(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
    expect(await getImageRecord('img_bk_cover')).not.toBeNull();
    expect(await getImageRecord('img_bk_orn')).not.toBeNull();
    expect(await getImageRecord('img_bk_orphan')).toBeNull();
  });

  it('skips a corrupt image entry and restores the rest (never fails the restore)', async () => {
    await resetMediaDatabase();
    await restoreImagesFromBackup([
      {
        id: 'img_bk_good',
        fileName: 'good.png',
        mimeType: 'image/png',
        width: 10,
        height: 10,
        base64: btoa(String.fromCharCode(1, 2, 3, 4)),
      },
      {
        id: 'img_bk_bad',
        fileName: 'bad.png',
        mimeType: 'image/png',
        width: 10,
        height: 10,
        base64: '!!!not-base64!!!',
      },
      // Bad shape: no base64 at all.
      { id: 'img_bk_shape', fileName: 'shape.png', mimeType: 'image/png', width: 10, height: 10 } as never,
    ]);
    const good = await getImageRecord('img_bk_good');
    expect(good).not.toBeNull();
    expect(new Uint8Array(good!.data)).toEqual(new Uint8Array([1, 2, 3, 4]));
    expect(await getImageRecord('img_bk_bad')).toBeNull();
    expect(await getImageRecord('img_bk_shape')).toBeNull();
  });

  it('parses an old backup with no images key, unchanged', () => {
    const old = JSON.stringify({
      formatVersion: 1,
      appName: 'DovePress',
      exportedAt: 0,
      state: { chapters: [], themes: [], frontMatter: {} },
    });
    const envelope = parseProjectBackupFile(old);
    expect(envelope.images).toBeUndefined();
  });
});

// ─── Push 2 fix round (Opus review #1): native-branch + migration read-back tests ───
describe('native (iPhone) storage branch (Capacitor Filesystem)', () => {
  let fakeFiles: Map<string, string>;

  beforeEach(() => {
    vi.resetModules();
    fakeFiles = new Map();

    vi.doMock('@capacitor/core', () => ({
      Capacitor: {
        isNativePlatform: () => true,
      },
    }));

    vi.doMock('@capacitor/filesystem', () => {
      const Directory = { Documents: 'DOCUMENTS' };
      const Encoding = { UTF8: 'utf8' };
      return {
        Directory,
        Encoding,
        Filesystem: {
          async mkdir() {
            // Directories are implicit in this in-memory fake.
          },
          async writeFile({ path, data }: { path: string; data: string }) {
            fakeFiles.set(path, data);
          },
          async readFile({ path }: { path: string }) {
            if (!fakeFiles.has(path)) {
              throw new Error(`File does not exist: ${path}`);
            }
            return { data: fakeFiles.get(path) };
          },
          async deleteFile({ path }: { path: string }) {
            if (!fakeFiles.has(path)) {
              throw new Error(`File does not exist: ${path}`);
            }
            fakeFiles.delete(path);
          },
          async readdir({ path }: { path: string }) {
            const prefix = `${path}/`;
            const files = Array.from(fakeFiles.keys())
              .filter((p) => p.startsWith(prefix))
              .map((p) => p.slice(prefix.length));
            return { files };
          },
        },
      };
    });
  });

  afterEach(() => {
    vi.doUnmock('@capacitor/core');
    vi.doUnmock('@capacitor/filesystem');
    vi.resetModules();
  });

  it('round-trips bytes exactly through the native branch, lists, and deletes both files', async () => {
    const { saveImageRecord, getImageRecord, getImageBlob, listAllImageMetadata, deleteImageRecord } =
      await import('../dovepress/imageStorage');

    const bytes = new Uint8Array([10, 20, 30, 40, 50]);
    await saveImageRecord({
      id: 'img_iphone_1',
      fileName: 'photo.png',
      mimeType: 'image/png' as const,
      width: 4,
      height: 4,
      byteLength: bytes.byteLength,
      aspectRatio: 1,
      addedAt: Date.now(),
      data: bytes.buffer,
    });

    const read = await getImageRecord('img_iphone_1');
    expect(read).not.toBeNull();
    expect(new Uint8Array(read!.data)).toEqual(bytes);
    expect(read!.fileName).toBe('photo.png');

    const blob = await getImageBlob('img_iphone_1');
    expect(blob?.type).toBe('image/png');

    const listed = await listAllImageMetadata();
    expect(listed.some((m) => m.id === 'img_iphone_1')).toBe(true);

    await deleteImageRecord('img_iphone_1');
    expect(await getImageRecord('img_iphone_1')).toBeNull();
    expect(fakeFiles.has('dovepress_media/img_iphone_1.bin')).toBe(false);
    expect(fakeFiles.has('dovepress_media/img_iphone_1.json')).toBe(false);
  });

  it('returns null (not a crash) when the .json sidecar is missing for an existing .bin', async () => {
    const { saveImageRecord, getImageRecord } = await import('../dovepress/imageStorage');

    const bytes = new Uint8Array([1, 2, 3]);
    await saveImageRecord({
      id: 'img_iphone_orphan',
      fileName: 'orphan.jpg',
      mimeType: 'image/jpeg' as const,
      width: 2,
      height: 2,
      byteLength: bytes.byteLength,
      aspectRatio: 1,
      addedAt: Date.now(),
      data: bytes.buffer,
    });

    fakeFiles.delete('dovepress_media/img_iphone_orphan.json');

    await expect(getImageRecord('img_iphone_orphan')).resolves.toBeNull();
  });
});

describe('cover migration read-back verification', () => {
  it('verifies a migrated cover whose stored bytes match (happy path)', async () => {
    const { saveImageRecord } = await import('../dovepress/imageStorage');
    const { verifyStoredCover } = await import('../dovepress/coverMigration');

    const bytes = new Uint8Array([9, 8, 7, 6, 5]);
    await saveImageRecord({
      id: 'img_verify_ok',
      fileName: 'ok.png',
      mimeType: 'image/png' as const,
      width: 5,
      height: 5,
      byteLength: bytes.byteLength,
      aspectRatio: 1,
      addedAt: Date.now(),
      data: bytes.buffer,
    });

    await expect(verifyStoredCover('img_verify_ok', bytes.byteLength, 'image/png')).resolves.toBe(true);
  });

  it('fails verification when the stored record no longer matches the expected byte length', async () => {
    const { saveImageRecord } = await import('../dovepress/imageStorage');
    const { verifyStoredCover } = await import('../dovepress/coverMigration');

    const original = new Uint8Array([1, 2, 3, 4, 5, 6]);
    await saveImageRecord({
      id: 'img_verify_tampered',
      fileName: 'tampered.png',
      mimeType: 'image/png' as const,
      width: 6,
      height: 6,
      byteLength: original.byteLength,
      aspectRatio: 1,
      addedAt: Date.now(),
      data: original.buffer,
    });

    // Simulate on-disk corruption/truncation through the real storage API
    // (not an internal mock): re-save the SAME id with fewer bytes, as a
    // damaged write might leave behind.
    const truncated = new Uint8Array([1, 2]);
    await saveImageRecord({
      id: 'img_verify_tampered',
      fileName: 'tampered.png',
      mimeType: 'image/png' as const,
      width: 6,
      height: 6,
      byteLength: truncated.byteLength,
      aspectRatio: 1,
      addedAt: Date.now(),
      data: truncated.buffer,
    });

    await expect(verifyStoredCover('img_verify_tampered', original.byteLength, 'image/png')).resolves.toBe(false);
  });

  it('fails verification when the record is missing entirely', async () => {
    const { verifyStoredCover } = await import('../dovepress/coverMigration');
    await expect(verifyStoredCover('img_verify_missing', 10)).resolves.toBe(false);
  });

  it('migrates a legacy cover end-to-end and the stored binary verifies correctly', async () => {
    const { migrateLegacyCover } = await import('../dovepress/coverMigration');
    const { getImageRecord } = await import('../dovepress/imageStorage');

    const dataUrl = 'data:image/png;base64,AAECAwQF';
    const cover = { fileName: 'legacy.png', width: 100, height: 50, dataUrl } as unknown as Parameters<
      typeof migrateLegacyCover
    >[0];

    const result = await migrateLegacyCover(cover, dataUrl);
    expect(result.status).toBe('migrated');
    expect(result.imageId).toBeDefined();

    const stored = await getImageRecord(result.imageId!);
    expect(stored).not.toBeNull();
    expect(stored!.mimeType).toBe('image/png');
  });
});

describe('ERR_IMAGE_MIGRATION_FAILED', () => {
  it('names the file and the reason in its code and message', async () => {
    const { ERR_IMAGE_MIGRATION_FAILED } = await import('../dovepress/errors');
    const err = ERR_IMAGE_MIGRATION_FAILED('cover.png', 'the migration timed out');
    expect(err.code).toBe('ERR_IMAGE_MIGRATION_FAILED');
    expect(err.message).toContain('cover.png');
    expect(err.message).toContain('the migration timed out');
  });
});

describe('splitContentBlocks / own-line tokens with no blank line (Item 2)', () => {
  it('extractInlineImageTokens finds a token directly under a text line, no blank line', () => {
    const content = 'Some prose here.\n![One](image:img_a){align=left}\nMore prose after.';
    const tokens = extractInlineImageTokens(content);
    expect(tokens.map((t) => t.imageId)).toEqual(['img_a']);
  });

  it('a token buried mid-sentence still stays plain text (no split)', () => {
    const content = 'Text before ![Two](image:img_b) text after.';
    expect(extractInlineImageTokens(content)).toEqual([]);
  });
});

describe('alt text containing ] round-trips (Item 7)', () => {
  it('round-trips alt text with a bracket and a backslash', () => {
    const token1 = { imageId: 'img_1', altText: 'Map [detail]', alignment: 'center' as const };
    const formatted1 = formatInlineImageToken(token1);
    expect(parseInlineImageToken(formatted1)).toEqual(token1);

    const token2 = { imageId: 'img_2', altText: 'A ] B \\ C', alignment: 'left' as const };
    const formatted2 = formatInlineImageToken(token2);
    expect(parseInlineImageToken(formatted2)).toEqual(token2);
  });

  it('still fails to parse an unescaped ] in alt text (no behavior change)', () => {
    expect(parseInlineImageToken('![Map [detail]](image:img_1)')).toBeNull();
  });
});

describe('Polish does not corrupt image tokens (Investigation c)', () => {
  it('leaves a captioned token line byte-identical', async () => {
    const { cleanTypographicText } = await import('../dovepress/typographyCleaner');
    const line = '![Map \\[detail\\]](image:img_1 "A \\"quoted\\" caption"){align=center}';
    const result = cleanTypographicText(line);
    expect(result.text).toBe(line);
  });

  it('still converts straight quotes to curly quotes in ordinary prose', async () => {
    const { cleanTypographicText } = await import('../dovepress/typographyCleaner');
    const result = cleanTypographicText('She said "hello" to him.');
    expect(result.text).toBe('She said “hello” to him.');
    expect(result.changes).toBeGreaterThan(0);
  });
});

describe('Backup warnings + ZIP images (Opus review #1, items 3/5/6)', () => {
  function makeWarnState(): AppState {
    return {
      chapters: [
        {
          id: 'c1',
          title: 'One',
          content: 'Body\n\n![Chapter image](image:img_bk_ch){align=center}',
          order: 0,
        },
      ],
      cover: { imageId: 'img_bk_cover', fileName: 'cover.jpg', width: 800, height: 1200 },
      themes: [
        { ...DEFAULT_THEMES[0]!, sceneBreakType: 'image', sceneBreakImageId: 'img_bk_orn' },
        {
          ...DEFAULT_THEMES[0]!,
          id: 'theme-inactive',
          sceneBreakType: 'image',
          sceneBreakImageId: 'img_bk_inactive',
        },
      ],
      activeThemeId: DEFAULT_THEMES[0]!.id,
      frontMatter: {
        title: 'T',
        customFields: [
          { id: 'cf1', label: 'Note', value: '![Matter](image:img_bk_matter){align=center}' },
        ],
      },
    } as unknown as AppState;
  }

  it('harvests matter-page images and inactive-theme ornaments', async () => {
    await resetMediaDatabase();
    for (const id of ['img_bk_ch', 'img_bk_cover', 'img_bk_orn', 'img_bk_inactive', 'img_bk_matter']) {
      await saveImageRecord(makeRecord({ id, mimeType: 'image/png' }));
    }
    const json = await serializeProjectBackupWithFonts(makeWarnState());
    const ids = (parseProjectBackupFile(json).images ?? []).map((i) => i.id).sort();
    expect(ids).toEqual(['img_bk_ch', 'img_bk_cover', 'img_bk_inactive', 'img_bk_matter', 'img_bk_orn']);
  });

  it('warns (and still downloads) when a referenced image record is missing', async () => {
    await resetMediaDatabase();
    await saveImageRecord(makeRecord({ id: 'img_bk_ch', mimeType: 'image/png' }));
    const { serializeProjectBackupWithFontsDetailed } = await import('../dovepress/backup');
    const { json, warnings } = await serializeProjectBackupWithFontsDetailed(makeWarnState());
    expect(parseProjectBackupFile(json).images?.map((i) => i.id)).toEqual(['img_bk_ch']);
    expect(warnings.some((w) => w.includes('img_bk_cover'))).toBe(true);
    expect(warnings.some((w) => w.includes('img_bk_inactive'))).toBe(true);
  });

  it('restoreImagesFromBackup counts restored vs skipped and never stops on a bad entry', async () => {
    await resetMediaDatabase();
    const result = await restoreImagesFromBackup([
      { id: 'img_ok', fileName: 'ok.png', mimeType: 'image/png', width: 10, height: 10, base64: 'AAECAwQFBgc=' },
      { id: 'img_bad', fileName: 'bad.png', mimeType: 'image/png', width: 10, height: 10, base64: '!!!not-base64!!!' },
      { id: 'img_shape', fileName: 'shape.png', mimeType: 'image/png', width: 10, height: 10 } as never,
    ]);
    expect(result).toEqual({ restored: 1, skipped: 2 });
    expect(await getImageRecord('img_ok')).not.toBeNull();
  });

  it('buildProjectZip bundles chapter images + ornament with a manifest', async () => {
    await resetMediaDatabase();
    for (const id of ['img_bk_ch', 'img_bk_orn']) {
      await saveImageRecord(makeRecord({ id, mimeType: 'image/png' }));
    }
    const blob = await buildProjectZip(makeWarnState());
    const ab = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(blob);
    });
    const zip = await JSZip.loadAsync(ab);
    const manifest = JSON.parse(await zip.file('images.json')!.async('text')) as Array<{
      id: string;
      ext: string;
    }>;
    expect(manifest.map((m) => m.id).sort()).toEqual(['img_bk_ch', 'img_bk_orn']);
    expect(zip.file('images/img_bk_ch.png')).not.toBeNull();
    expect(zip.file('images/img_bk_orn.png')).not.toBeNull();
    // Restore the bundled binaries the way OutputPanel does, and they resolve.
    await resetMediaDatabase();
    for (const entry of manifest) {
      const bytes = await zip.file(`images/${entry.id}.${entry.ext}`)!.async('uint8array');
      await saveImageRecord(
        makeRecord({ id: entry.id, mimeType: 'image/png', data: new Uint8Array(bytes).buffer }),
      );
    }
    expect(await getImageRecord('img_bk_ch')).not.toBeNull();
    expect(await getImageRecord('img_bk_orn')).not.toBeNull();
  });
});

describe('pruneUnreferencedImages (fix 5, orphan cleanup)', () => {
  function makePruneState(coverImageId: string | null): AppState {
    return {
      chapters: [
        {
          id: 'c1',
          title: 'One',
          content: 'Body\n\n![Kept](image:img_keep){align=center}',
          order: 0,
        },
      ],
      cover:
        coverImageId === null
          ? null
          : { imageId: coverImageId, fileName: 'cover.jpg', width: 800, height: 1200 },
      themes: [DEFAULT_THEMES[0]!],
      activeThemeId: DEFAULT_THEMES[0]!.id,
      frontMatter: { customFields: [] },
    } as unknown as AppState;
  }

  it('deletes only true orphans, keeps referenced images and history-only images, and counts bytes freed', async () => {
    await resetMediaDatabase();
    await saveImageRecord(makeRecord({ id: 'img_keep', mimeType: 'image/png', fileName: 'keep.png' }));
    await saveImageRecord(makeRecord({ id: 'img_orphan', mimeType: 'image/png', fileName: 'orphan.png' }));
    await saveImageRecord(makeRecord({ id: 'img_hist', mimeType: 'image/png', fileName: 'hist.png' }));
    // The history snapshot still references img_hist as its cover (the
    // undoable-removed-cover case): prune must not delete it.
    const historyState = makePruneState('img_hist');
    const result = await pruneUnreferencedImages(makePruneState(null), [historyState]);
    expect(result.deleted).toBe(1);
    expect(result.bytesFreed).toBe(8); // makeRecord default bytes [1..8]
    expect(await getImageRecord('img_orphan')).toBeNull();
    expect(await getImageRecord('img_keep')).not.toBeNull();
    expect(await getImageRecord('img_hist')).not.toBeNull();
  });

  it('keeps the current cover and reports zero deletions when nothing is orphaned', async () => {
    await resetMediaDatabase();
    await saveImageRecord(makeRecord({ id: 'img_cover_kept', mimeType: 'image/png', fileName: 'c.png' }));
    const result = await pruneUnreferencedImages(makePruneState('img_cover_kept'), []);
    expect(result.deleted).toBe(0);
    expect(result.bytesFreed).toBe(0);
    expect(await getImageRecord('img_cover_kept')).not.toBeNull();
  });

  it('keeps an image referenced only by a series shared custom field (fix round 2, item 1)', async () => {
    await resetMediaDatabase();
    await saveImageRecord(makeRecord({ id: 'img_keep', mimeType: 'image/png', fileName: 'keep.png' }));
    await saveImageRecord(makeRecord({ id: 'img_series', mimeType: 'image/png', fileName: 'series.png' }));
    await saveImageRecord(makeRecord({ id: 'img_orphan', mimeType: 'image/png', fileName: 'orphan.png' }));
    // The book belongs to a series whose SHARED front matter carries the
    // image; the book's own front matter does not mention it. Before the
    // fix the collector never looked at shared front matter, so prune
    // deleted the series image as "unused".
    const state = {
      ...makePruneState(null),
      // Full front-matter scalars: effectiveFrontMatter reads them with
      // .trim(), so a sparse { customFields: [] } would throw and the
      // merge would fall back to the book's own front matter.
      frontMatter: {
        title: 'Test Book',
        author: 'Test Author',
        penName: '',
        dedication: '',
        copyrightText: '',
        aboutAuthor: '',
        customFields: [],
      },
      series: [
        {
          id: 'series-1',
          name: 'Test Series',
          theme: DEFAULT_THEMES[0]!.id,
          dropCaps: false,
          bodyFont: 'Merriweather',
          headingFont: 'Playfair Display',
          sceneBreakOrnament: '***',
          runningHeader: false,
          runningFooter: false,
          frontMatter: {
            author: '',
            penName: '',
            copyrightText: '',
            aboutAuthor: '',
            customFields: [
              {
                id: 'cf-series',
                label: 'Series intro',
                value: 'Series intro\n\n![Logo](image:img_series){align=center}',
                placement: 'front',
              },
            ],
          },
        },
      ],
      books: [
        {
          id: 'book-1',
          title: 'Test Book',
          seriesId: 'series-1',
          seriesPosition: 1,
          themeOverride: null,
          dropCapsOverride: null,
          bodyFontOverride: null,
          headingFontOverride: null,
          sceneBreakOrnamentOverride: null,
        },
      ],
      activeBookId: 'book-1',
    } as unknown as AppState;
    const result = await pruneUnreferencedImages(state, []);
    expect(result.deleted).toBe(1);
    expect(result.bytesFreed).toBe(8); // makeRecord default bytes [1..8]
    expect(await getImageRecord('img_orphan')).toBeNull();
    expect(await getImageRecord('img_series')).not.toBeNull();
    expect(await getImageRecord('img_keep')).not.toBeNull();
  });

  it('listUnreferencedImages previews without deleting (fix round 2, item 1)', async () => {
    await resetMediaDatabase();
    await saveImageRecord(makeRecord({ id: 'img_keep', mimeType: 'image/png', fileName: 'keep.png' }));
    await saveImageRecord(makeRecord({ id: 'img_orphan', mimeType: 'image/png', fileName: 'orphan.png' }));
    const preview = await listUnreferencedImages(makePruneState(null), []);
    expect(preview.metadata.map((m) => m.id)).toEqual(['img_orphan']);
    expect(preview.bytes).toBe(8); // makeRecord default bytes [1..8]
    expect(await getImageRecord('img_orphan')).not.toBeNull();
    expect(await getImageRecord('img_keep')).not.toBeNull();
  });
});


describe('prune keeps chapter-token images (r18 item 1, test 8e)', () => {
  // Local copy: the earlier prune describe's makePruneState is scoped to
  // that describe and is not visible here.
  function makePruneStateLocal(coverImageId: string | null): AppState {
    return {
      chapters: [
        {
          id: 'c1',
          title: 'One',
          content: 'Body\n\n![Kept](image:img_keep){align=center}',
          order: 0,
        },
      ],
      cover:
        coverImageId === null
          ? null
          : { imageId: coverImageId, fileName: 'cover.jpg', width: 800, height: 1200 },
      themes: [DEFAULT_THEMES[0]!],
      activeThemeId: DEFAULT_THEMES[0]!.id,
      frontMatter: { customFields: [] },
    } as unknown as AppState;
  }

  it('insert a chapter token, run prune, the id survives listAllImageMetadata', async () => {
    await resetMediaDatabase();
    await saveImageRecord(makeRecord({ id: 'img_prune_keep', mimeType: 'image/png', fileName: 'keep.png' }));
    await saveImageRecord(makeRecord({ id: 'img_prune_orphan', mimeType: 'image/png', fileName: 'orphan.png' }));
    const state = makePruneStateLocal(null);
    state.chapters = [{ id: 'c1', title: 'One', content: 'Body\n\n![Kept](image:img_prune_keep){align=center}', order: 0 }];
    const result = await pruneUnreferencedImages(state, []);
    expect(result.deleted).toBe(1);
    const remaining = await listAllImageMetadata();
    expect(remaining.map((m) => m.id)).toEqual(['img_prune_keep']);
    expect(await getImageRecord('img_prune_keep')).not.toBeNull();
  });
  it('history-snapshot union: an image referenced only in a past snapshot survives prune', async () => {
    await resetMediaDatabase();
    await saveImageRecord(makeRecord({ id: 'img_hist_only', mimeType: 'image/png', fileName: 'hist.png' }));
    await saveImageRecord(makeRecord({ id: 'img_prune_orphan2', mimeType: 'image/png', fileName: 'orphan2.png' }));
    const historyState = makePruneStateLocal(null);
    historyState.chapters = [{ id: 'c1', title: 'One', content: 'Body\n\n![Hist](image:img_hist_only){align=center}', order: 0 }];
    const result = await pruneUnreferencedImages(makePruneStateLocal(null), [historyState]);
    expect(result.deleted).toBe(1);
    expect(await getImageRecord('img_hist_only')).not.toBeNull();
    expect(await getImageRecord('img_prune_orphan2')).toBeNull();
  });
});

describe('prune scene-break reference safety (r18 item 4)', () => {
  function makePruneStateLocal(coverImageId: string | null): AppState {
    return {
      chapters: [
        {
          id: 'c1',
          title: 'One',
          content: 'Body\n\n![Kept](image:img_keep){align=center}',
          order: 0,
        },
      ],
      cover:
        coverImageId === null
          ? null
          : { imageId: coverImageId, fileName: 'cover.jpg', width: 800, height: 1200 },
      themes: [DEFAULT_THEMES[0]!],
      activeThemeId: DEFAULT_THEMES[0]!.id,
      frontMatter: { customFields: [] },
    } as unknown as AppState;
  }

  it('prune keeps image whose sceneBreakImageId survives a type toggle', async () => {
    await resetMediaDatabase();
    await saveImageRecord(makeRecord({ id: 'img_sb_text', mimeType: 'image/png', fileName: 'sb.png' }));
    await saveImageRecord(makeRecord({ id: 'img_orphan_sb', mimeType: 'image/png', fileName: 'orphan.png' }));
    const state = makePruneStateLocal(null);
    state.themes = [
      { ...DEFAULT_THEMES[0]!, sceneBreakType: 'text', sceneBreakImageId: 'img_sb_text' },
    ] as unknown as (typeof DEFAULT_THEMES);
    const preview = await listUnreferencedImages(state, []);
    expect(preview.metadata.map((m) => m.id)).toEqual(['img_orphan_sb']);
    const result = await pruneUnreferencedImages(state, []);
    expect(result.deleted).toBe(1);
    expect(await getImageRecord('img_sb_text')).not.toBeNull();
    expect(await getImageRecord('img_orphan_sb')).toBeNull();
  });

  it('record shared with another custom theme is not deleted', async () => {
    await resetMediaDatabase();
    await saveImageRecord(makeRecord({ id: 'img_shared_sb', mimeType: 'image/png', fileName: 'shared.png' }));
    await saveImageRecord(makeRecord({ id: 'img_orphan_shared', mimeType: 'image/png', fileName: 'orphan.png' }));
    const state = makePruneStateLocal(null);
    const shared = { ...DEFAULT_THEMES[0]!, id: 'custom-a', name: 'Custom A', sceneBreakType: 'image', sceneBreakImageId: 'img_shared_sb' } as unknown as (typeof DEFAULT_THEMES)[number];
    const other = { ...DEFAULT_THEMES[0]!, id: 'custom-b', name: 'Custom B', sceneBreakType: 'text', sceneBreakImageId: 'img_shared_sb' } as unknown as (typeof DEFAULT_THEMES)[number];
    state.themes = [shared, other];
    state.activeThemeId = 'custom-a';
    const preview = await listUnreferencedImages(state, []);
    expect(preview.metadata.map((m) => m.id)).toEqual(['img_orphan_shared']);
    const result = await pruneUnreferencedImages(state, []);
    expect(result.deleted).toBe(1);
    expect(await getImageRecord('img_shared_sb')).not.toBeNull();
    expect(await getImageRecord('img_orphan_shared')).toBeNull();
  });

  it('confirm deletes only images still unreferenced at confirm time', async () => {
    await resetMediaDatabase();
    await saveImageRecord(makeRecord({ id: 'img_gain_ref', mimeType: 'image/png', fileName: 'a.png' }));
    await saveImageRecord(makeRecord({ id: 'img_stays_orphan', mimeType: 'image/png', fileName: 'b.png' }));
    const stateBefore = makePruneStateLocal(null);
    const preview = await listUnreferencedImages(stateBefore, []);
    expect(preview.metadata.map((m) => m.id).sort()).toEqual(['img_gain_ref', 'img_stays_orphan']);
    // Saved AFTER the preview: unreferenced at confirm time, but never in
    // the confirmed list — the restricted delete must leave it alone. (Without
    // this record the test would also pass if the id list were ignored,
    // because img_gain_ref is protected by its new reference instead.)
    await saveImageRecord(makeRecord({ id: 'img_late_orphan', mimeType: 'image/png', fileName: 'c.png' }));
    // Between preview and confirm, img_gain_ref gains a chapter reference.
    const stateAfter = makePruneStateLocal(null);
    stateAfter.chapters = [
      { id: 'c1', title: 'One', content: 'Body\n\n![Now used](image:img_gain_ref){align=center}', order: 0 },
    ];
    const result = await pruneUnreferencedImages(
      stateAfter,
      [],
      preview.metadata.map((m) => m.id),
    );
    expect(result.deleted).toBe(1);
    expect(await getImageRecord('img_gain_ref')).not.toBeNull();
    expect(await getImageRecord('img_stays_orphan')).toBeNull();
    expect(await getImageRecord('img_late_orphan')).not.toBeNull();
  });
});
