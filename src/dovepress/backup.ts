import type { AppState } from './types';
import { arrayBufferToBase64, downloadBlob, slugify } from './export';
import { loadAllCustomFonts, saveCustomFont } from './customFontStorage';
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

/** On-disk shape of a `.dovepress` project backup. */
export interface DovePressBackupFile {
  formatVersion: 1;
  appName: 'DovePress';
  exportedAt: number;
  state: AppState;
  customFonts?: BackupCustomFont[];
}

const INVALID_BACKUP_MESSAGE = 'Invalid or corrupt .dovepress backup file.';

function invalidBackupError(): Error {
  return new Error(INVALID_BACKUP_MESSAGE);
}

/** Pure: build the backup envelope and return pretty-printed JSON. */
export function serializeProjectBackup(state: AppState): string {
  const file: DovePressBackupFile = {
    formatVersion: 1,
    appName: 'DovePress',
    exportedAt: Date.now(),
    state,
  };
  return JSON.stringify(file, null, 2);
}

/**
 * Same envelope as `serializeProjectBackup`, plus every stored custom-font face
 * base64-encoded so a backup restores typography as well as content.
 */
export async function serializeProjectBackupWithFonts(state: AppState): Promise<string> {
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
  };
  return JSON.stringify(file, null, 2);
}

/**
 * Serialize the current project (fonts included) and trigger a browser download.
 * Fonts are a bonus, not a precondition: if IndexedDB is unavailable the
 * backup still downloads, font-less, instead of failing the whole export.
 */
export async function exportProjectBackup(state: AppState): Promise<void> {
  let json: string;
  try {
    json = await serializeProjectBackupWithFonts(state);
  } catch (err) {
    logger.warn(
      'BACKUP',
      'Custom fonts could not be attached to the backup: ' +
        (err instanceof Error ? err.message : String(err)) +
        '. The library backup downloads without its fonts.',
    );
    json = serializeProjectBackup(state);
  }
  const blob = new Blob([json], { type: 'application/json' });
  const slug = slugify(state.frontMatter.title || 'dovepress-library');
  await downloadBlob(blob, `${slug}-${Date.now()}.dovepress`);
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
    (candidate.customFonts !== undefined && !Array.isArray(candidate.customFonts))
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