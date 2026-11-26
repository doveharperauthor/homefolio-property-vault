import type { AppState, StoredImageRecord } from './types';
import { getActiveHistorySnapshot, type HistoryEntry } from './historyStore';
import { arrayBufferToBase64, downloadBlob, slugify } from './export';
import { loadAllCustomFonts, saveCustomFont } from './customFontStorage';
import { getImageRecord, saveImageRecord } from './imageStorage';
import { collectReferencedImageIds } from './imageReferences';
import { logger } from './logger';
import type { FontFormat, FontStyleVariant } from './parsers/fontParser';

/** One imported font face carried inside a `.dovepress` backup. */
export interface BackupCustomFont {
  family: string;
  style: FontStyleVariant;
  format: FontFormat;
  fileName: string;
  base64: string;
}

/** One stored image carried inside a `.dovepress` backup. */
export interface BackupImageRecord {
  id: string;
  fileName: string;
  mimeType: string;
  width: number;
  height: number;
  base64: string;
}

/** On-disk shape of a `.dovepress` project backup. */
export interface DovePressBackupFile {
  formatVersion: 1;
  appName: 'DovePress';
  exportedAt: number;
  state: AppState;
  customFonts?: BackupCustomFont[];
  /** Undo stack at export time. Absent in backups written before Phase 4. */
  history?: HistoryEntry[];
  /** Images referenced by chapters/cover/scene-break ornament. Absent in backups written before Phase 5. */
  images?: BackupImageRecord[];
}

const INVALID_BACKUP_MESSAGE = 'Invalid or corrupt .dovepress backup file.';

function invalidBackupError(): Error {
  return new Error(INVALID_BACKUP_MESSAGE);
}

/** Pure: build the backup envelope and return pretty-printed JSON. */
export function serializeProjectBackup(state: AppState, history?: HistoryEntry[]): string {
  const file: DovePressBackupFile = {
    formatVersion: 1,
    appName: 'DovePress',
    exportedAt: Date.now(),
    state,
    ...(history && history.length > 0 ? { history } : {}),
  };
  return JSON.stringify(file, null, 2);
}

/**
 * Same envelope as `serializeProjectBackup`, plus every stored custom-font face
 * base64-encoded so a backup restores typography as well as content.
 * Delegates to `serializeProjectBackupWithFontsDetailed` for the actual work;
 * callers that only want the JSON (the historical return type) use this.
 */
export async function serializeProjectBackupWithFonts(
  state: AppState,
  history?: HistoryEntry[],
): Promise<string> {
  const { json } = await serializeProjectBackupWithFontsDetailed(state, history);
  return json;
}

/**
 * Same as `serializeProjectBackupWithFonts`, but also reports what could not
 * be included: a harvest failure (no images at all), a referenced image whose
 * record is missing, or a record that could not be read. The backup still
 * downloads regardless — these are warnings, not failures.
 */
export async function serializeProjectBackupWithFontsDetailed(
  state: AppState,
  history?: HistoryEntry[],
): Promise<{ json: string; warnings: string[] }> {
  const warnings: string[] = [];
  // Referenced images are a bonus, like fonts: a harvest failure must not
  // lose the fonts or fail the backup — it downloads without its images.
  let images: BackupImageRecord[] | undefined;
  try {
    const ids = collectReferencedImageIds(state);
    const harvested: BackupImageRecord[] = [];
    for (const id of ids) {
      let record;
      try {
        record = await getImageRecord(id);
      } catch (err) {
        warnings.push(
          `Image "${id}" could not be read and was left out of the backup: ` +
            (err instanceof Error ? err.message : String(err)),
        );
        continue;
      }
      if (!record) {
        warnings.push(`Image "${id}" is referenced but was not found, so it is missing from this backup.`);
        continue;
      }
      harvested.push({
        id: record.id,
        fileName: record.fileName,
        mimeType: record.mimeType,
        width: record.width,
        height: record.height,
        base64: arrayBufferToBase64(record.data),
      });
    }
    if (harvested.length > 0) images = harvested;
  } catch (err) {
    const message =
      'Referenced images could not be attached to the backup: ' +
      (err instanceof Error ? err.message : String(err)) +
      '. This backup has no images at all, including the cover.';
    logger.warn('BACKUP', message);
    warnings.push(message);
  }
  const records = await loadAllCustomFonts();
  const customFonts: BackupCustomFont[] = records.map((record) => ({
    family: record.family,
    style: record.style,
    format: record.format,
    fileName: record.fileName,
    base64: arrayBufferToBase64(record.data),
  }));
  const file: DovePressBackupFile = {
    formatVersion: 1,
    appName: 'DovePress',
    exportedAt: Date.now(),
    state,
    customFonts,
    ...(images ? { images } : {}),
    ...(history && history.length > 0 ? { history } : {}),
  };
  return { json: JSON.stringify(file, null, 2), warnings };
}

