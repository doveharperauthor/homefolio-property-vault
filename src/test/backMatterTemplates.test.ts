import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AppState, CustomField, FrontMatter } from '../dovepress/types';
import {
  CHAPTERS_MARKER,
  EMPTY_SHARED,
  createAlsoByAuthorPage,
  createNewsletterPage,
  createReviewPromptPage,
  matterPages,
  orderedMatter,
} from '../dovepress/frontMatter';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { buildEpub } from '../dovepress/export';

const FONTS_DIR = join(process.cwd(), 'public', 'fonts');

beforeAll(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const file = url.replace('/fonts/', '');
      const buf = readFileSync(join(FONTS_DIR, file));
      return new Response(buf as unknown as BodyInit, { status: 200 });
    }),
  );
});

afterAll(() => {
  vi.unstubAllGlobals();
});

function makeFrontMatter(customFields: CustomField[]): FrontMatter {
  return {
    ...EMPTY_SHARED,
    title: 'My Novel',
    dedication: '',
    customFields,
    pageOrder: [CHAPTERS_MARKER, ...customFields.map((f) => f.id)],
  };
}

function makeState(frontMatter: FrontMatter): AppState {
  const theme = DEFAULT_THEMES[0]!;
  return {
    frontMatter,
    chapters: [],
    cover: null,
    themes: [...DEFAULT_THEMES],
    activeThemeId: theme.id,
    series: [],
    books: [],
    activeBookId: 'default-book',
    viewMode: 'scroll',
    deviceMode: 'print',
    activePanel: 'export',
    rawText: '',
    isSaving: false,
    lastSaved: 0,
  };
}

async function openZip(out: Blob | ArrayBuffer | Uint8Array): Promise<JSZip> {
  let buf: ArrayBuffer;
  if (out instanceof Blob) {
    buf = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(out);
    });
  } else if (out instanceof Uint8Array) {
    buf = out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
  } else {
    buf = out;
  }
  return JSZip.loadAsync(buf);
}

describe('pre-built back matter templates', () => {
  it('groups the also-by list by series with a standalone group', () => {
    const page = createAlsoByAuthorPage('Jane Doe', [
      { title: 'Book One', series: 'The Saga' },
      { title: 'Book Two', series: 'The Saga' },
      { title: 'Solo' },
    ]);
    expect(page.placement).toBe('back');
    expect(page.id).toBe('also-by-author');
    expect(page.label).toBe('Also by Jane Doe');
    expect(page.value).toBe('### The Saga\n- Book One\n- Book Two\n\n### Standalone\n- Solo');
  });

  it('builds a newsletter page with a real markdown link', () => {
    const page = createNewsletterPage('Jane Doe', 'Get a free story.', 'https://example.com/news');
    expect(page.placement).toBe('back');
    expect(page.id).toBe('newsletter-magnet');
    const link = '[Tap here to get your free book](https://example.com/news)';
    const authorLine =
      "Join Jane Doe's mailing list and the bonus story is yours — new releases, free reads, and nothing else.";
    expect(page.label).toBe('Free Bonus Story');
    expect(page.value).toBe(
      ['# Free Bonus Story', '', 'Get a free story.', '', authorLine, '', link].join('\n'),
    );

    // Blank hook must fall back to real default copy, keeping author + link intact.
    const fallback = createNewsletterPage('Jane Doe', '   ', 'https://example.com/news');
    const lines = fallback.value.split('\n');
    expect(lines[0]).toBe('# Free Bonus Story');
    expect(lines[1]).toBe('');
    expect(lines[2]!.trim()).not.toBe('');
    expect(lines[2]).not.toBe('Get a free story.');
    expect(lines.slice(3)).toEqual(['', authorLine, '', link]);
    expect(fallback.label).toBe(page.label);
  });

  it('builds a review request page with the title and a real markdown link', () => {
    const page = createReviewPromptPage('My Novel', 'https://example.com/review');
    expect(page.placement).toBe('back');
    expect(page.id).toBe('review-request');
    expect(page.label).toBe('A Note from the Author');
    expect(page.value).toBe(
      [
        'Thank you for reading My Novel. If you enjoyed it, a quick review would mean the world to me.',
        '',
        'Independent authors live and die by reader reviews. Even a sentence or two helps other readers find this book, and it helps me keep writing the next one.',
        '',
        '[Leave a review on Amazon](https://example.com/review)',
      ].join('\n'),
    );
  });

  it('resolves template ids through matterPages and orderedMatter', () => {
    const also = createAlsoByAuthorPage('Jane Doe', [{ title: 'Book One', series: 'The Saga' }]);
    const news = createNewsletterPage('Jane Doe', 'Get a free story.', 'https://example.com/news');
    const review = createReviewPromptPage('My Novel', 'https://example.com/review');
    const fm = makeFrontMatter([also, news, review]);

    const pages = matterPages(fm);
    for (const tpl of [also, news, review]) {
      const page = pages.find((p) => p.id === tpl.id);
      expect(page).toBeDefined();
      expect(page!.placement).toBe('back');
      expect(page!.label).toBe(tpl.label);
      expect(page!.value).toBe(tpl.value);
    }
    expect(pages.filter((p) => p.placement === 'back').map((p) => p.id)).toEqual([
      'also-by-author',
      'newsletter-magnet',
      'review-request',
    ]);

    expect(orderedMatter(fm).back.map((p) => p.id)).toEqual(['also-by-author', 'newsletter-magnet', 'review-request']);
  });

  it('exports the newsletter link as an anchor in EPUB back matter', async () => {
    const news = createNewsletterPage('Jane Doe', 'Get a free story.', 'https://example.com/news');
    const state = makeState(makeFrontMatter([news]));
    const zip = await openZip(await buildEpub(state));
    const opf = await zip.file('OEBPS/content.opf')!.async('text');
    const hrefById = new Map<string, string>();
    for (const m of opf.matchAll(/<item\b[^>]*>/g)) {
      const id = /\bid="([^"]+)"/.exec(m[0])?.[1];
      const href = /\bhref="([^"]+)"/.exec(m[0])?.[1];
      if (id && href) hrefById.set(id, href);
    }
    const spineHrefs = [...opf.matchAll(/<itemref\b[^>]*\bidref="([^"]+)"/g)].map(
      (m) => hrefById.get(m[1]!)!,
    );
    const matterHrefs = spineHrefs.filter((h) => /^matter-\d+\.xhtml$/.test(h));
    expect(matterHrefs.length).toBeGreaterThan(0);

    const docs = await Promise.all(
      matterHrefs.map(async (href) => ({
        href,
        text: await zip.file('OEBPS/' + href)!.async('text'),
      })),
    );
    const heading = '<h2>' + news.label + '</h2>';
    const matches = docs.filter((d) => d.text.includes(heading));
    expect(matches).toHaveLength(1);
    const doc = matches[0]!;

    // Back matter: the newsletter document is the last matter file in the spine.
    expect(matterHrefs[matterHrefs.length - 1]).toBe(doc.href);
    expect(doc.text).toContain('<p>Get a free story.</p>');
    const anchor = '<a href="https://example.com/news">Tap here to get your free book</a>';
    expect(doc.text).toContain(anchor);
    expect(doc.text.split(anchor)).toHaveLength(2);

    for (const other of docs) {
      if (other.href === doc.href) continue;
      expect(other.text).not.toContain('https://example.com/news');
      expect(other.text).not.toContain('Get a free story.');
      expect(other.text).not.toContain(heading);
    }
  });
});