import { describe, it, expect } from 'vitest';
import { effectiveFrontMatter } from '../dovepress/frontMatter';

const base: any = {
  activeBookId: 'b',
  books: [{ id: 'b', seriesId: 's' }],
  series: [{ id: 's', frontMatter: { author: 'Series A', penName: '', copyrightText: '© S', aboutAuthor: '', customFields: [{ id: '1', label: 'Also by', value: 'x' }] } }],
  frontMatter: { title: 'T', author: '', penName: 'P', dedication: '', copyrightText: '© Book', aboutAuthor: '', customFields: [{ id: '2', label: 'Epigraph', value: 'y' }] },
};

describe('series front matter', () => {
  it('fills empty book fields from the series and keeps book values', () => {
    const fm = effectiveFrontMatter(base);
    expect(fm.author).toBe('Series A');
    expect(fm.copyrightText).toBe('© Book');
    expect(fm.customFields?.map((f) => f.label)).toEqual(['Also by', 'Epigraph']);
  });
  it('standalone books use only their own front matter', () => {
    const fm = effectiveFrontMatter({ ...base, books: [{ id: 'b', seriesId: null }] });
    expect(fm.author).toBe('');
  });
});

import { orderedMatter, CHAPTERS_MARKER } from '../dovepress/frontMatter';
describe('page order', () => {
  const fm: any = { title: 'T', author: '', penName: '', dedication: 'For you', copyrightText: '', aboutAuthor: 'Bio',
    customFields: [{ id: 'fw', label: 'Foreword', value: 'f' }, { id: 'ep', label: 'Epilogue', value: 'e', placement: 'back' }] };
  it('defaults pages to their placement', () => {
    const m = orderedMatter(fm);
    expect(m.front.map((p) => p.id)).toEqual(['dedication', 'fw']);
    expect(m.back.map((p) => p.id)).toEqual(['ep', 'about']);
  });
  it('follows the chosen order, including moving a page across the chapters', () => {
    const m = orderedMatter({ ...fm, pageOrder: ['ep', 'fw', CHAPTERS_MARKER, 'dedication'] });
    expect(m.front.map((p) => p.id)).toEqual(['ep', 'fw']);
    expect(m.back.map((p) => p.id)).toEqual(['dedication', 'about']);
  });
});
