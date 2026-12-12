import { describe, expect, it } from 'vitest';
import {
  computeSplitPoint,
  isOutsideChapterSpan,
  OUTSIDE_SPLIT_POINT,
  splitBlockedMessage,
  type SplitBlockedReason,
} from '../dovepress/splitPoint';

describe('isOutsideChapterSpan', () => {
  const span = { rawStart: 10, rawEnd: 20 };

  it('is true one before rawStart', () => {
    expect(isOutsideChapterSpan(9, span)).toBe(true);
  });

  it('is false at rawStart (inclusive)', () => {
    expect(isOutsideChapterSpan(10, span)).toBe(false);
  });

  it('is false mid-span', () => {
    expect(isOutsideChapterSpan(15, span)).toBe(false);
  });

  it('is false at rawEnd (inclusive)', () => {
    expect(isOutsideChapterSpan(20, span)).toBe(false);
  });

  it('is true one past rawEnd', () => {
    expect(isOutsideChapterSpan(21, span)).toBe(true);
  });

  it('handles a single-char span (rawStart === rawEnd)', () => {
    const one = { rawStart: 5, rawEnd: 5 };
    expect(isOutsideChapterSpan(4, one)).toBe(true);
    expect(isOutsideChapterSpan(5, one)).toBe(false);
    expect(isOutsideChapterSpan(6, one)).toBe(true);
  });
});

describe('splitBlockedMessage', () => {
  // Record<SplitBlockedReason, …> fails to compile if a reason is added without a case here.
  const EXPECTED: Record<SplitBlockedReason, (title: string) => string> = {
    outside: (t) => `That tap was outside this chapter. Tap in the text of \u201C${t}\u201D.`,
    empty: () => 'One chapter would be empty.',
    inFence: () => "Can't split inside a poem, letter, chat or quote.",
  };

  for (const reason of Object.keys(EXPECTED) as SplitBlockedReason[]) {
    it(`returns the exact readout literal for '${reason}'`, () => {
      expect(splitBlockedMessage(reason, 'The Long Road')).toBe(EXPECTED[reason]('The Long Road'));
    });
  }

  it("uses curly quotes around the title for 'outside'", () => {
    const msg = splitBlockedMessage('outside', 'Ch 3');
    expect(msg).toBe('That tap was outside this chapter. Tap in the text of “Ch 3”.');
    expect(msg).not.toContain('"');
  });

  it("uses a straight ASCII apostrophe for 'inFence'", () => {
    expect(splitBlockedMessage('inFence', 'x')).toContain("Can\u0027t");
  });

  it('ignores the title for non-outside reasons', () => {
    expect(splitBlockedMessage('empty', 'A')).toBe(splitBlockedMessage('empty', 'B'));
    expect(splitBlockedMessage('inFence', 'A')).toBe(splitBlockedMessage('inFence', 'B'));
  });
});

describe('OUTSIDE_SPLIT_POINT', () => {
  it('has the expected shape', () => {
    expect(OUTSIDE_SPLIT_POINT).toStrictEqual({ offset: 0, wordIndex: 0, blocked: 'outside' });
  });
});

describe('computeSplitPoint boundary interplay', () => {
  const content = 'Hello world';

  it("reports 'empty', not 'outside', at offset 0", () => {
    expect(computeSplitPoint(content, 0)).toStrictEqual({
      offset: 0,
      wordIndex: 0,
      blocked: 'empty',
    });
  });

  it("reports 'empty' at content end", () => {
    expect(computeSplitPoint(content, content.length)).toStrictEqual({
      offset: content.length,
      wordIndex: 2,
      blocked: 'empty',
    });
  });

  it("never returns 'outside' (outside is decided by span)", () => {
    for (let o = 0; o <= content.length; o++) {
      expect(computeSplitPoint(content, o).blocked).not.toBe('outside');
    }
  });
});
