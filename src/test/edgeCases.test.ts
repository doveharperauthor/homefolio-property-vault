import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

import { AppError } from '../dovepress/errors';
import { buildPdf, buildEpub } from '../dovepress/export';
import { detectChapters, detectChaptersWithFallback } from '../dovepress/chapterDetector';
import { parseManuscriptFile } from '../dovepress/chapterDetector';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { SAMPLE_MANUSCRIPT, SAMPLE_FRONT_MATTER } from '../dovepress/sample';
import type { AppState } from '../dovepress/types';

const FONTS_DIR = join(process.cwd(), 'public', 'fonts');

const DOCX_MIME =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

type ThemeFields = Partial<AppState['themes'][number]>;

function setVerifyTheme(state: AppState, fields: ThemeFields): AppState {
  const theme = state.themes.find((t) => t.id === 'verify-theme');
  if (!theme) throw new Error('verify-theme missing from makeState()');
  Object.assign(theme, fields);
  return state;
}

function makeState(): AppState {
  const romance = DEFAULT_THEMES.find((t) => t.id === 'romance-regency')!;
  return {
    frontMatter: SAMPLE_FRONT_MATTER,
    chapters: detectChapters(SAMPLE_MANUSCRIPT),
    cover: null,
    themes: [
      ...DEFAULT_THEMES,
      { ...romance, id: 'verify-theme', name: 'Verify', bodyFont: 'Merriweather', headingFont: 'Playfair Display' },
    ],
    activeThemeId: 'verify-theme',
    series: [],
    books: [],
    activeBookId: 'default-book',
    viewMode: 'scroll',
    deviceMode: 'print',
    activePanel: 'export',
    rawText: SAMPLE_MANUSCRIPT,
    isSaving: false,
    lastSaved: 0,
  };
}

async function captureError(fn: () => unknown): Promise<unknown> {
  try {
    await fn();
  } catch (err) {
    return err;
  }
  throw new Error('Expected the call to throw, but it succeeded.');
}

function expectCode(err: unknown, code: string): void {
  expect(err).toBeInstanceOf(AppError);
  expect((err as AppError).code).toBe(code);
}

describe('DovePress edge cases', () => {
  beforeAll(() => {
    // export.ts fetches /fonts/*.ttf at runtime; serve them from disk.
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

  it('rejects a 0-byte upload with ERR_IMPORT_EMPTY_FILE', async () => {
    const file = new File([], 'empty.docx', { type: DOCX_MIME });
    const err = await captureError(() => parseManuscriptFile(file));
    expectCode(err, 'ERR_IMPORT_EMPTY_FILE');
  });

  it('rejects a .docx that is not a Zip container with ERR_IMPORT_INVALID_FORMAT', async () => {
    const file = new File(['Non-Zip plain text bytes, not a real docx.'], 'bad.docx', {
      type: DOCX_MIME,
    });
    const err = await captureError(() => parseManuscriptFile(file));
    expectCode(err, 'ERR_IMPORT_INVALID_FORMAT');
    expect((err as AppError).message).toContain('Non-Zip');
  });

  it('rejects a .doc that is not an OLE2 container with ERR_IMPORT_INVALID_FORMAT', async () => {
    const file = new File(['Non-OLE2 plain text bytes, not a real doc.'], 'bad.doc', {
      type: 'application/msword',
    });
    const err = await captureError(() => parseManuscriptFile(file));
    expectCode(err, 'ERR_IMPORT_INVALID_FORMAT');
    expect((err as AppError).message).toContain('Non-OLE2');
  });

  it('falls back to a single Chapter 1 for headingless text, and to nothing for empty text', () => {
    const plain = 'This is a plain paragraph with several words but no headings at all.';
    const result = detectChaptersWithFallback('\n\n   ' + plain + '   \n\n');
    expect(result.usedFallback).toBe(true);
    expect(result.chapters).toHaveLength(1);
    expect(result.chapters[0]?.id).toBe('ch-1');
    expect(result.chapters[0]?.title).toBe('Chapter 1');
    expect(result.chapters[0]?.content).toBe(plain);
    expect(result.chapters[0]?.order).toBe(0);

    const empty = detectChaptersWithFallback('');
    expect(empty.chapters).toEqual([]);
    expect(empty.usedFallback).toBe(false);
  });

  it('refuses PDF export with no chapters (ERR_EXPORT_NO_CONTENT)', async () => {
    const state = makeState();
    state.chapters = [];
    const err = await captureError(() => buildPdf(state, '6x9'));
    expectCode(err, 'ERR_EXPORT_NO_CONTENT');
  });

  it('refuses PDF export at the margin limit, naming the page width and total margin', async () => {
    // 6x9 page width = 432pt; guard trips when 432 - (108 + gutter) <= 72.
    const state = setVerifyTheme(makeState(), { gutterMargin: 252 });
    const pdfErr = await captureError(() => buildPdf(state, '6x9'));
    expectCode(pdfErr, 'ERR_EXPORT_MARGIN_OVERFLOW');
    expect((pdfErr as AppError).message).toContain('432');
    expect((pdfErr as AppError).message).toContain('360');
  });

  it('rejects a gutter one point past the limit and names the offending total', async () => {
    const over = setVerifyTheme(makeState(), { gutterMargin: 253 });
    const err = await captureError(() => buildPdf(over, '6x9'));
    expectCode(err, 'ERR_EXPORT_MARGIN_OVERFLOW');
    expect((err as AppError).message).toContain('432');
    expect((err as AppError).message).toContain('361');
  });

  it('exports a real PDF one point below the margin limit', async () => {
    const under = setVerifyTheme(makeState(), { gutterMargin: 251 });
    const result = await buildPdf(under, '6x9');
    expect(result.blob.type).toBe('application/pdf');
    expect(result.blob.size).toBeGreaterThan(0);
    expect(result.pageCount).toBeGreaterThan(0);
    expect(result.fontsEmbedded).toEqual(['Merriweather', 'Playfair Display']);
  });

  it('refuses EPUB export with no chapters (ERR_EXPORT_NO_CONTENT)', async () => {
    const epubState = makeState();
    epubState.chapters = [];
    const epubErr = await captureError(() => buildEpub(epubState));
    expectCode(epubErr, 'ERR_EXPORT_NO_CONTENT');
  });
});
