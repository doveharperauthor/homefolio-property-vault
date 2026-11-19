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