/**
 * Serialize the current project (fonts included) and trigger a browser download.
 * Fonts are a bonus, not a precondition: if IndexedDB is unavailable the
 * backup still downloads, font-less, instead of failing the whole export.
 */
export async function exportProjectBackup(
  state: AppState,
  // Call sites without hook access (OutputPanel's download buttons,
  // DoveErrorBoundary's rescue export) fall back to the live stack published by
  // AppProvider, so every .dovepress file carries its undo history.
  history: HistoryEntry[] = getActiveHistorySnapshot(),
): Promise<{ warnings: string[] }> {
  let json: string;
  let warnings: string[] = [];
  try {
    const detailed = await serializeProjectBackupWithFontsDetailed(state, history);
    json = detailed.json;
    warnings = detailed.warnings;
  } catch (err) {
    logger.warn(
      'BACKUP',
      'Custom fonts could not be attached to the backup: ' +
        (err instanceof Error ? err.message : String(err)) +
        '. The library backup downloads without its fonts.',
    );
    json = serializeProjectBackup(state, history);
  }
  const blob = new Blob([json], { type: 'application/json' });
  const slug = slugify(state.frontMatter.title || 'dovepress-library');
  await downloadBlob(blob, `${slug}-${Date.now()}.dovepress`);
  return { warnings };
}

/** Chunked base64 decode — mirrors the chunked encoder in export.ts. */
function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const bin = atob(base64);
  const buffer = new ArrayBuffer(bin.length);
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  for (let i = 0; i < bin.length; i += chunk) {
    const end = Math.min(i + chunk, bin.length);
    for (let j = i; j < end; j++) {
      bytes[j] = bin.charCodeAt(j);
    }
  }
  return buffer;
}

/**
 * Re-import the font faces carried by a backup. A single corrupt face is skipped
 * (its base64 cannot be decoded) so one bad font never fails the whole restore.
 */
export async function restoreCustomFontsFromBackup(
  fonts: NonNullable<DovePressBackupFile['customFonts']>,
): Promise<void> {
  for (const font of fonts) {
    let data: ArrayBuffer;
    try {
      data = base64ToArrayBuffer(font.base64);
    } catch {
      continue;
    }
    await saveCustomFont({
      family: font.family,
      style: font.style,
      format: font.format,
      fileName: font.fileName,
      data,
      byteLength: data.byteLength,
    });
  }
}

/** Shape-check a single bundled image entry before attempting to decode it. */
function isValidBackupImageRecord(value: unknown): value is BackupImageRecord {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as {
    id?: unknown;
    fileName?: unknown;
    mimeType?: unknown;
    width?: unknown;
    height?: unknown;
    base64?: unknown;
  };
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.fileName === 'string' &&
    typeof candidate.mimeType === 'string' &&
    typeof candidate.width === 'number' &&
    typeof candidate.height === 'number' &&
    typeof candidate.base64 === 'string'
  );
}

