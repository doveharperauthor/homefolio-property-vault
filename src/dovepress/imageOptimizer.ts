/**
 * Pure client-side image optimization pipeline.
 *
 * Takes a user-supplied File/Blob and produces downscaled, re-encoded bytes
 * suitable for storage and export, without ever touching the network or
 * any application state. EXIF camera rotation is baked into pixels via
 * createImageBitmap's `imageOrientation: 'from-image'` so photos never come
 * out sideways; images with any non-opaque pixel keep PNG, everything else
 * is re-encoded as JPEG and shrunk further if still over budget.
 */
import { ERR_IMAGE_OPTIMIZE_FAILED, ERR_IMAGE_UNSUPPORTED_FORMAT } from './errors';

export const MAX_DIMENSION = 2048;
export const JPEG_QUALITY = 0.85;
export const MAX_FILE_BYTES = 2.5 * 1024 * 1024;

const SUPPORTED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
type SupportedMimeType = (typeof SUPPORTED_MIME_TYPES)[number];

const JPEG_QUALITY_STEPS = [JPEG_QUALITY, 0.7, 0.55, 0.4];
const PNG_DOWNSCALE_STEPS = [1600, 1200];

export interface OptimizedImage {
  data: ArrayBuffer;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  width: number;
  height: number;
  byteLength: number;
  originalByteLength: number;
  originalWidth: number;
  originalHeight: number;
}

/**
 * Proportional downscale so the longest edge is at most `maxEdge`
 * (MAX_DIMENSION by default). Images already within budget pass through
 * unchanged. Rounding: Math.round on the shorter edge, so a 6000x4000
 * image becomes exactly 2048x1365 (2048/6000 * 4000 = 1365.33... -> 1365).
 */
export function computeScaledDimensions(
  width: number,
  height: number,
  maxEdge: number = MAX_DIMENSION,
): { width: number; height: number } {
  const longestEdge = Math.max(width, height);
  if (longestEdge <= maxEdge) {
    return { width, height };
  }
  const scale = maxEdge / longestEdge;
  if (width >= height) {
    return { width: maxEdge, height: Math.round(height * scale) };
  }
  return { width: Math.round(width * scale), height: maxEdge };
}

/**
 * Pure decision function extracted so it can be unit-tested without a real
 * canvas pixel pipeline (jsdom's stubbed canvas has no real getImageData).
 * Scans alpha bytes (every 4th byte of RGBA data); any alpha < 255 means the
 * image has transparency and must be encoded as PNG to preserve it.
 */
export function chooseEncodingFormat(imageData: { data: Uint8ClampedArray | Uint8Array }): 'image/jpeg' | 'image/png' {
  const bytes = imageData.data;
  for (let i = 3; i < bytes.length; i += 4) {
    const alpha = bytes[i];
    if (alpha !== undefined && alpha < 255) return 'image/png';
  }
  return 'image/jpeg';
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const kb = n / 1024;
  if (kb < 1024) return `${kb.toFixed(1)}KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)}MB`;
}

function detectMimeType(file: File | Blob, fileName: string): SupportedMimeType {
  const type = file.type;
  if ((SUPPORTED_MIME_TYPES as readonly string[]).includes(type)) {
    return type as SupportedMimeType;
  }
  if (type) {
    throw ERR_IMAGE_UNSUPPORTED_FORMAT(type);
  }
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  const byExtension: Record<string, SupportedMimeType> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
  };
  const detected = byExtension[ext];
  if (!detected) {
    throw ERR_IMAGE_UNSUPPORTED_FORMAT(ext || 'unknown');
  }
  return detected;
}

function drawToCanvas(
  source: CanvasImageSource,
  width: number,
  height: number,
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not acquire a 2D canvas context.');
  }
  ctx.drawImage(source, 0, 0, width, height);
  return { canvas, ctx };
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error(`Canvas could not encode the image as ${mimeType}.`));
      },
      mimeType,
      quality,
    );
  });
}

async function blobToArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') {
    return blob.arrayBuffer();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error('Could not read encoded image data.'));
    reader.readAsArrayBuffer(blob);
  });
}

export interface RawCoverFile {
  data: ArrayBuffer;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  width: number;
  height: number;
  byteLength: number;
}

export async function readCoverFile(file: File): Promise<RawCoverFile> {
  const mimeType = detectMimeType(file, file.name);

  let width: number;
  let height: number;

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      width = bitmap.width;
      height = bitmap.height;
      if (typeof (bitmap as ImageBitmap).close === 'function') {
        (bitmap as ImageBitmap).close();
      }
    } catch {
      const fallback = await decodeViaImageElement(file);
      width = fallback.width;
      height = fallback.height;
      URL.revokeObjectURL(fallback.objectUrl);
    }
  } else {
    const fallback = await decodeViaImageElement(file);
    width = fallback.width;
    height = fallback.height;
    URL.revokeObjectURL(fallback.objectUrl);
  }

  // Raw bytes, never re-encoded. File.arrayBuffer is missing in older
  // WebViews/jsdom, so fall back to FileReader there.
  const data =
    typeof file.arrayBuffer === 'function'
      ? await file.arrayBuffer()
      : await new Promise<ArrayBuffer>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as ArrayBuffer);
          reader.onerror = () => reject(reader.error ?? new Error('Could not read cover file'));
          reader.readAsArrayBuffer(file);
        });
  return { data, mimeType, width, height, byteLength: data.byteLength };
}

