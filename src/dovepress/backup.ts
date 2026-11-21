import type { AppState } from './types';
import { downloadBlob, slugify } from './export';

/** On-disk shape of a `.dovepress` project backup. */
export interface DovePressBackupFile {
  formatVersion: 1;
  appName: 'DovePress';
  exportedAt: number;
  state: AppState;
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

/** Serialize the current project and trigger a browser download. */
export function exportProjectBackup(state: AppState): void {
  const json = serializeProjectBackup(state);
  const blob = new Blob([json], { type: 'application/json' });
  const slug = slugify(state.frontMatter.title || 'dovepress-library');
  downloadBlob(blob, `${slug}-${Date.now()}.dovepress`);
}

/** Parse + validate a backup file, returning the stored AppState. */
export function parseProjectBackup(fileContent: string): AppState {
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
    state.frontMatter === null
  ) {
    throw invalidBackupError();
  }

  return state as AppState;
}