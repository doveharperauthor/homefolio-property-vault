import { describe, it, expect } from 'vitest';
import {
  pageNumberX,
  pageNumberAlign,
  runningHeaderText,
  isHeaderSuppressed,
  isPageNumberSuppressed,
} from '../dovepress/export';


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
});