/**
 * splitMode.ts — Step 8 (Chapters redesign, split mode).
 *
 * SplitMode lives in App.tsx component state, never in the store, so it
 * never enters history. The lock is derived only from splitMode != null.
 */

import type { SplitPointResult } from './splitPoint';

export interface SplitMode {
  chapterId: string;
  /** Title + occurrence: the stable key when ids regenerate on re-parse. */
  title: string;
  occurrence: number;
  origin: 'sheet' | 'editor';
  /** rawText at entry; the composition backstop restores this. */
  snapshot: string;
  /** Null until the user taps in the text (sheet entry). */
  point: SplitPointResult | null;
}

export interface SplitPreview {
  before: string;
  beforeCut: boolean;
  after: string;
  afterCut: boolean;
}

/**
 * The ~40 chars either side of the split point, cut at word boundaries,
 * whitespace collapsed. The UI renders "…{before}" / "{after}…" when cut.
 */
export function splitPreview(content: string, offset: number, width = 40): SplitPreview {
  const collapse = (s: string): string => s.replace(/\s+/g, ' ').trim();
  let before = collapse(content.slice(0, offset));
  let after = collapse(content.slice(offset));
  let beforeCut = false;
  let afterCut = false;
  if (before.length > width) {
    beforeCut = true;
    before = before.slice(-width);
    const sp = before.indexOf(' ');
    before = sp >= 0 ? before.slice(sp + 1) : before;
  }
  if (after.length > width) {
    afterCut = true;
    after = after.slice(0, width);
    const sp = after.lastIndexOf(' ');
    after = sp > 0 ? after.slice(0, sp) : after;
  }
  return { before, beforeCut, after, afterCut };
}
