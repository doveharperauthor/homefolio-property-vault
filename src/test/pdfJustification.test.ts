import { describe, it, expect } from 'vitest';
import { renderStyledParagraphs } from '../dovepress/export';

type Drawn = { str: string; x: number; y: number };
type Doc = Parameters<typeof renderStyledParagraphs>[0];
type Opts = Parameters<typeof renderStyledParagraphs>[2];

// Monospace measurement model: every character (space included) is 6 units.
const CHAR = 6;
const NATURAL_SPACE = CHAR;

function makeDoc() {
  const drawn: Drawn[] = [];
  const pageCalls: string[] = [];
  const fake = {
    setFont(_family: string, _style: string): void {},
    setFontSize(_size: number): void {},
    getTextWidth(text: string): number { return text.length * CHAR; },
    getTextDimensions(text: string): { w: number; h: number } {
      return { w: text.length * CHAR, h: 12 };
    },
    text(str: string, x: number, y: number, _opts?: unknown): void {
      drawn.push({ str, x, y });
    },
    textWithLink(str: string, x: number, y: number, _opts?: unknown): void {
      drawn.push({ str, x, y });
    },
  };
  return { doc: fake as unknown as Doc, drawn, pageCalls };
}

function baseOpts(maxWidth: number, pageCalls: string[]): Opts {
  return {
    x: 0,
    y: 0,
    maxWidth,
    lineHeight: 12,
    pageH: 1000,
    margin: 50,
    bodyFont: 'Test',
    bodySize: 10,
    dropCaps: false,
    firstLineSmallCaps: false,
    paragraphIndent: false,
    sceneBreakOrnament: '***',
    finishPage: () => { pageCalls.push('finish'); },
    newPage: () => { pageCalls.push('new'); },
  };
}

/** Group drawn runs by baseline y, in draw order. */
function linesByY(drawn: Drawn[]): Drawn[][] {
  const map = new Map<number, Drawn[]>();
  for (const d of drawn) {
    const existing = map.get(d.y);
    if (existing) existing.push(d);
    else map.set(d.y, [d]);
  }
  return [...map.values()];
}

const endX = (d: Drawn): number => d.x + d.str.length * CHAR;
const gapAfter = (a: Drawn, b: Drawn): number => b.x - endX(a);

describe('PDF full justification', () => {
  it('expands inter-word spacing on intermediate lines to fill the target width', () => {
    // 4 x "word" (24 each) + 3 natural spaces (6 each) = 114 <= 120; a 5th word overflows.
    const para = Array.from({ length: 20 }, () => 'word').join(' ');
    const content = `${para}\n\n${para}`;
    const { doc, drawn, pageCalls } = makeDoc();
    renderStyledParagraphs(doc, content, baseOpts(120, pageCalls));

    const groups = linesByY(drawn);
    expect(groups.length).toBe(10); // 5 lines per paragraph

    // First line of each paragraph is a non-final (justified) line.
    for (const idx of [0, 5]) {
      const line = groups[idx]!;
      expect(line.length).toBe(4); // spaces are not drawn
      const last = line[line.length - 1]!;
      expect(Math.abs(endX(last) - 120)).toBeLessThanOrEqual(1);
      for (let i = 1; i < line.length; i++) {
        const gap = gapAfter(line[i - 1]!, line[i]!);
        expect(gap).toBeGreaterThan(NATURAL_SPACE);
      }
    }
  });

  it('keeps natural spacing on the final line of a paragraph', () => {
    const para = Array.from({ length: 20 }, () => 'word').join(' ');
    const content = `${para}\n\n${para}`;
    const { doc, drawn, pageCalls } = makeDoc();
    renderStyledParagraphs(doc, content, baseOpts(120, pageCalls));

    const groups = linesByY(drawn);
    expect(groups.length).toBe(10);

    for (const idx of [4, 9]) {
      const line = groups[idx]!;
      // Final lines render via the chunk path: one drawn string, single spaces.
      expect(line.length).toBe(1);
      expect(line[0]!.str).toBe('word word word word');
      expect(line[0]!.x).toBe(0);
      expect(endX(line[0]!)).toBe(4 * 24 + 3 * NATURAL_SPACE);
    }
  });

  it('does not shift or expand a line containing a single word and no spaces', () => {
    const w1 = 'x'.repeat(17);
    const w2 = 'y'.repeat(17);
    const w3 = 'z'.repeat(17);
    // Line 0: "cc" + space + w1 = 120 exactly. Line 1: w2 alone. Line 2: w3 alone.
    const content = `cc ${w1} ${w2} ${w3}`;
    const { doc, drawn, pageCalls } = makeDoc();
    renderStyledParagraphs(doc, content, baseOpts(120, pageCalls));

    const groups = linesByY(drawn);
    expect(groups.length).toBe(3);

    const single = groups[1]!;
    expect(single.length).toBe(1);
    expect(single[0]!.str).toBe(w2);
    expect(single[0]!.x).toBe(0); // natural line start, no shift

    const finalLine = groups[2]!;
    expect(finalLine.length).toBe(1);
    expect(finalLine[0]!.str).toBe(w3);
    expect(finalLine[0]!.x).toBe(0);
  });

  it('leaves natural spacing untouched when justify is explicitly false', () => {
    const para = Array.from({ length: 20 }, () => 'word').join(' ');
    const { doc, drawn, pageCalls } = makeDoc();
    const opts = baseOpts(120, pageCalls);
    renderStyledParagraphs(doc, para, { ...opts, justify: false });

    const groups = linesByY(drawn);
    expect(groups.length).toBe(5);
    // First line renders via the chunk path: one drawn string, single spaces.
    const first = groups[0]!;
    expect(first.length).toBe(1);
    expect(first[0]!.str).toBe('word word word word');
    expect(first[0]!.x).toBe(0);
    expect(endX(first[0]!)).toBe(4 * 24 + 3 * NATURAL_SPACE);
  });

  it('clamps stretched spaces to at most 2.5x the natural space width', () => {
    // maxWidth 600: two 40-char words = 240 + 6 + 240 = 486; extraSpace = 114 over 1 space.
    const words = ['a', 'b', 'c', 'd'].map(ch => ch.repeat(40));
    const content = words.join(' ');
    const { doc, drawn, pageCalls } = makeDoc();
    renderStyledParagraphs(doc, content, baseOpts(600, pageCalls));

    const groups = linesByY(drawn);
    expect(groups.length).toBe(2);

    const first = groups[0]!;
    expect(first.length).toBe(2);
    const gap = gapAfter(first[0]!, first[1]!);
    expect(gap).toBeGreaterThan(NATURAL_SPACE);
    expect(gap).toBeLessThanOrEqual(NATURAL_SPACE + NATURAL_SPACE * 2.5 + 1e-6);
    expect(gap).toBeCloseTo(21, 6);
    expect(endX(first[1]!)).toBeLessThanOrEqual(600);

    const last = groups[1]!;
    // Final line: one chunk, single natural space between the words.
    expect(last.length).toBe(1);
    expect(last[0]!.str).toBe(words[2] + ' ' + words[3]);
    expect(last[0]!.x).toBe(0);
  });
});