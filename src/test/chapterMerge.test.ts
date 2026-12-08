import { describe, it, expect } from 'vitest';
import { mergeDerivedChapterMetadata } from '../dovepress/chapterMerge';
import type { Chapter } from '../dovepress/types';

const ch = (id: string, title: string, extra: Partial<Chapter> = {}): Chapter => ({
  id,
  title,
  content: 'body',
  order: 0,
  ...extra,
});

describe('mergeDerivedChapterMetadata', () => {
  it('inherits metadata from a title match and keeps content, title and order from derived', () => {
    const placement = 'above' as unknown as Chapter['headingImagePlacement'];
    const previous = [
      ch('prev-1', '  Alpha ', {
        content: 'old body',
        order: 7,
        partId: 'part-1',
        headingImageId: 'img-1',
        headingImagePlacement: placement,
        includeInToc: false,
      }),
    ];
    const derived = [ch('derived-1', 'Alpha', { content: 'new body', order: 3 })];

    const merged = mergeDerivedChapterMetadata(derived, previous)[0]!;

    expect(merged.id).toBe('prev-1');
    expect(merged.partId).toBe('part-1');
    expect(merged.headingImageId).toBe('img-1');
    expect(merged.headingImagePlacement).toBe(placement);
    expect(merged.includeInToc).toBe(false);
    expect(merged.title).toBe('Alpha');
    expect(merged.content).toBe('new body');
    expect(merged.order).toBe(3);
  });

  it('carries metadata across a rename in place via the same-index fallback', () => {
    const previous = [
      ch('a1', 'Alpha', { partId: 'p1' }),
      ch('b1', 'Beta', { partId: 'p2', headingImageId: 'img-b' }),
    ];
    const derived = [ch('d1', 'Alpha'), ch('d2', 'Gamma')];

    const merged = mergeDerivedChapterMetadata(derived, previous);

    expect(merged[0]!.id).toBe('a1');
    expect(merged[1]!.id).toBe('b1');
    expect(merged[1]!.title).toBe('Gamma');
    expect(merged[1]!.partId).toBe('p2');
    expect(merged[1]!.headingImageId).toBe('img-b');
  });

  it('keeps metadata on remaining chapters when a chapter is deleted', () => {
    const previous = [
      ch('a', 'Alpha', { partId: 'p1' }),
      ch('b', 'Beta', { partId: 'p2', headingImageId: 'img-b' }),
      ch('c', 'Gamma', { partId: 'p3' }),
    ];
    const derived = [ch('d1', 'Alpha'), ch('d3', 'Gamma')];

    const merged = mergeDerivedChapterMetadata(derived, previous);

    expect(merged.map((c) => c.id)).toEqual(['a', 'c']);
    expect(merged.map((c) => c.partId)).toEqual(['p1', 'p3']);
    expect(merged.some((c) => c.partId === 'p2')).toBe(false);
    expect(merged.some((c) => c.headingImageId === 'img-b')).toBe(false);
  });

  it('leaves an inserted chapter unchanged and keeps metadata on existing chapters', () => {
    const previous = [ch('a', 'Alpha', { partId: 'p1' }), ch('b', 'Beta', { partId: 'p2' })];
    const derived = [ch('new-1', 'Prologue'), ch('d1', 'Alpha'), ch('d2', 'Beta')];

    const merged = mergeDerivedChapterMetadata(derived, previous);

    expect(merged[0]!.id).toBe('new-1');
    expect('partId' in merged[0]!).toBe(false);
    expect(merged[1]!.id).toBe('a');
    expect(merged[1]!.partId).toBe('p1');
    expect(merged[2]!.id).toBe('b');
    expect(merged[2]!.partId).toBe('p2');
  });

  it('matches duplicate titles by occurrence order', () => {
    const previous = [ch('a1', 'A', { partId: 'p1' }), ch('a2', 'A', { partId: 'p2' })];
    const derived = [ch('d1', 'A'), ch('d2', 'A')];

    const merged = mergeDerivedChapterMetadata(derived, previous);

    expect(merged.map((c) => c.id)).toEqual(['a1', 'a2']);
    expect(merged.map((c) => c.partId)).toEqual(['p1', 'p2']);
  });

  it('preserves a null partId', () => {
    const previous = [ch('a', 'Alpha', { partId: null })];
    const derived = [ch('d1', 'Alpha')];

    const merged = mergeDerivedChapterMetadata(derived, previous)[0]!;

    expect('partId' in merged).toBe(true);
    expect(merged.partId).toBeNull();
  });

  it('does not add optional keys that are absent on the previous chapter', () => {
    const previous = [ch('a', 'Alpha', { partId: 'p1' })];
    const derived = [ch('d1', 'Alpha')];

    const merged = mergeDerivedChapterMetadata(derived, previous)[0]!;

    expect(merged.partId).toBe('p1');
    expect('headingImageId' in merged).toBe(false);
  });

  it('returns derived chapters unchanged when previous is empty', () => {
    const derived = [ch('d1', 'Alpha'), ch('d2', 'Beta')];

    const merged = mergeDerivedChapterMetadata(derived, []);

    expect(merged.map((c) => c.id)).toEqual(['d1', 'd2']);
    expect(merged).toEqual(derived);
  });

  it('does not let the index fallback take a chapter already claimed by a title match', () => {
    // Distinct bodies, so the content-anchor fallback (F2) cannot claim B for X:
    // this test isolates the index fallback's claimed-chapter guard.
    const previous = [
      ch('a', 'A', { partId: 'p1', content: 'Alpha body text.' }),
      ch('b', 'B', { partId: 'p2', content: 'Bravo body text.' }),
    ];
    const derived = [ch('x', 'X', { content: 'Xray body text.' }), ch('d-a', 'A', { content: 'Alpha body text.' })];

    const merged = mergeDerivedChapterMetadata(derived, previous);

    expect(merged[1]!.id).toBe('a');
    expect(merged[1]!.partId).toBe('p1');
    expect(merged[0]!.id).toBe('x');
    expect('partId' in merged[0]!).toBe(false);
  });
});
