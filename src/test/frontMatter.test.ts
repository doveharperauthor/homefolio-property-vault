import { describe, it, expect } from 'vitest';
import {
  effectiveFrontMatter,
  orderedMatter,
  CHAPTERS_MARKER,
  seriesPage,
  readingSequence,
} from '../dovepress/frontMatter';
import { linkifyHtml, splitUrlSegments } from '../dovepress/export';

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
    expect(fm).toEqual({
      title: 'T',
      author: '',
      penName: 'P',
      dedication: '',
      copyrightText: '© Book',
      aboutAuthor: '',
      customFields: [{ id: '2', label: 'Epigraph', value: 'y' }],
    });
  });
});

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

describe('URL parsing', () => {
  it('escapes surrounding HTML and wraps https URLs', () => {
    expect(linkifyHtml('<b>Hi</b> https://example.com')).toBe(
      '&lt;b&gt;Hi&lt;/b&gt; <a href="https://example.com">https://example.com</a>',
    );
  });

  it('wraps http:// URLs as well', () => {
    expect(linkifyHtml('go http://x.test/a now')).toBe(
      'go <a href="http://x.test/a">http://x.test/a</a> now',
    );
  });

  it('strips trailing punctuation from the URL but keeps it as plain text', () => {
    expect(linkifyHtml('see https://a.test/p.')).toBe(
      'see <a href="https://a.test/p">https://a.test/p</a>.',
    );
    expect(linkifyHtml('see https://a.test/p,')).toBe(
      'see <a href="https://a.test/p">https://a.test/p</a>,',
    );
    expect(linkifyHtml('(https://a.test/p)')).toBe(
      '(<a href="https://a.test/p">https://a.test/p</a>)',
    );
  });

  it('leaves URL-free text unchanged apart from XML escaping', () => {
    expect(linkifyHtml('plain text')).toBe('plain text');
    expect(linkifyHtml('a & b < c')).toBe('a &amp; b &lt; c');
  });

  it('splitUrlSegments sets url only on URL parts and splits the trailing dot', () => {
    const text = 'See https://example.com/news and http://x.test/a.';
    const segs = splitUrlSegments(text);
    const urls = segs.filter((s) => s.url !== null);
    expect(urls.map((s) => s.url)).toEqual(['https://example.com/news', 'http://x.test/a']);
    expect(urls.map((s) => s.text)).toEqual(['https://example.com/news', 'http://x.test/a']);
    expect(segs[segs.length - 1]).toEqual({ text: '.', url: null });
    expect(segs.map((s) => s.text).join('')).toBe(text);
  });
});

const mkBook = (id: string, title: string, pos: number, seriesId: string | null = 's1') => ({
  id,
  title,
  seriesId,
  seriesPosition: pos,
});

const tag = (item: any) =>
  item.kind === 'matter'
    ? `matter:${item.page.id}`
    : item.kind === 'chapter'
      ? `chapter:${item.chapter.id}`
      : item.kind;

describe('next-in-series page', () => {
  const seriesState = (over: any = {}) => ({
    activeBookId: 'b2',
    series: [{ id: 's1', name: 'Saga', includeSeriesPage: true, frontMatter: { author: '', penName: '', copyrightText: '', aboutAuthor: '', customFields: [] } }],
    books: [mkBook('b1', 'One', 1), mkBook('b2', 'Two', 2), mkBook('b3', 'Three', 3)],
    ...over,
  });

  it('lists every book in series order, marking the active and next book', () => {
    const page: any = seriesPage(
      seriesState({
        books: [
          mkBook('b1', 'One', 1),
          mkBook('b2', 'Two', 2),
          mkBook('b3', 'Three', 3),
          mkBook('b4', 'Four', 4),
        ],
      }),
    );
    expect(page).not.toBeNull();
    expect(page.value).toBe(
      [
        'Book 1 — One',
        'Book 2 — Two — Now Reading',
        'Book 3 — Three — Coming soon',
        'Book 4 — Four',
      ].join('\n'),
    );
  });

  it('returns null when includeSeriesPage is off', () => {
    const s: any = seriesState();
    s.series[0].includeSeriesPage = false;
    expect(seriesPage(s)).toBeNull();
  });

  it('returns null for a standalone book', () => {
    const s: any = seriesState();
    s.books[1].seriesId = null;
    expect(seriesPage(s)).toBeNull();
  });

  it('returns null when the active book is the only one in the series', () => {
    const s: any = seriesState({ books: [mkBook('b2', 'Two', 2)] });
    expect(seriesPage(s)).toBeNull();
  });
});

describe('full preview sequence', () => {
  const previewState = (over: any = {}) => ({
    activeBookId: 'b2',
    books: [mkBook('b1', 'One', 1), mkBook('b2', 'Two', 2), mkBook('b3', 'Three', 3)],
    series: [{ id: 's1', name: 'Saga', includeSeriesPage: true, frontMatter: { author: '', penName: '', copyrightText: '', aboutAuthor: '', customFields: [] } }],
    frontMatter: {
      title: 'Two',
      author: '',
      penName: '',
      dedication: 'For A',
      copyrightText: '',
      aboutAuthor: 'Bio',
      customFields: [
        { id: 'fp', label: 'Foreword', value: 'front custom', placement: 'front' },
        { id: 'bp', label: 'Afterword', value: 'back custom', placement: 'back' },
      ],
      pageOrder: ['dedication', 'fp', 'bp', CHAPTERS_MARKER, 'about'],
    },
    chapters: [
      { id: 'c2', title: 'Second', order: 2, content: 'x' },
      { id: 'c1', title: 'First', order: 1, content: 'x' },
    ],
    ...over,
  });

  it('orders title, front matter, chapters, back matter, then the series page', () => {
    const seq: any[] = readingSequence(previewState()) as any[];
    expect(seq.map(tag)).toEqual([
      'title',
      'matter:dedication',
      'matter:fp',
      'matter:bp',
      'chapter:c1',
      'chapter:c2',
      'matter:about',
      'matter:series-page',
    ]);
    expect(seq[7].page.value).toContain('Book 2 — Two — Now Reading');
    expect(seq[7].page.value).toContain('Book 3 — Three — Coming soon');
  });

  it('drops the trailing series page when it is disabled', () => {
    const s: any = previewState();
    s.series[0].includeSeriesPage = false;
    const seq: any[] = readingSequence(s) as any[];
    expect(seq.map(tag)).toEqual([
      'title',
      'matter:dedication',
      'matter:fp',
      'matter:bp',
      'chapter:c1',
      'chapter:c2',
      'matter:about',
    ]);
  });

  it('uses effectiveFrontMatter so a series copyright fills an empty book copyright', () => {
    const s: any = previewState();
    s.series[0].frontMatter.copyrightText = '© S';
    s.frontMatter.pageOrder = ['copyright', 'dedication', 'fp', 'bp', CHAPTERS_MARKER, 'about'];
    const seq: any[] = readingSequence(s) as any[];
    const cp = seq.find((i) => i.kind === 'matter' && i.page.id === 'copyright');
    expect(cp).toBeTruthy();
    expect(cp.page.value).toBe('© S');
    expect(seq.map(tag).indexOf('matter:copyright')).toBe(1);
  });
});