export async function optimizeImage(file: File | Blob, fileName: string): Promise<OptimizedImage> {
  detectMimeType(file, fileName); // validates format eagerly, result unused beyond validation

  let objectUrlToRevoke: string | null = null;
  let bitmapToClose: ImageBitmap | null = null;

  try {
    let drawable: CanvasImageSource;
    let originalWidth: number;
    let originalHeight: number;

    if (typeof createImageBitmap === 'function') {
      try {
        const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
        bitmapToClose = bitmap;
        drawable = bitmap;
        originalWidth = bitmap.width;
        originalHeight = bitmap.height;
      } catch {
        const fallback = await decodeViaImageElement(file);
        drawable = fallback.img;
        originalWidth = fallback.width;
        originalHeight = fallback.height;
        objectUrlToRevoke = fallback.objectUrl;
      }
    } else {
      const fallback = await decodeViaImageElement(file);
      drawable = fallback.img;
      originalWidth = fallback.width;
      originalHeight = fallback.height;
      objectUrlToRevoke = fallback.objectUrl;
    }

    const originalByteLength = file.size;
    const scaled = computeScaledDimensions(originalWidth, originalHeight);

    const { canvas, ctx } = drawToCanvas(drawable, scaled.width, scaled.height);

    let imageData: ImageData;
    try {
      imageData = ctx.getImageData(0, 0, scaled.width, scaled.height);
    } catch (err) {
      throw ERR_IMAGE_OPTIMIZE_FAILED(
        fileName,
        err instanceof Error ? err.message : 'Could not inspect image pixels for transparency.',
      );
    }
    const format = chooseEncodingFormat(imageData);

    let encoded: { blob: Blob; width: number; height: number };
    if (format === 'image/jpeg') {
      encoded = await encodeJpegUnderBudget(canvas, fileName);
    } else {
      encoded = await encodePngUnderBudget(canvas, drawable, fileName);
    }

    const data = await blobToArrayBuffer(encoded.blob);

    return {
      data,
      mimeType: format,
      width: encoded.width,
      height: encoded.height,
      byteLength: data.byteLength,
      originalByteLength,
      originalWidth,
      originalHeight,
    };
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err) {
      throw err; // already an AppError (ERR_IMAGE_OPTIMIZE_FAILED / ERR_IMAGE_UNSUPPORTED_FORMAT)
    }
    throw ERR_IMAGE_OPTIMIZE_FAILED(
      fileName,
      err instanceof Error ? err.message : 'An unexpected error occurred while processing the image.',
    );
  } finally {
    if (bitmapToClose) bitmapToClose.close();
    if (objectUrlToRevoke) URL.revokeObjectURL(objectUrlToRevoke);
  }
}

async function decodeViaImageElement(
  file: File | Blob,
): Promise<{ img: HTMLImageElement; width: number; height: number; objectUrl: string }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('The image file could not be decoded.'));
      element.src = objectUrl;
    });
    return { img, width: img.naturalWidth, height: img.naturalHeight, objectUrl };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

async function encodeJpegUnderBudget(
  canvas: HTMLCanvasElement,
  fileName: string,
): Promise<{ blob: Blob; width: number; height: number }> {
  let lastBlob: Blob | null = null;
  for (const quality of JPEG_QUALITY_STEPS) {
    try {
      const blob = await canvasToBlob(canvas, 'image/jpeg', quality);
      lastBlob = blob;
      if (blob.size <= MAX_FILE_BYTES) {
        return { blob, width: canvas.width, height: canvas.height };
      }
    } catch (err) {
      throw ERR_IMAGE_OPTIMIZE_FAILED(
        fileName,
        err instanceof Error ? err.message : 'Could not encode the image as JPEG.',
      );
    }
  }
  if (!lastBlob) {
    throw ERR_IMAGE_OPTIMIZE_FAILED(fileName, 'Could not encode the image as JPEG.');
  }
  // Quality floor reached but still over budget — return it anyway; the
  // caller decides what to do with byteLength, per spec step 5.
  return { blob: lastBlob, width: canvas.width, height: canvas.height };
}

async function encodePngUnderBudget(
  canvas: HTMLCanvasElement,
  source: CanvasImageSource,
  fileName: string,
): Promise<{ blob: Blob; width: number; height: number }> {
  try {
    let blob = await canvasToBlob(canvas, 'image/png');
    if (blob.size <= MAX_FILE_BYTES) {
      return { blob, width: canvas.width, height: canvas.height };
    }

    let currentWidth = canvas.width;
    let currentHeight = canvas.height;
    for (const maxEdge of PNG_DOWNSCALE_STEPS) {
      const smaller = computeScaledDimensions(currentWidth, currentHeight, maxEdge);
      const { canvas: smallerCanvas } = drawToCanvas(source, smaller.width, smaller.height);
      blob = await canvasToBlob(smallerCanvas, 'image/png');
      currentWidth = smaller.width;
      currentHeight = smaller.height;
      if (blob.size <= MAX_FILE_BYTES) {
        return { blob, width: currentWidth, height: currentHeight };
      }
    }
    // Downscale steps exhausted but still over budget — return it anyway;
    // the caller decides what to do with byteLength, per spec step 5.
    return { blob, width: currentWidth, height: currentHeight };
  } catch (err) {
    throw ERR_IMAGE_OPTIMIZE_FAILED(
      fileName,
      err instanceof Error ? err.message : 'Could not encode the image as PNG.',
    );
  }
}