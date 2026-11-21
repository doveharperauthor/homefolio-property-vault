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
  const romance = DEFAULT_THEMES.find((t) => t.id === 'romance')!;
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
    const result = detectChaptersWithFallback(plain);
    expect(result.usedFallback).toBe(true);
    expect(result.chapters).toHaveLength(1);
    expect(result.chapters[0]?.id).toBe('ch-1');
    expect(result.chapters[0]?.title).toBe('Chapter 1');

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

  it('refuses PDF export when margins consume the page, and EPUB export with no chapters', async () => {
    // 6x9 page width = 432pt; 432 - (108 + 252) = 72pt of content width.
    const state = setVerifyTheme(makeState(), { gutterMargin: 252 });
    const pdfErr = await captureError(() => buildPdf(state, '6x9'));
    expectCode(pdfErr, 'ERR_EXPORT_MARGIN_OVERFLOW');

    const epubState = makeState();
    epubState.chapters = [];
    const epubErr = await captureError(() => buildEpub(epubState));
    expectCode(epubErr, 'ERR_EXPORT_NO_CONTENT');
  });
});
