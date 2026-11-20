// Unit tests for the chapter numbering / heading helpers (pass A).
import { describe, it, expect } from 'vitest';
import {
  numberToWords,
  toRoman,
  formatChapterNumber,
  parseChapterTitle,
  chapterHeadingLines,
} from '../dovepress/chapterFormat';

describe('chapterFormat', () => {
  it('numberToWords handles teens, tens, compounds and falls back past 99', () => {
    expect(numberToWords(1)).toBe('One');
    expect(numberToWords(11)).toBe('Eleven');
    expect(numberToWords(19)).toBe('Nineteen');
    expect(numberToWords(20)).toBe('Twenty');
    expect(numberToWords(21)).toBe('Twenty-One');
    expect(numberToWords(42)).toBe('Forty-Two');
    expect(numberToWords(99)).toBe('Ninety-Nine');
    expect(numberToWords(100)).toBe('100');
  });

  it('toRoman handles subtractive pairs and falls back past 3999', () => {
    expect(toRoman(1)).toBe('I');
    expect(toRoman(4)).toBe('IV');
    expect(toRoman(9)).toBe('IX');
    expect(toRoman(14)).toBe('XIV');
    expect(toRoman(40)).toBe('XL');
    expect(toRoman(99)).toBe('XCIX');
    expect(toRoman(2024)).toBe('MMXXIV');
    expect(toRoman(4000)).toBe('4000');
  });

  it('formatChapterNumber honours every numbering style', () => {
    expect(formatChapterNumber(1, 'arabic')).toBe('Chapter 1');
    expect(formatChapterNumber(1, 'words-upper')).toBe('CHAPTER ONE');
    expect(formatChapterNumber(21, 'words-title')).toBe('Chapter Twenty-One');
    expect(formatChapterNumber(4, 'roman')).toBe('Chapter IV');
    expect(formatChapterNumber(7, 'title-only')).toBeNull();
  });

  it('parseChapterTitle reads arabic, roman and word numerals with separators', () => {
    expect(parseChapterTitle('Chapter One')).toEqual({ n: 1, rest: '' });
    expect(parseChapterTitle('Chapter 3: The Lighthouse')).toEqual({ n: 3, rest: 'The Lighthouse' });
    expect(parseChapterTitle('Chapter IV — Dawn')).toEqual({ n: 4, rest: 'Dawn' });
    expect(parseChapterTitle('CHAPTER 12')).toEqual({ n: 12, rest: '' });
    expect(parseChapterTitle('Chapter twenty-one')).toEqual({ n: 21, rest: '' });
    expect(parseChapterTitle('Prologue')).toBeNull();
    expect(parseChapterTitle('Epilogue')).toBeNull();
    expect(parseChapterTitle('The Storm')).toBeNull();
  });

  it('chapterHeadingLines keeps parsed titles, renumbers them, or drops the label', () => {
    expect(chapterHeadingLines('Chapter One', 1, 'words-title')).toEqual(['Chapter One']);
    expect(chapterHeadingLines('Chapter 3: The Lighthouse', 3, 'roman')).toEqual([
      'Chapter III',
      'The Lighthouse',
    ]);
    expect(chapterHeadingLines('Chapter 2: The Storm', 2, 'title-only')).toEqual(['The Storm']);
    expect(chapterHeadingLines('Prologue', 1, 'arabic')).toEqual(['Prologue']);
    expect(chapterHeadingLines('The Storm', 5, 'arabic')).toEqual(['Chapter 5', 'The Storm']);
    expect(chapterHeadingLines('The Storm', 5, 'title-only')).toEqual(['The Storm']);
  });
});
