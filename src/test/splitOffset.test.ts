import { describe, expect, it } from 'vitest';
import { detectChapters } from '../dovepress/chapterDetector';
import { computeSplitPoint } from '../dovepress/splitPoint';
import {
  buildChapterRawMaps,
  contentToRawOffset,
  getChapterRawMap,
  pointRawOffset,
  rawToContentOffset,
} from '../dovepress/splitOffset';
import type { Chapter } from '../dovepress/types';

function stateChapters(raw: string): Chapter[] {
  return detectChapters(raw);
}

describe('splitOffset (Step 8)', () => {
  it('assembled content matches detectChapters for every shape', () => {
    const manuscripts = [
      '# Chapter One\n\nFirst para here.\n\n# Chapter Two\n\nSecond para here.\n',
      '# Chapter One\n\n> A wise quote.\n\n*Subtitle here*\n\nBody text here.\n',
      'For my family.\n\n# Chapter One\n\nBody text.\n',
      'Just some text here.\n\nMore text.\n',
      '# Chapter One\n\nOne.\n\n# Chapter One\n\nTwo.\n',
      '# Empty\n\n\n# Next\n\nText.\n',
      '# Chapter One\n\n```verse\nLine one\nLine two\n```\n\nAfter the poem.\n',
      '',
    ];
    for (const raw of manuscripts) {
      const maps = buildChapterRawMaps(raw);
      const live = detectChapters(raw);
      expect(maps.map((m) => m.content)).toEqual(live.map((c) => c.content));
      expect(maps.map((m) => m.title)).toEqual(live.map((c) => c.title));
    }
  });

  it('plain chapters: body start maps to 0, mid-body round-trips', () => {
    const raw = '# Chapter One\n\nFirst para here.\n\n# Chapter Two\n\nSecond para here.\n';
    const chapters = stateChapters(raw);
    const map = getChapterRawMap(raw, chapters, chapters[0]?.id ?? '');
    expect(map).not.toBeNull();
    if (!map) return;
    const bodyStart = raw.indexOf('First para');
    expect(rawToContentOffset(map, bodyStart)).toBe(0);
    expect(contentToRawOffset(map, 0)).toBe(bodyStart);
    // Inside 'para' (raw bodyStart + 7): content offset 7.
    expect(rawToContentOffset(map, bodyStart + 7)).toBe(7);
    expect(contentToRawOffset(map, 7)).toBe(bodyStart + 7);
    // Past the body end clamps to the content length.
    expect(rawToContentOffset(map, raw.length)).toBe(map.contentLength);
    expect(contentToRawOffset(map, map.contentLength)).toBe(bodyStart + 'First para here.'.length);
  });

  it('epigraph + subtitle gap maps to the body start', () => {
    const raw = '# Chapter One\n\n> A wise quote.\n\n*Subtitle here*\n\nBody text here.\n';
    const chapters = stateChapters(raw);
    const map = getChapterRawMap(raw, chapters, chapters[0]?.id ?? '');
    expect(map).not.toBeNull();
    if (!map) return;
    expect(map.content).toBe('Body text here.');
    const bodyStart = raw.indexOf('Body text');
    expect(contentToRawOffset(map, 0)).toBe(bodyStart);
    // Caret on the epigraph line lands at the body start.
    expect(rawToContentOffset(map, raw.indexOf('wise quote'))).toBe(0);
    // Caret on the subtitle line lands at the body start.
    expect(rawToContentOffset(map, raw.indexOf('Subtitle'))).toBe(0);
    // Caret on the heading line lands at the body start.
    expect(rawToContentOffset(map, raw.indexOf('Chapter One'))).toBe(0);
  });

  it('pre-heading text is chapter 1 content offset 0; body follows the inserted gap', () => {
    const raw = 'For my family.\n\n# Chapter One\n\nBody text.\n';
    const chapters = stateChapters(raw);
    const map = getChapterRawMap(raw, chapters, chapters[0]?.id ?? '');
    expect(map).not.toBeNull();
    if (!map) return;
    expect(map.content).toBe('For my family.\n\nBody text.');
    expect(contentToRawOffset(map, 0)).toBe(0);
    expect(rawToContentOffset(map, 5)).toBe(5);
    const bodyStart = raw.indexOf('Body text');
    expect(contentToRawOffset(map, 'For my family.'.length + 2)).toBe(bodyStart);
    expect(rawToContentOffset(map, bodyStart)).toBe('For my family.'.length + 2);
    // Caret in the heading gap maps to the body start.
    expect(rawToContentOffset(map, raw.indexOf('Chapter One'))).toBe('For my family.'.length + 2);
  });

  it('no headings: single chapter matches by position even when renamed', () => {
    const raw = 'Just some text here.\n\nMore text.\n';
    const renamed: Chapter[] = [
      { id: 'x1', title: 'Renamed', content: 'Just some text here.\n\nMore text.', order: 0 },
    ];
    const map = getChapterRawMap(raw, renamed, 'x1');
    expect(map).not.toBeNull();
    expect(map?.content).toBe('Just some text here.\n\nMore text.');
    expect(contentToRawOffset(map as NonNullable<typeof map>, 0)).toBe(0);
  });

  it('duplicate titles match by occurrence', () => {
    const raw = '# Chapter One\n\nOne.\n\n# Chapter One\n\nTwo.\n';
    const chapters = stateChapters(raw);
    const first = getChapterRawMap(raw, chapters, chapters[0]?.id ?? '');
    const second = getChapterRawMap(raw, chapters, chapters[1]?.id ?? '');
    expect(first?.content).toBe('One.');
    expect(second?.content).toBe('Two.');
  });

  it('caret inside a verse fence blocks as inFence; mid-word snaps to word start', () => {
    const raw = '# Chapter One\n\n```verse\nLine one\nLine two\n```\n\nAfter the poem.\n';
    const chapters = stateChapters(raw);
    const map = getChapterRawMap(raw, chapters, chapters[0]?.id ?? '');
    expect(map).not.toBeNull();
    if (!map) return;
    const chapter = chapters[0] as Chapter;
    const fenceCaret = raw.indexOf('Line two');
    const point = computeSplitPoint(chapter.content, rawToContentOffset(map, fenceCaret));
    expect(point.blocked).toBe('inFence');
    // Mid-word in 'After': caret between 'Aft|er' snaps to the word start.
    const afterCaret = raw.indexOf('After the poem') + 3;
    const afterPoint = computeSplitPoint(chapter.content, rawToContentOffset(map, afterCaret));
    expect(afterPoint.blocked).toBeNull();
    expect(chapter.content.slice(afterPoint.offset, afterPoint.offset + 5)).toBe('After');
  });
});

