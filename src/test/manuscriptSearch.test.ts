import { describe, it, expect } from 'vitest';
import type { Chapter } from '../dovepress/types';
import {
  findInChapters,
  replaceInChapters,
  type SearchOptions,
} from '../dovepress/manuscriptSearch';

function ch(id: string, title: string, content: string, extra: Partial<Chapter> = {}): Chapter {
  return { id, title, content, order: 0, epigraph: '', subtitle: '', ...extra } as Chapter;
}

const CI: SearchOptions = { caseSensitive: false, wholeWord: false };
const CS: SearchOptions = { caseSensitive: true, wholeWord: false };
const WW: SearchOptions = { caseSensitive: true, wholeWord: true };

describe('findInChapters', () => {
  it('finds all case variants in chapter then content order, preserving casing', () => {
    const chapters = [
      ch('c1', 'Chapter One', 'Ann and ann plus ANN.'),
      ch('c2', 'Chapter Two', 'ann again'),
    ];
    expect(findInChapters(chapters, 'ann', CI)).toEqual([
      { chapterId: 'c1', chapterTitle: 'Chapter One', start: 0, end: 3, matchedText: 'Ann' },
      { chapterId: 'c1', chapterTitle: 'Chapter One', start: 8, end: 11, matchedText: 'ann' },
      { chapterId: 'c1', chapterTitle: 'Chapter One', start: 17, end: 20, matchedText: 'ANN' },
      { chapterId: 'c2', chapterTitle: 'Chapter Two', start: 0, end: 3, matchedText: 'ann' },
    ]);
  });

  it('case-sensitive finds only the exact casing', () => {
    const chapters = [ch('c1', 'T', 'Ann ann ANN')];
    expect(findInChapters(chapters, 'Ann', CS)).toEqual([
      { chapterId: 'c1', chapterTitle: 'T', start: 0, end: 3, matchedText: 'Ann' },
    ]);
  });

  it('whole-word excludes Anna/Annabelle/Joann; non-whole-word includes them', () => {
    const chapters = [ch('c1', 'T', 'Ann Anna Annabelle Joann Ann.')];
    expect(findInChapters(chapters, 'Ann', WW).map((m) => [m.start, m.end])).toEqual([
      [0, 3],
      [25, 28],
    ]);
    expect(findInChapters(chapters, 'ann', CI).map((m) => [m.start, m.end, m.matchedText])).toEqual([
      [0, 3, 'Ann'],
      [4, 7, 'Ann'],
      [9, 12, 'Ann'],
      [21, 24, 'ann'],
      [25, 28, 'Ann'],
    ]);
  });

  it('whole-word treats digits and underscores as word characters', () => {
    const chapters = [ch('c1', 'T', 'Ann_x Ann2 3Ann _Ann (Ann)')];
    expect(findInChapters(chapters, 'Ann', WW).map((m) => [m.start, m.end])).toEqual([[22, 25]]);
  });

  const literalCases: Array<[string, string, number[]]> = [
    ['*', '*italic*', [0, 7]],
    ['?', 'what? why?', [4, 9]],
    ['[', '[link](url) [x]', [0, 12]],
    ['(', 'f(x) (y)', [1, 5]],
    ['\\', 'a\\b \\c', [1, 4]],
    ['.', 'end. a.b', [3, 6]],
    ['a.c', 'abc a.c', [4]],
  ];
  for (const [query, content, starts] of literalCases) {
    it(`matches ${JSON.stringify(query)} literally, never as a regex`, () => {
      const matches = findInChapters([ch('c1', 'T', content)], query, CS);
      expect(matches.map((m) => [m.start, m.end, m.matchedText])).toEqual(
        starts.map((s) => [s, s + query.length, query]),
      );
    });
  }

  it('empty query returns no matches', () => {
    const chapters = [ch('c1', 'T', 'anything at all')];
    expect(findInChapters(chapters, '', CI)).toEqual([]);
    expect(findInChapters(chapters, '', WW)).toEqual([]);
  });

  it('does not return overlapping matches', () => {
    const matches = findInChapters([ch('c1', 'T', 'aaa')], 'aa', CS);
    expect(matches).toEqual([
      { chapterId: 'c1', chapterTitle: 'T', start: 0, end: 2, matchedText: 'aa' },
    ]);
  });

  it('searches content only, never title/epigraph/subtitle', () => {
    const chapters = [
      ch('c1', 'Zebra Title', 'plain body text', {
        epigraph: 'Zebra epigraph',
        subtitle: 'Zebra subtitle',
      }),
      ch('c2', 'Another Zebra', 'more plain text'),
    ];
    expect(findInChapters(chapters, 'zebra', CI)).toEqual([]);
    expect(findInChapters(chapters, 'Zebra', WW)).toEqual([]);
  });

  it('whole-word handles Unicode letters and markdown markers', () => {
    const chapters = [ch('c1', 'T', 'café caféine naïve *naïve*')];
    expect(findInChapters(chapters, 'café', { caseSensitive: false, wholeWord: true })).toEqual([
      { chapterId: 'c1', chapterTitle: 'T', start: 0, end: 4, matchedText: 'café' },
    ]);
    expect(
      findInChapters(chapters, 'naïve', { caseSensitive: false, wholeWord: true }).map((m) => [
        m.start,
        m.end,
        m.matchedText,
      ]),
    ).toEqual([
      [13, 18, 'naïve'],
      [20, 25, 'naïve'],
    ]);
  });
});

