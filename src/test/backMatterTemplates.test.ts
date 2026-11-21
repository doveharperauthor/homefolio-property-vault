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
    expect(page.value).toContain('### The Saga');
    expect(page.value).toContain('- Book One');
    expect(page.value).toContain('- Book Two');
    expect(page.value).toContain('### Standalone');
    expect(page.value).toContain('- Solo');
  });

  it('builds a newsletter page with a real markdown link', () => {
    const page = createNewsletterPage('Jane Doe', 'Get a free story.', 'https://example.com/news');
    expect(page.placement).toBe('back');
    expect(page.id).toBe('newsletter-magnet');
    expect(page.value).toContain('# Free Bonus Story');
    expect(page.value).toContain('Get a free story.');
    expect(page.value).toContain('[Tap here to get your free book](https://example.com/news)');
  });

  it('builds a review request page with the title and a real markdown link', () => {
    const page = createReviewPromptPage('My Novel', 'https://example.com/review');
    expect(page.placement).toBe('back');
    expect(page.id).toBe('review-request');
    expect(page.value).toContain('My Novel');
    expect(page.value).toContain('[Leave a review on Amazon](https://example.com/review)');
  });

  it('resolves template ids through matterPages and orderedMatter', () => {
    const also = createAlsoByAuthorPage('Jane Doe', [{ title: 'Book One', series: 'The Saga' }]);
    const news = createNewsletterPage('Jane Doe', 'Get a free story.', 'https://example.com/news');
    const review = createReviewPromptPage('My Novel', 'https://example.com/review');
    const fm = makeFrontMatter([also, news, review]);

    const pages = matterPages(fm);
    for (const id of ['also-by-author', 'newsletter-magnet', 'review-request']) {
      const page = pages.find((p) => p.id === id);
      expect(page).toBeDefined();
      expect(page!.placement).toBe('back');
      expect(page!.value.trim()).not.toBe('');
    }

    expect(orderedMatter(fm).back.map((p) => p.id)).toEqual(['also-by-author', 'newsletter-magnet', 'review-request']);
  });

  it('exports the newsletter link as an anchor in EPUB back matter', async () => {
    const news = createNewsletterPage('Jane Doe', 'Get a free story.', 'https://example.com/news');
    const state = makeState(makeFrontMatter([news]));
    const zip = await openZip(await buildEpub(state));
    const names = Object.keys(zip.files).filter((n) => /matter-[^/]*\.xhtml$/.test(n));
    expect(names.length).toBeGreaterThan(0);
    let found = false;
    for (const name of names) {
      const text = await zip.file(name)!.async('text');
      if (text.includes('<a href="https://example.com/news">')) found = true;
    }
    expect(found).toBe(true);
  });
});