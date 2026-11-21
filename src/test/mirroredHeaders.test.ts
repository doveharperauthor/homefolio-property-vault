import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildPdf,
  pageNumberX,
  pageNumberAlign,
  runningHeaderText,
  isHeaderSuppressed,
  isPageNumberSuppressed,
} from '../dovepress/export';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { detectChapters } from '../dovepress/chapterDetector';
import { SAMPLE_MANUSCRIPT, SAMPLE_FRONT_MATTER } from '../dovepress/sample';
import type { AppState, ThemeSettings } from '../dovepress/types';

const FONTS_DIR = join(process.cwd(), 'public', 'fonts');

function makeState(): AppState {
  const romance = DEFAULT_THEMES[2]!;
  const theme: ThemeSettings = {
    ...romance,
    id: 'mirror-theme' as ThemeSettings['id'],
    name: 'Mirror',
    bodyFont: 'Merriweather',
    headingFont: 'Playfair Display',
    headerStyle: 'mirrored',
    pageNumberPosition: 'outside',
  };
  return {
    frontMatter: SAMPLE_FRONT_MATTER,
    chapters: detectChapters(SAMPLE_MANUSCRIPT),
    cover: null,
    themes: [...DEFAULT_THEMES, theme],
    activeThemeId: 'mirror-theme',
    series: [],
    books: [],
    activeBookId: 'default-book',
    viewMode: 'scroll',
    deviceMode: 'print',
    activePanel: 'export',
    rawText: SAMPLE_MANUSCRIPT,
    isSaving: false,
    lastSaved: 0,
  } as AppState;
}

beforeAll(() => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const file = url.replace('/fonts/', '');
    const buf = readFileSync(join(FONTS_DIR, file));
    return new Response(buf as unknown as BodyInit, { status: 200 });
  }));
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe('mirrored running headers & outside folios', () => {
  it('places page numbers by parity and position', () => {
    expect(pageNumberX(2, 'outside', 432, 54, 54)).toBe(54);
    expect(pageNumberAlign(2, 'outside')).toBe('left');
    expect(pageNumberX(1, 'outside', 432, 54, 54)).toBe(432 - 54);
    expect(pageNumberAlign(1, 'outside')).toBe('right');

    const center = 54 + (432 - 54 - 54) / 2;
    expect(pageNumberX(1, 'centered', 432, 54, 54)).toBe(center);
    expect(pageNumberX(2, 'centered', 432, 54, 54)).toBe(center);
    expect(pageNumberAlign(1, 'centered')).toBe('center');
    expect(pageNumberAlign(2, 'centered')).toBe('center');

    expect(pageNumberX(1, 'bottom-right', 432, 54, 54)).toBe(432 - 54);
    expect(pageNumberX(2, 'bottom-right', 432, 54, 54)).toBe(432 - 54);
    expect(pageNumberAlign(1, 'bottom-right')).toBe('right');
    expect(pageNumberAlign(2, 'bottom-right')).toBe('right');
  });

  it('mirrors author on verso and chapter title on recto', () => {
    expect(runningHeaderText(2, 'mirrored', 'Jane Doe', 'The Lighthouse', 'My Novel')).toBe('JANE DOE');
    expect(runningHeaderText(1, 'mirrored', 'Jane Doe', 'The Lighthouse', 'My Novel')).toBe('THE LIGHTHOUSE');
    expect(runningHeaderText(1, 'mirrored', 'Jane Doe', null, 'My Novel')).toBe('MY NOVEL');
    expect(runningHeaderText(1, 'centered', 'Jane Doe', 'The Lighthouse', 'My Novel')).toBe('MY NOVEL');
    expect(runningHeaderText(2, 'centered', 'Jane Doe', 'The Lighthouse', 'My Novel')).toBe('MY NOVEL');
    expect(runningHeaderText(1, 'none', 'Jane Doe', 'The Lighthouse', 'My Novel')).toBeNull();
    expect(runningHeaderText(2, 'none', 'Jane Doe', 'The Lighthouse', 'My Novel')).toBeNull();
  });

  it('suppresses headers on openers, front matter, and when chrome is off', () => {
    const base = {
      chromeOn: true,
      runningHeader: true,
      headerStyle: 'mirrored' as const,
      isChapterFirstPage: false,
      isFrontMatterPage: false,
      isBlankPage: false,
    };
    expect(isHeaderSuppressed({ ...base, isChapterFirstPage: true })).toBe(true);
    expect(isHeaderSuppressed({ ...base, isFrontMatterPage: true })).toBe(true);
    expect(isHeaderSuppressed({ ...base, chromeOn: false })).toBe(true);
    expect(isHeaderSuppressed({ ...base, runningHeader: false })).toBe(true);
    expect(isHeaderSuppressed({ ...base, isBlankPage: true })).toBe(true);
    expect(isHeaderSuppressed({ ...base, headerStyle: 'none' })).toBe(true);
    expect(isHeaderSuppressed(base)).toBe(false);
  });

  it('suppresses folios on copyright and blank pages', () => {
    const base = { chromeOn: true, pageNumbers: true, isCopyrightPage: false, isBlankPage: false };
    expect(isPageNumberSuppressed({ ...base, isCopyrightPage: true })).toBe(true);
    expect(isPageNumberSuppressed({ ...base, isBlankPage: true })).toBe(true);
    expect(isPageNumberSuppressed({ ...base, chromeOn: false })).toBe(true);
    expect(isPageNumberSuppressed({ ...base, pageNumbers: false })).toBe(true);
    expect(isPageNumberSuppressed(base)).toBe(false);
  });

  it('builds a mirrored/outside PDF end to end', async () => {
    const result = await buildPdf(makeState(), '6x9');
    expect(result.pageCount).toBeGreaterThanOrEqual(1);
  });
});