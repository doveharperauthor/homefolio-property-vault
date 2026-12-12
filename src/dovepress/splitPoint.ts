function wordCount(text: string): number {
  if (!text.trim()) return 0;
  return text.trim().split(/\s+/).length;
}

const FENCE_OPENERS = ['```verse', '```letter', '```chat'];

interface FenceRange {
  start: number; // index of opener line start
  end: number; // index just past the closer line (after its newline)
}

function closedFenceRanges(content: string): FenceRange[] {
  const lines = content.split('\n');
  const ranges: FenceRange[] = [];
  const lineStarts: number[] = [];
  let pos = 0;
  for (const line of lines) {
    lineStarts.push(pos);
    pos += line.length + 1;
  }

  let i = 0;
  while (i < lines.length) {
    // Match parseContentBlocks: fence lines match on the trimmed line.
    const trimmed = (lines[i] ?? '').trim();
    const isOpener = FENCE_OPENERS.some((o) => trimmed === o);
    if (isOpener) {
      let j = i + 1;
      let closerIdx = -1;
      while (j < lines.length) {
        const probe = (lines[j] ?? '').trim();
        if (probe === '```') {
          closerIdx = j;
          break;
        }
        // A new opener before any closer: unclosed fence, plain text.
        if (FENCE_OPENERS.some((o) => probe === o)) break;
        j++;
      }
      if (closerIdx !== -1) {
        const start = lineStarts[i] ?? 0;
        const closerLineEnd = (lineStarts[closerIdx] ?? 0) + (lines[closerIdx] ?? '').length;
        const end = closerIdx < lines.length - 1 ? closerLineEnd + 1 : closerLineEnd;
        ranges.push({ start, end });
        i = closerIdx + 1;
        continue;
      }
    }
    i++;
  }
  return ranges;
}

function isInsideClosedFence(offset: number, ranges: FenceRange[]): boolean {
  return ranges.some((r) => offset > r.start && offset < r.end);
}

export type SplitBlockedReason = 'empty' | 'inFence' | 'outside';

export interface SplitPointResult {
  offset: number;
  wordIndex: number;
  blocked: null | SplitBlockedReason;
}

/**
 * A tap is outside the target chapter when its manuscript offset falls
 * before the chapter's body start or after its body end. Both bounds are
 * inclusive: a caret exactly at rawStart/rawEnd is *in* the chapter (and
 * computeSplitPoint will report 'empty' there, as before).
 */
export function isOutsideChapterSpan(
  rawOffset: number,
  span: { rawStart: number; rawEnd: number },
): boolean {
  return rawOffset < span.rawStart || rawOffset > span.rawEnd;
}

export const OUTSIDE_SPLIT_POINT: SplitPointResult = {
  offset: 0,
  wordIndex: 0,
  blocked: 'outside',
};

export function splitBlockedMessage(
  blocked: SplitBlockedReason,
  chapterTitle: string,
): string {
  switch (blocked) {
    case 'outside':
      return `That tap was outside this chapter. Tap in the text of \u201C${chapterTitle}\u201D.`;
    case 'empty':
      return 'One chapter would be empty.';
    case 'inFence':
      return "Can't split inside a poem, letter, chat or quote.";
  }
}

export function computeSplitPoint(content: string, rawOffset: number): SplitPointResult {
  let offset = rawOffset;
  const before = content[offset - 1];
  const after = content[offset];
  const betweenNonWhitespace =
    before !== undefined && after !== undefined && !/\s/.test(before) && !/\s/.test(after);

  if (betweenNonWhitespace) {
    let i = offset;
    while (i > 0 && !/\s/.test(content[i - 1] ?? '')) i--;
    offset = i;
  }

  const wordIndex = wordCount(content.slice(0, offset));

  const beforeEmpty = content.slice(0, offset).trim() === '';
  const afterEmpty = content.slice(offset).trim() === '';
  if (beforeEmpty || afterEmpty) {
    return { offset, wordIndex, blocked: 'empty' };
  }

  const ranges = closedFenceRanges(content);
  if (isInsideClosedFence(offset, ranges)) {
    return { offset, wordIndex, blocked: 'inFence' };
  }

  return { offset, wordIndex, blocked: null };
}
