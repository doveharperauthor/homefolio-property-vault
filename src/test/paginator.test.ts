import { describe, it, expect } from 'vitest';
import {
  paginateChapter,
  paginateSequence,
  estimateBlockLines,
  type LineMetrics,
} from '../dovepress/paginator';
import { parseContentBlocks } from '../dovepress/narrativeBlocks';
import type { NarrativeBlock } from '../dovepress/narrativeBlocks';
import type { ThemeSettings, Chapter, BookPart } from '../dovepress/types';
import type { ReadingItem, MatterPage } from '../dovepress/frontMatter';

// Minimal theme stub: only the fields paginator.ts reads are set.
const makeTheme = (overrides: Partial<ThemeSettings> = {}): ThemeSettings =>
  ({
    bodyFontSize: 10,
    lineSpacing: 1.2,
    paragraphIndent: false,
    rectoChapterStarts: false,
    ...overrides,
  } as unknown as ThemeSettings);

const makeChapter = (title: string, content: string): Chapter =>
  ({ id: `c-${title}`, title, content, order: 0 } as unknown as Chapter);

const chapterItem = (title: string, content: string): ReadingItem =>
  ({ kind: 'chapter', chapter: makeChapter(title, content), effectivePart: null } as ReadingItem);

const otherItem = (kind: 'title' | 'half-title' | 'part' | 'matter'): ReadingItem => {
  if (kind === 'part') {
    return {
      kind: 'part',
      part: { id: 'p1', title: 'Part One', number: 1, order: 0 } as BookPart,
    };
  }
  if (kind === 'matter') {
    return {
      kind: 'matter',
      page: { kind: 'copyright', label: 'Copyright', value: '' } as MatterPage,
    };
  }
  return { kind } as ReadingItem;
};

const paragraphs = (count: number, length: number) =>
  Array.from({ length: count }, () => 'x'.repeat(length)).join('\n\n');

describe('estimateBlockLines', () => {
  const metrics: LineMetrics = { charsPerLine: 40, linesPerPage: 100, paragraphIndent: false };

  it('paragraph: text-length based + 1 when no paragraph indent', () => {
    const block: NarrativeBlock = { kind: 'paragraph', text: 'x'.repeat(85) };
    expect(estimateBlockLines(block, metrics)).toBe(4);
  });

  it('paragraph: no +1 when paragraph indent is on', () => {
    const block: NarrativeBlock = { kind: 'paragraph', text: 'x'.repeat(85) };
    expect(estimateBlockLines(block, { ...metrics, paragraphIndent: true })).toBe(3);
  });

  it('paragraph with subhead adds 2 lines', () => {
    const block: NarrativeBlock = {
      kind: 'paragraph',
      text: 'x'.repeat(40),
      subhead: { level: 2, text: 'A section' },
    };
    expect(estimateBlockLines(block, metrics)).toBe(1 + 1 + 2);
  });

  it('verse/letter/chat: per-line based + 1 regardless of indent', () => {
    const verse: NarrativeBlock = { kind: 'verse', lines: ['x'.repeat(85)], stanzas: [['x'.repeat(85)]] };
    expect(estimateBlockLines(verse, metrics)).toBe(4);
    const letter: NarrativeBlock = { kind: 'letter', text: 'x'.repeat(85), paragraphs: ['x'.repeat(85)] };
    expect(estimateBlockLines(letter, metrics)).toBe(4);
    const chat: NarrativeBlock = {
      kind: 'chat',
      messages: [{ sender: 'left', text: 'x'.repeat(85) }],
    };
    expect(estimateBlockLines(chat, metrics)).toBe(4);
  });

  it('scene-break is fixed at 2, image at 12', () => {
    expect(estimateBlockLines({ kind: 'scene-break', text: '***' }, metrics)).toBe(2);
    expect(
      estimateBlockLines(
        { kind: 'image', token: { imageId: 'img1', altText: '', alignment: 'center' } },
        metrics,
      ),
    ).toBe(12);
  });
});

