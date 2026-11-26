// One-time migration of legacy inline-dataUrl covers into binary image
// storage. Pure and side-effect-scoped to image storage only: this module
// never touches localStorage and never dispatches — the caller (store.tsx's
// provider) owns persisting the result into app state.
import type { CoverImage, StoredImageRecord } from './types';
import { getImageRecord, saveImageRecord } from './imageStorage';
import { logger } from './logger';

export type CoverMigrationStatus = 'migrated' | 'no-legacy-cover' | 'failed-keeping-fallback';

export function hasLegacyCoverDataUrl(cover: CoverImage | null): boolean {
  if (!cover) return false;
  return typeof cover.dataUrl === 'string' && cover.dataUrl.startsWith('data:image/') && !cover.imageId;
}

// Mirrors backup.ts's base64ToArrayBuffer: decode in chunks so a multi-MB
// base64 string never drives one giant atob() + byte-by-byte copy over the
// full string at once.
const DECODE_CHUNK_SIZE = 8192;

export function base64ToArrayBufferChunked(base64: string): ArrayBuffer {
  const binaryLength = atobLength(base64);
  const bytes = new Uint8Array(binaryLength);
  let offset = 0;
  for (let i = 0; i < base64.length; i += DECODE_CHUNK_SIZE) {
    const chunk = base64.slice(i, i + DECODE_CHUNK_SIZE);
    const bin = atob(chunk);
    for (let j = 0; j < bin.length; j++) {
      bytes[offset++] = bin.charCodeAt(j);
    }
  }
  return bytes.buffer;
}

// Decoded length from the base64 length alone — no full decode (the point
// of chunking is to avoid materialising multi-MB binary strings).
function atobLength(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

function detectMimeFromDataUrl(dataUrl: string): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,/.exec(dataUrl);
  if (m?.[1] === 'image/png') return 'image/png';
  if (m?.[1] === 'image/jpeg') return 'image/jpeg';
  if (m?.[1] === 'image/webp') return 'image/webp';
  return null;
}

export async function migrateLegacyCover(
  currentCover: CoverImage | null,
  expectedDataUrl: string | null,
): Promise<{ status: CoverMigrationStatus; imageId?: string; reason?: string }> {
  if (!currentCover) {
    return { status: 'no-legacy-cover' };
  }

  const dataUrl = currentCover.dataUrl ?? expectedDataUrl ?? null;

  if (currentCover.imageId) {
    const existing = await getImageRecord(currentCover.imageId).catch(() => null);
    if (existing) {
      // Already migrated in an earlier run.
      return { status: 'no-legacy-cover' };
    }
    if (!dataUrl || !dataUrl.startsWith('data:image/')) {
      // No binary and no fallback to recover from — nothing this function
      // can do; treat as nothing-to-migrate rather than a failure.
      return { status: 'no-legacy-cover' };
    }
    // F3 recovery path: imageId is set but the binary is missing (e.g. an
    // IndexedDB clear, or a failed prior save that still set imageId some
    // other way). Re-save from the retained dataUrl under the SAME imageId.
    return reencodeAndSave(currentCover, dataUrl, currentCover.imageId);
  }

  if (!dataUrl || !dataUrl.startsWith('data:image/')) {
    return { status: 'no-legacy-cover' };
  }

  const imageId = 'img_cover_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
  return reencodeAndSave(currentCover, dataUrl, imageId);
}

async function reencodeAndSave(
  cover: CoverImage,
  dataUrl: string,
  imageId: string,
): Promise<{ status: CoverMigrationStatus; imageId?: string; reason?: string }> {
  try {
    const mimeType = detectMimeFromDataUrl(dataUrl);
    if (!mimeType) {
      logger.error('MEDIA', 'Legacy cover has an unsupported mime type; keeping inline fallback', {
        fileName: cover.fileName,
      });
      return { status: 'failed-keeping-fallback', reason: 'the cover image is in an unsupported format' };
    }
    const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    const buffer = base64ToArrayBufferChunked(base64);
    const width = cover.width;
    const height = cover.height;
    const record: StoredImageRecord = {
      id: imageId,
      fileName: cover.fileName,
      mimeType,
      width,
      height,
      byteLength: buffer.byteLength,
      aspectRatio: width / Math.max(height, 1),
      addedAt: Date.now(),
      data: buffer,
    };
    await saveImageRecord(record);
    // Read the save back before trusting it: the caller (store.tsx) removes
    // the old inline cover copy as soon as this resolves 'migrated', so a
    // save that silently wrote nothing or wrote truncated/wrong bytes must
    // be caught HERE, before that happens, not discovered later when the
    // only copy left is the broken one.
    const verified = await verifyStoredCover(imageId, buffer.byteLength, mimeType);
    if (!verified) {
      logger.error('MEDIA', 'Cover migration read-back check failed after save; keeping inline fallback', {
        fileName: cover.fileName,
        imageId,
      });
      return { status: 'failed-keeping-fallback', reason: 'the saved cover image failed a read-back check' };
    }
    return { status: 'migrated', imageId };
  } catch (err) {
    logger.error('MEDIA', 'Legacy cover migration failed; keeping inline fallback', {
      fileName: cover.fileName,
      error: err instanceof Error ? err.message : String(err),
    });
    return { status: 'failed-keeping-fallback', reason: 'the cover image could not be saved to storage' };
  }
}

/**
 * Reads a just-saved cover binary back from storage and confirms it is
 * actually there and the right size (and, if given, the right mime type).
 * Called before the caller discards the old inline cover copy — a failed
 * read-back here is what makes `reencodeAndSave` return
 * 'failed-keeping-fallback' instead of 'migrated', so the fallback is never
 * dropped for a save that didn't really take.
 */
export async function verifyStoredCover(
  imageId: string,
  expectedByteLength: number,
  expectedMimeType?: string,
): Promise<boolean> {
  try {
    const stored = await getImageRecord(imageId);
    if (!stored) return false;
    if (stored.byteLength !== expectedByteLength) return false;
    if (stored.data.byteLength !== expectedByteLength) return false;
    if (expectedMimeType && stored.mimeType !== expectedMimeType) return false;
    return true;
  } catch {
    return false;
  }
}