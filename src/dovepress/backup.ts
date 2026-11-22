import type { AppState } from './types';
import { getActiveHistorySnapshot, type HistoryEntry } from './historyStore';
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
  /** Undo stack at export time. Absent in backups written before Phase 4. */
  history?: HistoryEntry[];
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
 */
export async function serializeProjectBackupWithFonts(
  state: AppState,
  history?: HistoryEntry[],
): Promise<string> {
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
    ...(history && history.length > 0 ? { history } : {}),
  };
  return JSON.stringify(file, null, 2);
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
): Promise<void> {
  let json: string;
  try {
    json = await serializeProjectBackupWithFonts(state, history);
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