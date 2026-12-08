import { describe, expect, it } from 'vitest';
import { detectChapters } from '../dovepress/chapterDetector';
import { mergeDerivedChapterMetadata } from '../dovepress/chapterMerge';
import type { Chapter } from '../dovepress/types';

const ONE_BODY = 'The first chapter begins on a quiet morning in the harbor town.';
const TWO_BODY = 'The second chapter opens with a storm rolling in off the grey sea.';
const THREE_BODY = 'The third chapter follows the fishing fleet home after the storm.';

function chapter(fields: Partial<Chapter> & Pick<Chapter, 'id' | 'title' | 'content'>): Chapter {
  return fields as Chapter;
}

const one = chapter({ id: 'ch-1', title: 'Chapter One', content: ONE_BODY, partId: 'p1', headingImageId: 'img-1' });
const two = chapter({ id: 'ch-2', title: 'Chapter Two', content: TWO_BODY, partId: 'p2', headingImageId: 'img-2' });

describe('mergeDerivedChapterMetadata content-anchor fallback', () => {
  it('matches a retitled chapter by content when counts are equal', () => {
    const derived = [
      chapter({ id: 'd-1', title: 'Chapter One', content: ONE_BODY }),
      chapter({ id: 'd-2', title: 'New Title', content: TWO_BODY }),
    ];
    const merged = mergeDerivedChapterMetadata(derived, [one, two]);
    expect(merged[1]!).toMatchObject({ id: 'ch-2', title: 'New Title', partId: 'p2', headingImageId: 'img-2' });
  });

  it('matches by content when counts differ, ignoring whitespace and text past 40 characters', () => {
    const three = chapter({ id: 'ch-3', title: 'Chapter Three', content: THREE_BODY });
    const derived = [
      chapter({ id: 'd-1', title: 'Chapter One', content: ONE_BODY }),
      chapter({
        id: 'd-2',
        title: 'New Title',
        content: `\n${TWO_BODY.replace('second chapter', 'second\n   chapter')} A new closing line.`,
      }),
    ];
    const merged = mergeDerivedChapterMetadata(derived, [one, two, three]);
    expect(merged[1]!).toMatchObject({ id: 'ch-2', partId: 'p2', headingImageId: 'img-2' });
  });

  it('never overrides a title match', () => {
    const derived = [
      chapter({ id: 'd-1', title: 'Chapter Two', content: ONE_BODY }),
      chapter({ id: 'd-2', title: 'Chapter One', content: TWO_BODY }),
    ];
    const merged = mergeDerivedChapterMetadata(derived, [one, two]);
    expect(merged.map((c) => c.id)).toEqual(['ch-2', 'ch-1']);
  });

  it('claims each previous chapter once and gives empty content no anchor', () => {
    const empty = chapter({ id: 'ch-e', title: 'Blank', content: '' });
    const derived = [
      chapter({ id: 'd-1', title: 'Chapter One', content: ONE_BODY }),
      chapter({ id: 'd-2', title: 'Copy A', content: TWO_BODY }),
      chapter({ id: 'd-3', title: 'Copy B', content: TWO_BODY }),
      chapter({ id: 'd-4', title: 'Untitled', content: '   ' }),
    ];
    const merged = mergeDerivedChapterMetadata(derived, [one, two, empty]);
    expect(merged[1]!.id).toBe('ch-2');
    expect(merged[2]!.id).toBe('d-3');
    expect(merged[2]!.partId).toBeUndefined();
    expect(merged[3]!.id).toBe('d-4');
  });

  it('keeps metadata when a heading is retyped through the empty "# " state', () => {
    const initial = detectChapters(`# Chapter One\n\n${ONE_BODY}\n\n# Chapter Two\n\n${TWO_BODY}\n`);
    expect(initial).toHaveLength(2);
    const previous: Chapter[] = [
      { ...initial[0]!, partId: 'p1', headingImageId: 'img-1' },
      { ...initial[1]!, partId: 'p2', headingImageId: 'img-2', includeInToc: false },
    ];

    const derivedMid = detectChapters(`# Chapter One\n\n${ONE_BODY}\n\n# \n\n${TWO_BODY}\n`);
    expect(derivedMid).toHaveLength(1);
    const mergedMid = mergeDerivedChapterMetadata(derivedMid, previous);

    const derivedFinal = detectChapters(`# Chapter One\n\n${ONE_BODY}\n\n# Storm Chapter\n\n${TWO_BODY}\n`);
    const mergedFinal = mergeDerivedChapterMetadata(derivedFinal, mergedMid);

    expect(mergedFinal[0]!).toMatchObject({ id: previous[0]!.id, partId: 'p1', headingImageId: 'img-1' });
    expect(mergedFinal[1]!).toMatchObject({
      id: previous[1]!.id,
      title: 'Storm Chapter',
      partId: 'p2',
      headingImageId: 'img-2',
      includeInToc: false,
    });
  });
});
