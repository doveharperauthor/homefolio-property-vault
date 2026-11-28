import { optimizeImage, type OptimizedImage } from './imageOptimizer';
import { saveImageRecord } from './imageStorage';

export const ACCEPTED_IMAGE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

export function generateImageId(): string {
  return 'img_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
}

/**
 * Persist an already-optimized image as a new record. Returns the new id.
 * The record fields (fileName, mimeType, dimensions, byteLength, aspectRatio,
 * addedAt, data) are exactly the ones InsertImageModal used to build inline.
 */
export async function saveOptimizedImage(optimized: OptimizedImage, fileName: string): Promise<string> {
  const imageId = generateImageId();
  await saveImageRecord({
    id: imageId,
    fileName,
    mimeType: optimized.mimeType,
    width: optimized.width,
    height: optimized.height,
    byteLength: optimized.byteLength,
    aspectRatio: optimized.width / Math.max(optimized.height, 1),
    addedAt: Date.now(),
    data: optimized.data,
  });
  return imageId;
}

/**
 * Full file→record pipeline: validate the MIME type, optimize, then save.
 * Throws on an unsupported type or an optimize/save failure (callers surface
 * the error; nothing is persisted on failure).
 */
export async function uploadImageFile(file: File): Promise<{ imageId: string; optimized: OptimizedImage }> {
  if (!ACCEPTED_IMAGE_MIME.has(file.type)) {
    throw new Error('Please choose a JPEG, PNG, or WEBP image file.');
  }
  const optimized = await optimizeImage(file, file.name);
  const imageId = await saveOptimizedImage(optimized, file.name);
  return { imageId, optimized };
}