// ---------------------------------------------------------------------------
// Round-trip and replace-all serialization tests (H3 coverage)
// ---------------------------------------------------------------------------

import { serializeChaptersToMarkdown } from '../dovepress/chapterFormat';
import { detectChapters } from '../dovepress/chapterDetector';

describe('serialize→detect round-trip', () => {
  const originalChapters = [
    {
      id: 'c1',
      title: 'Chapter One',
      content: 'The quick brown fox jumps over the lazy dog.',
      order: 0,
      epigraph: '',
      subtitle: '',
    },
    {
      id: 'c2',
      title: 'Chapter Two',
      content: 'Another fox ran through the forest.\n\nSecond paragraph here.',
      order: 1,
      epigraph: '',
      subtitle: '',
    },
    {
      id: 'c3',
      title: 'Chapter Three',
      content: 'A short chapter.',
      order: 2,
      epigraph: 'To everything there is a season.',
      subtitle: 'The Last Chapter',
    },
  ];

  it('preserves chapter count, titles, and content through serialize→detect', () => {
    const raw = serializeChaptersToMarkdown(originalChapters);
    const detected = detectChapters(raw);

    expect(detected).toHaveLength(originalChapters.length);

    for (let i = 0; i < originalChapters.length; i++) {
      expect(detected[i]?.title).toBe(originalChapters[i]?.title);
      expect(detected[i]?.content).toBe(originalChapters[i]?.content);
    }
  });

  it('preserves epigraph and subtitle through serialize→detect', () => {
    const raw = serializeChaptersToMarkdown(originalChapters);
    const detected = detectChapters(raw);

    expect(detected[2]?.epigraph).toBe('To everything there is a season.');
    expect(detected[2]?.subtitle).toBe('The Last Chapter');
  });

  it('replace-all then serialize→detect preserves replaced text', () => {
    const result = replaceInChapters(originalChapters, 'fox', 'cat', {
      caseSensitive: false,
      wholeWord: false,
      replaceAll: true,
    });

    expect(result.replacements).toBe(2); // one in c1, one in c2

    const raw = serializeChaptersToMarkdown(result.chapters);
    const detected = detectChapters(raw);

    expect(detected).toHaveLength(originalChapters.length);
    expect(detected[0]?.content).toContain('cat');
    expect(detected[0]?.content).not.toContain('fox');
    expect(detected[1]?.content).toContain('cat');
    expect(detected[1]?.content).not.toContain('fox');
    // Titles must survive
    expect(detected[0]?.title).toBe('Chapter One');
    expect(detected[1]?.title).toBe('Chapter Two');
  });

  it('DOCUMENTS: replacement containing a "# " line splits the chapter on re-parse', () => {
    // H3 risk: if the replacement text contains a Markdown heading, detectChapters
    // will treat it as a new chapter boundary. This test DOCUMENTS that behavior
    // rather than asserting it does not happen, because the current code has no
    // guard against it. Callers should sanitize replacement text.
    const dangerousReplacement = 'wolf\n\n# Injected Chapter';
    const result = replaceInChapters(originalChapters, 'fox', dangerousReplacement, {
      caseSensitive: false,
      wholeWord: false,
      replaceAll: true,
    });

    const raw = serializeChaptersToMarkdown(result.chapters);
    const detected = detectChapters(raw);

    // The original had 3 chapters; each replaced "fox" adds a new heading,
    // so the re-parse produces MORE than 3 chapters. This is the data-loss trap.
    expect(detected.length).toBeGreaterThan(originalChapters.length);
    // Document the split: each injected heading becomes its own chapter title
    // (the rest of the replaced line rides along as the title text).
    const titles = detected.map((c) => c.title);
    expect(titles).toContain('Injected Chapter jumps over the lazy dog.');
    expect(titles).toContain('Injected Chapter ran through the forest.');
    // NOTE: this is a known defect. Replacement text containing "# " or "## "
    // at the start of a line will corrupt the chapter structure on the next
    // serialize→detect cycle. The modal does not validate replacement text.
  });
});