/**
 * Re-import the images carried by a backup. A single corrupt entry (bad shape
 * or undecodable base64) is skipped so one bad image never fails the restore.
 */
export async function restoreImagesFromBackup(
  images: NonNullable<DovePressBackupFile['images']>,
): Promise<{ restored: number; skipped: number }> {
  let restored = 0;
  let skipped = 0;
  for (const image of images) {
    if (!isValidBackupImageRecord(image)) {
      logger.warn('BACKUP', 'Skipped a bundled image with an unrecognized shape.');
      skipped++;
      continue;
    }
    let data: ArrayBuffer;
    try {
      data = base64ToArrayBuffer(image.base64);
    } catch (err) {
      logger.warn(
        'BACKUP',
        `Skipped image "${image.fileName}": its data could not be decoded (` +
          (err instanceof Error ? err.message : String(err)) +
          ').',
      );
      skipped++;
      continue;
    }
    if (
      image.mimeType !== 'image/jpeg' &&
      image.mimeType !== 'image/png' &&
      image.mimeType !== 'image/webp'
    ) {
      logger.warn('BACKUP', `Skipped image "${image.fileName}": unsupported format "${image.mimeType}".`);
      skipped++;
      continue;
    }
    const record: StoredImageRecord = {
      id: image.id,
      fileName: image.fileName,
      mimeType: image.mimeType,
      width: image.width,
      height: image.height,
      byteLength: data.byteLength,
      aspectRatio: image.width / Math.max(image.height, 1),
      addedAt: Date.now(),
      data,
    };
    try {
      await saveImageRecord(record);
      restored++;
    } catch (err) {
      logger.warn(
        'BACKUP',
        `Skipped image "${image.fileName}": it could not be saved (` +
          (err instanceof Error ? err.message : String(err)) +
          ').',
      );
      skipped++;
    }
  }
  return { restored, skipped };
}

/** History is optional (old backups) but, when present, must be well-formed. */
function isValidHistory(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  return value.every((entry) => {
    if (typeof entry !== 'object' || entry === null) return false;
    const candidate = entry as {
      id?: unknown;
      timestamp?: unknown;
      label?: unknown;
      state?: unknown;
    };
    return (
      typeof candidate.id === 'string' &&
      typeof candidate.timestamp === 'number' &&
      typeof candidate.label === 'string' &&
      typeof candidate.state === 'object' &&
      candidate.state !== null
    );
  });
}

/** Parse + validate a backup file, returning the full envelope (state + fonts). */
export function parseProjectBackupFile(fileContent: string): DovePressBackupFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fileContent);
  } catch {
    throw invalidBackupError();
  }

  if (typeof parsed !== 'object' || parsed === null) {
    throw invalidBackupError();
  }

  const candidate = parsed as {
    appName?: unknown;
    formatVersion?: unknown;
    customFonts?: unknown;
    images?: unknown;
    history?: unknown;
    state?: {
      chapters?: unknown;
      themes?: unknown;
      frontMatter?: unknown;
    };
  };

  const state = candidate.state;

  if (
    candidate.appName !== 'DovePress' ||
    candidate.formatVersion !== 1 ||
    typeof state !== 'object' ||
    state === null ||
    !Array.isArray(state.chapters) ||
    !Array.isArray(state.themes) ||
    typeof state.frontMatter !== 'object' ||
    state.frontMatter === null ||
    (candidate.customFonts !== undefined && !Array.isArray(candidate.customFonts)) ||
    (candidate.images !== undefined && !Array.isArray(candidate.images)) ||
    (candidate.history !== undefined && !isValidHistory(candidate.history))
  ) {
    throw invalidBackupError();
  }

  return parsed as DovePressBackupFile;
}

/** Parse + validate a backup file, returning the stored AppState. */
export function parseProjectBackup(fileContent: string): AppState {
  const { state } = parseProjectBackupFile(fileContent);
  // Backups exported before dark mode existed have no darkMode field: light mode.
  return { ...state, darkMode: state.darkMode ?? false };
}