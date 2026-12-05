/**
 * Phase 4 — universal history engine primitives.
 *
 * This module deliberately imports ONLY from './types': store.tsx imports it,
 * so importing the store here would create a circular dependency.
 *
 * History is memory-only. It is never written to localStorage (the auto-save
 * effect keeps persisting AppState alone); it travels with `.dovepress` backups.
 */
import { createContext, useContext } from 'react';
import type { ActivePanel, AppState } from './types';

export interface HistoryEntry {
  id: string;
  timestamp: number;
  label: string; // e.g. "Changed line spacing to 1.8"
  state: AppState;
  /**
   * Tab the action happened on. Carried through undo/redo/jump so the
   * cross-tab note ("Undid: ...") knows the action's real tab even after
   * the entry's state has been re-saved by an undo from another tab.
   * Older entries (backups) omit it; callers fall back to state.activePanel.
   */
  originPanel?: ActivePanel;
}

export interface HistoryState {
  past: HistoryEntry[]; // undo stack, oldest first, max 50
  future: HistoryEntry[]; // redo stack, oldest first, max 50
}

/** Hard cap for both stacks. */
export const HISTORY_MAX = 50;

/** A snapshot of the author's work plus a human-readable description of the change. */
export function createHistoryEntry(label: string, state: AppState, originPanel?: ActivePanel): HistoryEntry {
  let id: string;
  try {
    id =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  } catch {
    id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
  return { id, timestamp: Date.now(), label, state, ...(originPanel ? { originPanel } : {}) };
}

/** Pure: append an entry, dropping the OLDEST entries while length exceeds max. */
export function pushEntry(past: HistoryEntry[], entry: HistoryEntry, max = HISTORY_MAX): HistoryEntry[] {
  const next = [...past, entry];
  return next.length > max ? next.slice(next.length - max) : next;
}

/** Pure: coarse relative time for the undo/redo button captions. */
export function formatRelativeTime(timestamp: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (seconds < 45) return 'just now';
  if (seconds < 3600) return `${Math.max(1, Math.floor(seconds / 60))} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`;
  return `${Math.floor(seconds / 86400)} d ago`;
}

export interface HistoryContextValue {
  past: HistoryEntry[];
  future: HistoryEntry[];
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  restoreHistory: (entries: HistoryEntry[]) => void;
  jumpToEntry: (entryId: string) => void;
  jumpToFutureEntry: (entryId: string) => void;
  flushHistory: () => void;
}

export const HistoryContext = createContext<HistoryContextValue | undefined>(undefined);

export function useHistory(): HistoryContextValue {
  const ctx = useContext(HistoryContext);
  if (!ctx) throw new Error('useHistory must be used within AppProvider');
  return ctx;
}

/**
 * The live undo stack published by AppProvider. Backup call sites that cannot
 * reach the hook (OutputPanel's download buttons, DoveErrorBoundary's rescue
 * export) fall back to this snapshot so every `.dovepress` file carries history.
 * Memory only — never persisted on its own.
 */
let activeHistorySnapshot: HistoryEntry[] = [];

export function setActiveHistorySnapshot(entries: HistoryEntry[]): void {
  activeHistorySnapshot = entries;
}

export function getActiveHistorySnapshot(): HistoryEntry[] {
  return activeHistorySnapshot;
}
