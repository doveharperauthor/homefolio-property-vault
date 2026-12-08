import type { AppState } from './types';

export interface HistoryRowDetail {
  chapterName?: string;
  wordDelta?: number;
}

interface ChapterLike {
  id: string;
  title: string;
  content: string;
}

/**
 * Assumes AppState carries `rawText: string` (manuscript body) and
 * `chapters: { id, title, content }[]`. Adjust field names here if the real
 * AppState shape differs — nothing else in this file depends on them.
 */
interface ManuscriptLike {
  rawText?: string;
  chapters?: ChapterLike[];
}

function countWords(rawText: string | undefined): number {
  if (!rawText) return 0;
  return rawText.split(/\s+/).filter((w) => w.length > 0).length;
}

/**
 * Pure. Compares two snapshots — older first, newer second — and describes
 * what changed between them. Callers pass the states in action order: for
 * an Undo row, (entry.state, neighbour); for a Redo row, (neighbour,
 * entry.state), so the word delta always has the sign of the ORIGINAL
 * action (Undo rows: what will be reversed; Redo rows: what will be
 * reapplied). Omits any field the comparison can't support cleanly —
 * never invents a number or a chapter name.
 */
export function diffEntryDetail(olderState: AppState, newerState: AppState): HistoryRowDetail {
  const older = olderState as unknown as ManuscriptLike;
  const newer = newerState as unknown as ManuscriptLike;
  const detail: HistoryRowDetail = {};

  const delta = countWords(newer.rawText) - countWords(older.rawText);
  if (delta !== 0) detail.wordDelta = delta;

  const olderChapters = older.chapters ?? [];
  const newerChapters = newer.chapters ?? [];
  const changed: ChapterLike[] = [];
  for (const nc of newerChapters) {
    const oc = olderChapters.find((c) => c.id === nc.id);
    if (!oc || oc.content !== nc.content || oc.title !== nc.title) changed.push(nc);
  }
  for (const oc of olderChapters) {
    if (!newerChapters.some((c) => c.id === oc.id)) changed.push(oc);
  }
  if (changed.length === 1) {
    const only = changed[0];
    if (only) detail.chapterName = only.title;
  }

  return detail;
}

/** Formats the trailing " · Ch. X · +42 words" segment. Empty string when there's nothing to add. */
export function formatHistoryDetail(detail: HistoryRowDetail): string {
  const parts: string[] = [];
  if (detail.chapterName) parts.push(`Ch. ${detail.chapterName}`);
  if (typeof detail.wordDelta === 'number') {
    const sign = detail.wordDelta > 0 ? '+' : '';
    parts.push(`${sign}${detail.wordDelta} words`);
  }
  return parts.map((p) => ` · ${p}`).join('');
}