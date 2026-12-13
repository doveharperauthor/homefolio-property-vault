import { createContext, useContext } from 'react';
import type { AppError } from './errors';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/**
 * Approximate per-origin localStorage budget, in UTF-16 characters. Most
 * browsers allow about 5M characters per origin; this is an estimate for the
 * size warning, not a hard limit we enforce.
 */
export const LOCAL_STORAGE_BUDGET_CHARS = 5_000_000;

/** Warn once the manuscript plus all other keys reach this share of the budget. */
export const SIZE_WARNING_RATIO = 0.8;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** One writer's outcome for one persistence revision. */
export type WriterResult =
  | { revision: number; ok: true; error: null; stamp: number }
  | { revision: number; ok: false; error: AppError; stamp: number };

/**
 * What the provider knows about persistence. Each pass of the persistence
 * effect is one revision; each writer records the latest result it produced.
 */
export interface SaveTracking {
  /** Increments on every persistence pass, including held passes. */
  revision: number;
  /**
   * Latest localStorage write. Null before the first write. 'not-applicable'
   * on native (the localStorage mirror is not written there).
   */
  local: WriterResult | 'not-applicable' | null;
  /**
   * Latest settled native write. 'not-applicable' once the native layer
   * reports the write was skipped (web). Null before the first one settles.
   */
  native: WriterResult | 'not-applicable' | null;
  /** The latest revision is parked behind the cover-migration hold. */
  held: boolean;
  /** Characters (key + value) held by every localStorage key except the manuscript. */
  otherKeysChars: number;
  /** Serialized length of the latest manuscript payload. */
  payloadChars: number;
  /** Stamp of the most recent revision that reached `saved`. */
  lastSavedAt: number | null;
}

export type SaveStatus =
  | { kind: 'saving' }
  | { kind: 'saved'; savedAt: number }
  | { kind: 'failed'; error: AppError };

export interface SizeWarning {
  usedChars: number;
  budgetChars: number;
}

export interface SaveStatusValue {
  status: SaveStatus;
  /** True whenever the latest revision is not confirmed saved. */
  hasUnsavedChanges: boolean;
  /** Set when stored data is near the budget. Never blocks a write. */
  sizeWarning: SizeWarning | null;
  /** Stamp of the last confirmed save, kept while saving or failed. */
  lastSavedAt: number | null;
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

export function createSaveTracking(otherKeysChars: number, lastSavedAt: number | null): SaveTracking {
  return {
    revision: 0,
    local: null,
    native: null,
    held: false,
    otherKeysChars,
    payloadChars: 0,
    lastSavedAt,
  };
}

function deriveStatus(tracking: SaveTracking): SaveStatus {
  const { local, native, revision } = tracking;

  // (1) Failed: the latest result of any APPLICABLE writer failed. Local wins if both did.
  if (local && local !== 'not-applicable' && !local.ok) {
    return { kind: 'failed', error: local.error };
  }
  if (native && native !== 'not-applicable' && !native.ok) {
    return { kind: 'failed', error: native.error };
  }

  // (2) Saved: every applicable writer confirmed the current revision, and at
  // least one writer is applicable (both not-applicable never derives saved).
  if (!tracking.held) {
    const applicable: Array<WriterResult | null> = [];
    if (local !== 'not-applicable') applicable.push(local);
    if (native !== 'not-applicable') applicable.push(native);
    if (applicable.length > 0 && applicable.every((w) => w !== null && w.revision === revision)) {
      const stamps = applicable.map((w) => (w as WriterResult).stamp);
      return { kind: 'saved', savedAt: Math.max(...stamps) };
    }
  }

  // (3) Otherwise a write is pending or held.
  return { kind: 'saving' };
}

export function deriveSaveStatus(tracking: SaveTracking): SaveStatusValue {
  const status = deriveStatus(tracking);
  const usedChars = tracking.payloadChars + tracking.otherKeysChars;
  // The warning measures the localStorage budget: meaningless when no mirror is written.
  const sizeWarning =
    tracking.local !== 'not-applicable' &&
    usedChars >= LOCAL_STORAGE_BUDGET_CHARS * SIZE_WARNING_RATIO
      ? { usedChars, budgetChars: LOCAL_STORAGE_BUDGET_CHARS }
      : null;
  return {
    status,
    hasUnsavedChanges: status.kind !== 'saved',
    sizeWarning,
    lastSavedAt: status.kind === 'saved' ? status.savedAt : tracking.lastSavedAt,
  };
}

/** Shallow comparison of own enumerable fields; AppErrors are rebuilt on every failed write. */
function sameError(a: AppError, b: AppError): boolean {
  if (a === b) return true;
  const left = a as unknown as Record<string, unknown>;
  const right = b as unknown as Record<string, unknown>;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => left[key] === right[key]);
}

function sameStatus(a: SaveStatus, b: SaveStatus): boolean {
  if (a.kind === 'saved' && b.kind === 'saved') return a.savedAt === b.savedAt;
  if (a.kind === 'failed' && b.kind === 'failed') return sameError(a.error, b.error);
  return a.kind === b.kind;
}

export function sameSaveStatusValue(a: SaveStatusValue, b: SaveStatusValue): boolean {
  return (
    a.hasUnsavedChanges === b.hasUnsavedChanges &&
    a.lastSavedAt === b.lastSavedAt &&
    sameStatus(a.status, b.status) &&
    (a.sizeWarning === null
      ? b.sizeWarning === null
      : b.sizeWarning !== null &&
        a.sizeWarning.usedChars === b.sizeWarning.usedChars &&
        a.sizeWarning.budgetChars === b.sizeWarning.budgetChars)
  );
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

export const SaveStatusContext = createContext<SaveStatusValue | undefined>(undefined);

export function useSaveStatus(): SaveStatusValue {
  const ctx = useContext(SaveStatusContext);
  if (!ctx) throw new Error('useSaveStatus must be used within AppProvider');
  return ctx;
}