describe('getChapterRawMap mis-split guard', () => {
  function stateFrom(
    raw: string,
    override?: (c: Chapter, i: number) => Partial<Chapter>,
  ): Chapter[] {
    return detectChapters(raw).map((c, i) => ({ ...c, ...(override?.(c, i) ?? {}) }));
  }

  const cases: Array<{ name: string; raw: string; parserContent: string; bodyStart: string }> = [
    {
      name: 'opening "> …" line',
      raw: '# One\n> A line that opens the chapter.\n\nBody text here.\n\n# Two\nSecond body.',
      parserContent: '> A line that opens the chapter.\n\nBody text here.',
      bodyStart: 'Body text here.',
    },
    {
      name: 'short "*…*" line',
      raw: '# One\n*A short subtitle*\n\nBody text here.\n\n# Two\nSecond body.',
      parserContent: '*A short subtitle*\n\nBody text here.',
      bodyStart: 'Body text here.',
    },
    {
      name: 'leading blank lines',
      raw: '# One\n\n\nBody text here.\n\n# Two\nSecond body.',
      parserContent: '\n\nBody text here.',
      bodyStart: 'Body text here.',
    },
  ];

  for (const c of cases) {
    it(`${c.name}: parser content ≠ detector content → null`, () => {
      const detected = detectChapters(c.raw);
      expect(detected[0]!.content).not.toBe(c.parserContent); // precondition
      const chapters = stateFrom(c.raw, (_, i) => (i === 0 ? { content: c.parserContent } : {}));
      expect(getChapterRawMap(c.raw, chapters, chapters[0]!.id)).toBeNull();
      // The sibling still maps.
      expect(getChapterRawMap(c.raw, chapters, chapters[1]!.id)).not.toBeNull();
    });

    it(`${c.name}: parser content = detector content → map works`, () => {
      const chapters = stateFrom(c.raw);
      const map = getChapterRawMap(c.raw, chapters, chapters[0]!.id);
      expect(map).not.toBeNull();
      expect(map!.content).toBe(chapters[0]!.content);
      const rawBody = c.raw.indexOf(c.bodyStart);
      expect(contentToRawOffset(map!, 0)).toBe(rawBody);
      expect(rawToContentOffset(map!, rawBody + 4)).toBe(4);
    });
  }

  it('pre-heading prefix (inserted \\n\\n gap) still maps when content agrees', () => {
    // Two-piece map: prefix piece + body piece with the detector-inserted
    // '\\n\\n' between them (no raw position for the gap).
    const raw = 'For my family.\n\n# Chapter One\n\nBody text.\n';
    const chapters = stateFrom(raw);
    const map = getChapterRawMap(raw, chapters, chapters[0]!.id);
    expect(map).not.toBeNull();
    expect(map!.pieces).toHaveLength(2);
    expect(contentToRawOffset(map!, map!.content.indexOf('Body text.'))).toBe(
      raw.indexOf('Body text.'),
    );
  });
});

describe('pointRawOffset', () => {
  const raw = '# One\nBody text here.';
  const chapters = detectChapters(raw);
  const map = getChapterRawMap(raw, chapters, chapters[0]!.id);

  it('maps an in-chapter point', () => {
    expect(pointRawOffset(map, { offset: 5, blocked: null })).toBe(raw.indexOf('Body') + 5);
  });
  it('returns null for an outside tap instead of the chapter start', () => {
    expect(pointRawOffset(map, { offset: 0, blocked: 'outside' })).toBeNull();
  });
  it('returns null with no point or no map', () => {
    expect(pointRawOffset(map, null)).toBeNull();
    expect(pointRawOffset(null, { offset: 0, blocked: null })).toBeNull();
  });
});