describe('replaceInChapters', () => {
  it('empty query returns the same array with zero replacements', () => {
    const chapters = [ch('c1', 'T', 'rose'), ch('c2', 'U', 'rose rose')];
    const result = replaceInChapters(chapters, '', 'x', { ...CI, replaceAll: true });
    expect(result.chapters).toBe(chapters);
    expect(result.replacements).toBe(0);
    expect(result.affectedChapterIds).toEqual([]);
  });

  it('replaces every match across chapters in chapter order', () => {
    const chapters = [
      ch('c1', 'One', 'rose and rose'),
      ch('c2', 'Two', 'a rose'),
      ch('c3', 'Three', 'no flowers here'),
    ];
    const result = replaceInChapters(chapters, 'rose', 'lily', { ...CI, replaceAll: true });
    expect(result.replacements).toBe(3);
    expect(result.affectedChapterIds).toEqual(['c1', 'c2']);
    expect(result.chapters.map((c) => c.content)).toEqual([
      'lily and lily',
      'a lily',
      'no flowers here',
    ]);
    expect(result.chapters[2]).toBe(chapters[2]);
  });

  it('single replace targets only the match at targetMatch in find order', () => {
    const chapters = [ch('c1', 'One', 'rose rose'), ch('c2', 'Two', 'rose')];
    const result = replaceInChapters(chapters, 'rose', 'lily', {
      ...CS,
      replaceAll: false,
      targetMatch: 1,
    });
    expect(result.replacements).toBe(1);
    expect(result.affectedChapterIds).toEqual(['c1']);
    expect(result.chapters[0]?.content).toBe('rose lily');
    expect(result.chapters[1]).toBe(chapters[1]);
    expect(result.chapters[1]?.content).toBe('rose');
  });

  for (const targetMatch of [undefined, -1, 5, 99]) {
    it(`single replace with targetMatch ${String(targetMatch)} changes nothing`, () => {
      const chapters = [ch('c1', 'One', 'rose rose'), ch('c2', 'Two', 'rose')];
      const result = replaceInChapters(chapters, 'rose', 'lily', {
        ...CS,
        replaceAll: false,
        ...(targetMatch === undefined ? {} : { targetMatch }),
      });
      expect(result.chapters).toBe(chapters);
      expect(result.replacements).toBe(0);
      expect(result.affectedChapterIds).toEqual([]);
    });
  }

  it('inserts the replacement literally, including $1, $& and backslashes', () => {
    const chapters = [ch('c1', 'T', 'a rose b')];
    const result = replaceInChapters(chapters, 'rose', '$1 and $& \\n', {
      ...CS,
      replaceAll: true,
    });
    expect(result.replacements).toBe(1);
    expect(result.chapters[0]?.content).toBe('a $1 and $& \\n b');
  });

  it('zero matches returns the input array unchanged', () => {
    const chapters = [ch('c1', 'T', 'rose'), ch('c2', 'U', 'daisy')];
    const result = replaceInChapters(chapters, 'tulip', 'lily', { ...CI, replaceAll: true });
    expect(result.chapters).toBe(chapters);
    expect(result.replacements).toBe(0);
    expect(result.affectedChapterIds).toEqual([]);
  });

  it('preserves all metadata on replaced chapters and reuses untouched ones', () => {
    const touched = ch('c1', 'The Title', 'a rose here', {
      order: 7,
      epigraph: 'An epigraph',
      subtitle: 'A subtitle',
      includeInToc: false,
    });
    const untouched = ch('c2', 'Other', 'nothing to see', { order: 8, includeInToc: true });
    const result = replaceInChapters([touched, untouched], 'rose', 'lily', {
      ...CS,
      replaceAll: true,
    });
    const out = result.chapters[0];
    expect(out).not.toBe(touched);
    expect(out?.content).toBe('a lily here');
    expect(out?.id).toBe('c1');
    expect(out?.title).toBe('The Title');
    expect(out?.order).toBe(7);
    expect(out?.epigraph).toBe('An epigraph');
    expect(out?.subtitle).toBe('A subtitle');
    expect(out?.includeInToc).toBe(false);
    expect(result.chapters[1]).toBe(untouched);
    expect(result.affectedChapterIds).toEqual(['c1']);
  });

  it('leaves markdown markers and scene breaks byte-identical', () => {
    const content =
      'A rose in *emphasis* and **bold**.\n\n[link](https://example.com)\n\n***\n\nThe rose.';
    const result = replaceInChapters([ch('c1', 'T', content)], 'rose', 'daisy', {
      ...CS,
      replaceAll: true,
    });
    expect(result.replacements).toBe(2);
    expect(result.chapters[0]?.content).toBe(
      'A daisy in *emphasis* and **bold**.\n\n[link](https://example.com)\n\n***\n\nThe daisy.',
    );
  });
});
