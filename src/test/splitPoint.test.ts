import { describe, it, expect } from 'vitest';
import { computeSplitPoint } from '../dovepress/splitPoint';

function wordCount(text: string): number {
  if (!text.trim()) return 0;
  return text.trim().split(/\s+/).length;
}

// Old-modal offset = raw selectionStart, no snap.
function oldModalOffset(rawOffset: number): number {
  return rawOffset;
}

const fixture =
  'The quick brown fox jumps over the lazy dog. ' +
  'It runs through the forest and the field.';

describe('computeSplitPoint parity', () => {
  const wordStarts: number[] = [];
  let i = 0;
  while (i < fixture.length && wordStarts.length < 20) {
    if (i === 0 || (/\s/.test(fixture[i - 1] ?? '') && !/\s/.test(fixture[i] ?? ''))) {
      wordStarts.push(i);
    }
    i++;
  }

  it('matches old modal offset at word starts', () => {
    for (const ws of wordStarts) {
      const result = computeSplitPoint(fixture, ws);
      expect(result.offset).toBe(oldModalOffset(ws));
      expect(result.wordIndex).toBe(wordCount(fixture.slice(0, ws)));
    }
  });
});

describe('computeSplitPoint snap', () => {
  it('snaps mid-word offset to word start', () => {
    const midWord = fixture.indexOf('quick') + 2;
    const result = computeSplitPoint(fixture, midWord);
    expect(result.offset).toBe(fixture.indexOf('quick'));
  });

  it('leaves whitespace offset unchanged', () => {
    const space = fixture.indexOf(' ');
    const result = computeSplitPoint(fixture, space);
    expect(result.offset).toBe(space);
  });
});

describe('computeSplitPoint fences', () => {
  const verseFence = 'Before text.\n```verse\nline one\nline two\n```\nAfter text.';
  const letterFence = 'Before text.\n```letter\nDear X,\nhello\n```\nAfter text.';
  const chatFence = 'Before text.\n```chat\n- a\n- b\n```\nAfter text.';

  it('blocks split inside verse fence', () => {
    const inside = verseFence.indexOf('line one') + 2;
    expect(computeSplitPoint(verseFence, inside).blocked).toBe('inFence');
  });

  it('blocks split inside letter fence', () => {
    const inside = letterFence.indexOf('hello') + 2;
    expect(computeSplitPoint(letterFence, inside).blocked).toBe('inFence');
  });

  it('blocks split inside chat fence', () => {
    const inside = chatFence.indexOf('- b') + 1;
    expect(computeSplitPoint(chatFence, inside).blocked).toBe('inFence');
  });

  it('allows split right before opener', () => {
    const beforeOpener = verseFence.indexOf('```verse');
    const result = computeSplitPoint(verseFence, beforeOpener);
    expect(result.blocked).not.toBe('inFence');
  });

  it('allows split right after closer', () => {
    const closerEnd = verseFence.indexOf('```\nAfter') + 4; // just after closer line + newline
    const result = computeSplitPoint(verseFence, closerEnd);
    expect(result.blocked).not.toBe('inFence');
  });

  it('does not block unclosed fence', () => {
    const unclosed = 'Before text.\n```verse\nline one\nline two with no closer at all here';
    const inside = unclosed.indexOf('line two') + 2;
    const result = computeSplitPoint(unclosed, inside);
    expect(result.blocked).not.toBe('inFence');
  });
});

describe('computeSplitPoint empty', () => {
  it('blocks offset 0', () => {
    expect(computeSplitPoint(fixture, 0).blocked).toBe('empty');
  });

  it('blocks offset at end', () => {
    expect(computeSplitPoint(fixture, fixture.length).blocked).toBe('empty');
  });
});
