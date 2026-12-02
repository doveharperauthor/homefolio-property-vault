// Recorded-build verification: things real jsPDF bytes cannot show (drawn text,
// placement, page parity, TOC page numbers). jspdf is a THIRD-PARTY boundary, so
// it is the only thing mocked here — every app code path runs for real.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { detectChapters } from '../dovepress/chapterDetector';
import { SAMPLE_MANUSCRIPT, SAMPLE_FRONT_MATTER } from '../dovepress/sample';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { buildPdf } from '../dovepress/export';
import type { AppState, ThemeSettings } from '../dovepress/types';
import {
  renderDoc,
  resetRecordingDocs,
  type RecordingJsPDF,
  type TextCall,
} from './helpers/recordingPdf';

vi.mock('jspdf', async () => {
  const { RecordingJsPDF } = await import('./helpers/recordingPdf');
  return { jsPDF: RecordingJsPDF };
});

const FONTS_DIR = join(process.cwd(), 'public', 'fonts');
const PAGE_CENTER_X = 216; // 6x9 trim is 432pt wide

// Dot leaders: the renderer may draw "..." or ". . ."; accept both spellings.
const LEADER = /\.\s*\.\s*\./;

function setVerifyTheme(state: AppState, fields: Record<string, unknown>): AppState {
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

// Mirrored-headers fixture, copied from src/test/mirroredHeaders.test.ts.
function makeMirrorState(): AppState {
  const romance = DEFAULT_THEMES.find((t) => t.id === 'romance-regency')!;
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

// --- inspection helpers over recorded draw calls ---------------------------

function ry(y: number): number {
  return Math.round(y * 100) / 100;
}

function allPages(doc: RecordingJsPDF): number[] {
  return Array.from({ length: doc.pageCount }, (_, i) => i + 1);
}

/** Draw calls grouped into visual lines (same page + baseline), left to right. */
function linesOnPage(doc: RecordingJsPDF, page: number): string[] {
  const groups = new Map<number, TextCall[]>();
  for (const call of doc.textOnPage(page)) {
    const key = ry(call.y);
    const bucket = groups.get(key) ?? [];
    bucket.push(call);
    groups.set(key, bucket);
  }
  return [...groups.values()].map((bucket) =>
    bucket
      .sort((a, b) => a.x - b.x || a.order - b.order)
      .map((c) => c.text)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim(),
  );
}

function pageText(doc: RecordingJsPDF, page: number): string {
  return doc
    .textOnPage(page)
    .map((c) => c.text)
    .join(' ');
}

function leaderPages(doc: RecordingJsPDF): Set<number> {
  const pages = new Set<number>();
  for (const page of allPages(doc)) {
    if (linesOnPage(doc, page).some((line) => LEADER.test(line))) pages.add(page);
  }
  return pages;
}

/** The Contents heading page plus any continuation pages with dot leaders. */
function findToc(doc: RecordingJsPDF): { heading: TextCall | undefined; pages: number[] } {
  const heading = doc.drawn.find((c) => /^contents$/i.test(c.text.trim()));
  if (!heading) return { heading: undefined, pages: [] };
  const dotted = leaderPages(doc);
  const pages = [heading.page];
  let next = heading.page + 1;
  while (dotted.has(next)) {
    pages.push(next);
    next += 1;
  }
  return { heading, pages };
}

/**
 * First drawn occurrence of each chapter title AFTER the visual TOC, i.e. the
 * chapter heading itself (running headers only appear on later pages of a
 * chapter, and openers suppress them).
 */
function chapterStartPages(doc: RecordingJsPDF, titles: string[], afterPage: number): number[] {
  return titles.map((title) => {
    const needle = title.toLowerCase();
    const call = doc.drawn.find((c) => c.page > afterPage && c.text.toLowerCase().includes(needle));
    if (!call) throw new Error(`chapter title never drawn after page ${afterPage}: ${title}`);
    return call.page;
  });
}

function lastTocPage(doc: RecordingJsPDF): number {
  const { pages } = findToc(doc);
  return pages.length ? Math.max(...pages) : 0;
}

function modeOf(values: number[]): number {
  const counts = new Map<number, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best = values[0]!;
  let bestCount = 0;
  for (const [v, count] of counts) {
    if (count > bestCount) {
      best = v;
      bestCount = count;
    }
  }
  return best;
}

function chapterTitleAt(titles: string[], starts: number[], page: number): string {
  let current = titles[0]!;
  for (let i = 0; i < starts.length; i += 1) {
    if (starts[i]! <= page) current = titles[i]!;
  }
  return current;
}

describe('DovePress recorded PDF build', () => {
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

  beforeEach(() => {
    resetRecordingDocs();
  });

  it('recto chapter starts land on odd pages (recorded build)', async () => {
    const titles = detectChapters(SAMPLE_MANUSCRIPT).map((c) => c.title);
    expect(titles.length).toBeGreaterThan(2);

    const rectoOn = setVerifyTheme(makeState(), { gutterMargin: 18, rectoChapterStarts: true });
    await buildPdf(rectoOn, '6x9');
    const onDoc = renderDoc();
    const onStarts = chapterStartPages(onDoc, titles, lastTocPage(onDoc));
    const onPages = onDoc.pageCount;

    resetRecordingDocs();

    const rectoOff = setVerifyTheme(makeState(), { gutterMargin: 18, rectoChapterStarts: false });
    await buildPdf(rectoOff, '6x9');
    const offDoc = renderDoc();
    const offStarts = chapterStartPages(offDoc, titles, lastTocPage(offDoc));
    const offPages = offDoc.pageCount;

    expect(onStarts.length).toBe(titles.length);
    onStarts.forEach((page, i) => {
      expect(page % 2, `${titles[i]} starts on page ${page}`).toBe(1);
    });
    for (let i = 1; i < onStarts.length; i += 1) {
      expect(onStarts[i]!, `${titles[i]} after ${titles[i - 1]}`).toBeGreaterThan(onStarts[i - 1]!);
    }
    for (let i = 1; i < offStarts.length; i += 1) {
      expect(offStarts[i]!, `${titles[i]} after ${titles[i - 1]}`).toBeGreaterThan(offStarts[i - 1]!);
    }

    // Fake metrics differ from real jsPDF, so only the structural relation holds.
    expect(onPages).toBeGreaterThanOrEqual(offPages);
  }, 120000);

  it('visual TOC entries carry dot leaders and the true chapter start pages (recorded build)', async () => {
    const titles = detectChapters(SAMPLE_MANUSCRIPT).map((c) => c.title);
    const state = setVerifyTheme(makeState(), { includeVisualToc: true });
    await buildPdf(state, '6x9');
    const doc = renderDoc();

    const toc = findToc(doc);
    expect(toc.heading, 'a drawn "Contents" heading').toBeDefined();
    expect(toc.pages.length).toBeGreaterThan(0);

    const afterToc = Math.max(...toc.pages);
    const starts = chapterStartPages(doc, titles, afterToc);
    const entries = toc.pages.flatMap((page) => linesOnPage(doc, page));

    titles.forEach((title, i) => {
      const needle = title.toLowerCase();
      const entry = entries.find((line) => line.toLowerCase().includes(needle) && LEADER.test(line));
      expect(entry, `visual TOC entry with dot leader for ${title}`).toBeDefined();
      const match = /(\d+)\s*$/.exec(entry!);
      expect(match, `trailing page number on TOC entry: ${entry}`).not.toBeNull();
      const listed = Number(match![1]);
      expect(listed).toBeGreaterThan(0);
      expect(listed, `TOC page for ${title}`).toBe(starts[i]!);
    });
  }, 120000);

  it('PDF embeds the real Merriweather + Playfair Display TTF bytes (recorded build)', async () => {
    await buildPdf(makeState(), '6x9');
    const doc = renderDoc();

    const registrations: { file: string; family: string; style: string }[] = [
      { file: 'merriweather-normal.ttf', family: 'Merriweather', style: 'normal' },
      { file: 'merriweather-bold.ttf', family: 'Merriweather', style: 'bold' },
      { file: 'merriweather-italic.ttf', family: 'Merriweather', style: 'italic' },
      { file: 'playfair-display-normal.ttf', family: 'Playfair Display', style: 'normal' },
      { file: 'playfair-display-bold.ttf', family: 'Playfair Display', style: 'bold' },
      { file: 'playfair-display-italic.ttf', family: 'Playfair Display', style: 'italic' },
    ];

    for (const { file, family, style } of registrations) {
      const vfs = doc.calls.addFileToVFS.find((c) => c.file === file);
      expect(vfs, `addFileToVFS(${file})`).toBeDefined();
      const embedded = Buffer.from(vfs!.data, 'base64');
      const onDisk = readFileSync(join(FONTS_DIR, file));
      expect(embedded.length, `${file} byte length`).toBe(onDisk.length);
      expect(embedded.equals(onDisk), `${file} bytes match public/fonts`).toBe(true);

      const registered = doc.calls.addFont.some(
        (c) => c.file === file && c.family === family && c.style === style,
      );
      expect(registered, `addFont(${file}, ${family}, ${style})`).toBe(true);
    }
  }, 120000);

  it('mirrored headers and folios alternate by page parity (recorded build)', async () => {
    const state = makeMirrorState();
    await buildPdf(state, '6x9');
    const doc = renderDoc();
    expect(doc.pageCount).toBeGreaterThanOrEqual(1);

    // bookAuthor() prefers penName, then author, then 'Author' (src/dovepress/export.ts).
    const frontMatter = SAMPLE_FRONT_MATTER as unknown as Record<string, unknown>;
    const author =
      String(frontMatter['penName'] ?? '').trim() ||
      String(frontMatter['author'] ?? '').trim() ||
      'Author';
    expect(author.length, 'sample front matter author').toBeGreaterThan(0);
    const AUTHOR = author.toUpperCase();
    const BOOK_TITLE = String(frontMatter['title'] ?? '')
      .trim()
      .toUpperCase();
    expect(BOOK_TITLE.length, 'sample front matter title').toBeGreaterThan(0);

    const titles = state.chapters.map((c) => c.title);
    const toc = findToc(doc);
    const afterToc = toc.pages.length ? Math.max(...toc.pages) : 0;
    const starts = chapterStartPages(doc, titles, afterToc);
    const firstBodyPage = Math.min(...starts);
    const openers = new Set(starts);

    const pages = allPages(doc);
    const blankPages = new Set(pages.filter((p) => doc.textOnPage(p).length === 0));
    // The Contents page lists a "Copyright page" TOC entry, so /copyright|©/i would
    // misclassify it. Identify the copyright page by its actual body sentence.
    const copyrightPages = pages.filter((p) => pageText(doc, p).includes('Not for distribution'));
    expect(copyrightPages.length, 'a drawn copyright page').toBeGreaterThan(0);

    // Back matter (About the Author) runs after the body and carries the book-title
    // recto header rather than the current chapter title. Ignore TOC listings of it.
    const backMatterPages = pages.filter(
      (p) =>
        p > firstBodyPage &&
        !toc.pages.includes(p) &&
        doc.textOnPage(p).some((c) => c.text.trim() === 'About the Author'),
    );
    expect(backMatterPages.length, 'a drawn About the Author page').toBeGreaterThan(0);

    // Header baseline, derived from the mirrored verso author headers.
    const authorHeaders = doc.drawn.filter((c) => c.text.trim() === AUTHOR);
    expect(authorHeaders.length, 'uppercase author drawn as a verso header').toBeGreaterThan(1);
    const headerY = modeOf(authorHeaders.map((c) => ry(c.y)));
    const headersOn = (page: number) => doc.textOnPage(page).filter((c) => ry(c.y) === headerY);
    const headerTextOn = (page: number) =>
      headersOn(page)
        .map((c) => c.text.trim())
        .join(' ')
        .trim();

    // Front matter = pages before both the Contents page and the first chapter.
    const frontMatterEnd = Math.min(firstBodyPage, toc.heading ? toc.heading.page : firstBodyPage) - 1;
    const frontMatterPages = pages.filter((p) => p <= frontMatterEnd);
    expect(frontMatterPages.length, 'front matter pages before the body').toBeGreaterThan(0);

    // The Contents page is not header-suppressed front matter: it carries the verso
    // author header.
    expect(toc.heading, 'a drawn Contents heading').toBeTruthy();
    expect(headerTextOn(toc.heading!.page), 'verso author header on the Contents page').toBe(AUTHOR);

    for (const page of [...frontMatterPages, ...openers, ...blankPages, ...copyrightPages]) {
      expect(headersOn(page).length, `no running header on page ${page}`).toBe(0);
    }

    const bodyContinuations = pages.filter(
      (p) =>
        p >= firstBodyPage &&
        !openers.has(p) &&
        !blankPages.has(p) &&
        !copyrightPages.includes(p) &&
        !backMatterPages.includes(p),
    );
    const verso = bodyContinuations.filter((p) => p % 2 === 0);
    const recto = bodyContinuations.filter((p) => p % 2 === 1);
    expect(verso.length, 'verso continuation pages').toBeGreaterThan(0);
    expect(recto.length, 'recto continuation pages').toBeGreaterThan(0);

    for (const page of verso) {
      expect(headerTextOn(page), `verso header on page ${page}`).toBe(AUTHOR);
    }
    for (const page of recto) {
      expect(headerTextOn(page), `recto header on page ${page}`).toBe(
        chapterTitleAt(titles, starts, page).toUpperCase(),
      );
    }

    // Folio baseline, derived from the standalone numeric calls in the body.
    const folioCandidates = doc.drawn.filter(
      (c) => c.page >= firstBodyPage && /^\d+$/.test(c.text.trim()),
    );
    expect(folioCandidates.length, 'drawn folios').toBeGreaterThan(2);
    const folioY = modeOf(folioCandidates.map((c) => ry(c.y)));
    const foliosOn = (page: number) =>
      doc.textOnPage(page).filter((c) => ry(c.y) === folioY && /^\d+$/.test(c.text.trim()));

    for (const page of copyrightPages) {
      expect(foliosOn(page).length, `no folio on copyright page ${page}`).toBe(0);
    }
    for (const page of blankPages) {
      expect(foliosOn(page).length, `no folio on blank page ${page}`).toBe(0);
    }

    let versoFolios = 0;
    let rectoFolios = 0;
    for (const page of bodyContinuations) {
      const folios = foliosOn(page);
      expect(folios.length, `one folio on page ${page}`).toBe(1);
      const x = folios[0]!.x;
      if (page % 2 === 0) {
        expect(x, `verso folio left of center on page ${page}`).toBeLessThan(PAGE_CENTER_X);
        versoFolios += 1;
      } else {
        expect(x, `recto folio right of center on page ${page}`).toBeGreaterThan(PAGE_CENTER_X);
        rectoFolios += 1;
      }
    }
    expect(versoFolios).toBeGreaterThan(0);
    expect(rectoFolios).toBeGreaterThan(0);

    // Back matter keeps a running header, but it falls back to the book title (not
    // the last chapter title), and keeps exactly one outer-edge folio.
    for (const page of backMatterPages) {
      expect(headerTextOn(page), `book-title header on back matter page ${page}`).toBe(BOOK_TITLE);
      const folios = foliosOn(page);
      expect(folios.length, `one folio on back matter page ${page}`).toBe(1);
      const x = folios[0]!.x;
      if (page % 2 === 0) {
        expect(x, `verso folio left of center on back matter page ${page}`).toBeLessThan(
          PAGE_CENTER_X,
        );
      } else {
        expect(x, `recto folio right of center on back matter page ${page}`).toBeGreaterThan(
          PAGE_CENTER_X,
        );
      }
    }
  }, 120000);
});