describe('paginateChapter', () => {
  const theme = makeTheme();
  // bodyFontSize 10, lineSpacing 1.2 -> charWidth 5, lineHeight 12
  const contentWidthPx = 200; // charsPerLine = 40
  const contentHeightPx = 120; // linesPerPage = 10

  it('fits short content on exactly one page', () => {
    const content = 'x'.repeat(40);
    const result = paginateChapter(content, theme, contentWidthPx, contentHeightPx);
    const blocks = parseContentBlocks(content);
    expect(result).toEqual([{ start: 0, end: blocks.length }]);
    expect(result.length).toBe(1);
  });

  it('paginates long content across multiple pages, every page fits linesPerPage', () => {
    const content = paragraphs(30, 40);
    const result = paginateChapter(content, theme, contentWidthPx, contentHeightPx);
    const blocks = parseContentBlocks(content);

    expect(result.length).toBeGreaterThan(1);

    const metrics: LineMetrics = { charsPerLine: 40, linesPerPage: 10, paragraphIndent: false };
    for (const page of result) {
      const lines = blocks
        .slice(page.start, page.end)
        .reduce((sum, block) => sum + estimateBlockLines(block, metrics), 0);
      expect(lines).toBeLessThanOrEqual(10);
    }
  });

  it('never splits a block: page ranges align end-to-start', () => {
    const content = paragraphs(30, 40);
    const result = paginateChapter(content, theme, contentWidthPx, contentHeightPx);
    expect(result[0]?.start).toBe(0);
    for (let i = 0; i < result.length - 1; i++) {
      expect(result[i]?.end).toBe(result[i + 1]?.start);
    }
    const blocks = parseContentBlocks(content);
    expect(result[result.length - 1]?.end).toBe(blocks.length);
  });

  it('empty content produces exactly one page', () => {
    const result = paginateChapter('', theme, contentWidthPx, contentHeightPx);
    expect(result).toEqual([{ start: 0, end: 0 }]);
  });
});

describe('paginateSequence', () => {
  const pageWidth = 400; // charsPerLine = 80
  const pageHeight = 200; // linesPerPage = 16

  it('gives non-chapter items exactly one page each', () => {
    const items = [otherItem('title'), otherItem('half-title'), otherItem('part'), otherItem('matter')];
    const pages = paginateSequence(items, makeTheme(), pageWidth, pageHeight);
    expect(pages.length).toBe(4);
    for (const page of pages) {
      expect(page.kind).toBe('other');
      expect(page.blockStart).toBe(0);
      expect(page.blockEnd).toBe(-1);
    }
  });

  it('inserts a blank page before a chapter that would open on an even page when rectoChapterStarts is on', () => {
    const items = [chapterItem('Chapter One', 'x'.repeat(60)), chapterItem('Chapter Two', 'x'.repeat(60))];
    const pages = paginateSequence(items, makeTheme({ rectoChapterStarts: true }), pageWidth, pageHeight);

    expect(pages[0]?.kind).toBe('chapter');
    expect(pages[0]?.chapterTitle).toBe('Chapter One');
    expect(pages[1]?.kind).toBe('other');
    expect(pages[1]?.isBlank).toBe(true);
    expect(pages[2]?.kind).toBe('chapter');
    expect(pages[2]?.chapterTitle).toBe('Chapter Two');
    expect(pages.length).toBe(3);
  });

  it('inserts no blank page when rectoChapterStarts is off', () => {
    const items = [chapterItem('Chapter One', 'x'.repeat(60)), chapterItem('Chapter Two', 'x'.repeat(60))];
    const pages = paginateSequence(items, makeTheme({ rectoChapterStarts: false }), pageWidth, pageHeight);
    expect(pages.length).toBe(2);
    expect(pages.every((p) => !p.isBlank)).toBe(true);
  });

  it('gives an empty chapter exactly one page', () => {
    const items = [chapterItem('Empty', '')];
    const pages = paginateSequence(items, makeTheme(), pageWidth, pageHeight);
    expect(pages.length).toBe(1);
    expect(pages[0]?.blockStart).toBe(0);
    expect(pages[0]?.blockEnd).toBe(0);
  });

  it('after the last page of chapter N comes page 1 of chapter N+1', () => {
    const longContent = paragraphs(30, 40);
    const items = [chapterItem('Chapter One', longContent), chapterItem('Chapter Two', 'x'.repeat(60))];
    const pages = paginateSequence(items, makeTheme(), pageWidth, pageHeight);
    const firstOfTwo = pages.findIndex((p) => p.chapterTitle === 'Chapter Two');
    // Chapter One spans more than one page.
    expect(firstOfTwo).toBeGreaterThan(1);
    const lastOfOne = pages[firstOfTwo - 1];
    expect(lastOfOne?.chapterTitle).toBe('Chapter One');
    expect(lastOfOne?.blockEnd).toBe(parseContentBlocks(longContent).length);
    expect(pages[firstOfTwo]?.blockStart).toBe(0);
    expect(pages[firstOfTwo]?.kind).toBe('chapter');
  });
});
