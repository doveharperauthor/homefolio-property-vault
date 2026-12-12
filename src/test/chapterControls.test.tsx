import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { saveImageRecord, getImageRecord } from '../dovepress/imageStorage';
import type { StoredImageRecord } from '../dovepress/types';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import JSZip from 'jszip';
import React from 'react';
import { AppProvider } from '../dovepress/store';
import ChaptersPanel from '../dovepress/panels/ChaptersPanel';
import ManuscriptPanel from '../dovepress/panels/ManuscriptPanel';
import { buildEpub, isTocChapter } from '../dovepress/export';
import { DEFAULT_THEMES } from '../dovepress/themes';
import type { AppState, Chapter } from '../dovepress/types';

// jsdom's Blob may not implement arrayBuffer(); shim it via FileReader.
if (!Blob.prototype.arrayBuffer) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (Blob.prototype as any).arrayBuffer = function arrayBuffer(this: Blob) {
    return new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(this);
    });
  };
}

const STORAGE_KEY = 'dovepress-state';
const FONTS_DIR = join(process.cwd(), 'public', 'fonts');

type TestChapter = {
  id: string;
  title: string;
  content: string;
  order: number;
  includeInToc?: boolean;
};

const words = (n: number) => Array(n).fill('word').join(' ');

function makeChapters(): TestChapter[] {
  return [
    { id: 'c1', title: 'Chapter One', content: '', order: 0 },
    { id: 'c2', title: 'Chapter Two', content: 'solo', order: 1 },
    { id: 'c3', title: 'Chapter Three', content: words(500), order: 2 },
    { id: 'c4', title: 'Chapter Four', content: words(501), order: 3 },
  ];
}

function makeState(chapters: TestChapter[]): AppState {
  return {
    frontMatter: { title: 'Test Book', author: 'Test Author', penName: '', dedication: '', copyrightText: '', aboutAuthor: '' },
    chapters,
    cover: null,
    series: [],
    themes: DEFAULT_THEMES,
    activeThemeId: 'modern-minimal',
    books: [{ id: 'book-1', title: 'Test Book', seriesId: null, seriesPosition: null, themeOverride: null, dropCapsOverride: null, bodyFontOverride: null, headingFontOverride: null, sceneBreakOrnamentOverride: null }],
    activeBookId: 'book-1',
    viewMode: 'scroll',
    deviceMode: 'print',
    activePanel: 'chapters',
    rawText: '',
    isSaving: false,
    lastSaved: 0,
  } as AppState;
}

function seed(chapters: TestChapter[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(makeState(chapters)));
}

function renderPanel() {
  return render(
    <AppProvider>
      <ChaptersPanel />
    </AppProvider>
  );
}

describe('ChaptersPanel image edit (r18 item 2)', () => {
  async function resetMediaDatabase(): Promise<void> {
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase('dovepress_media');
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    });
  }

  function makeRecord(overrides: Partial<StoredImageRecord> = {}): StoredImageRecord {
    const bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    return {
      id: 'img-1',
      fileName: 'photo.jpg',
      mimeType: 'image/jpeg',
      width: 800,
      height: 600,
      byteLength: bytes.byteLength,
      aspectRatio: 800 / 600,
      addedAt: Date.now(),
      data: bytes.buffer,
      ...overrides,
    };
  }

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('tapping thumbnail opens edit modal and replaces token in place', async () => {
    await resetMediaDatabase();
    await saveImageRecord(makeRecord({ id: 'img_thumb1', mimeType: 'image/png', fileName: 't1.png' }));
    seed([
      {
        id: 'c1',
        title: 'Chapter One',
        content: 'Body text.\n\n![Old alt](image:img_thumb1 "Old cap"){align=center}',
        order: 0,
      },
    ]);
    renderPanel();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit image: Old alt' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Edit image: Old alt' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Edit image' })).toBeTruthy());
    const altInput = screen.getByLabelText('Alt Text') as HTMLInputElement;
    expect(altInput.value).toBe('Old alt');
    fireEvent.change(altInput, { target: { value: 'New alt' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save edit' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit image: New alt' })).toBeTruthy());
    expect(screen.getAllByRole('button', { name: /Edit image:/ })).toHaveLength(1);
    expect(await getImageRecord('img_thumb1')).not.toBeNull();
    cleanup();
    localStorage.clear();
  });
});

function renderedTitles(): string[] {
  return screen
    .getAllByRole('button', { name: /^Chapter (One|Two|Three|Four)$/ })
    .map((el) => el.textContent ?? '');
}

beforeEach(() => {
  seed(makeChapters());
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('ChaptersPanel — word counts', () => {
  // Canonical count (bookWords.ts) includes the chapter title, so
  // "Chapter One" adds 2 words to every case.
  const cases = [
    { content: '', count: 2 }, // title only
    { content: 'solo', count: 3 }, // 2 + 1
    { content: words(500), count: 502 }, // 2 + 500
    { content: 'one\ntwo three\n\nfour', count: 6 }, // 2 + 4
  ];

  cases.forEach(({ content, count }) => {
    // Meta line (Step 6): `N words · M min read` at 200 wpm. The 0-word form
    // (read time omitted) is unreachable here because the title always counts.
    const chip = `${count.toLocaleString()} words · ${Math.ceil(count / 200)} min read`;
    it(`shows meta ${chip}`, () => {
      seed([{ id: 'c1', title: 'Chapter One', content, order: 0 }]);
      renderPanel();
      expect(screen.getByText(chip)).toBeTruthy();
    });
  });
});

describe('ChaptersPanel — reading time', () => {
  // `body` = words in content; `count` = canonical (body + 2 title words).
  const cases = [
    { body: 1, count: 3, minutes: 1 },
    { body: 250, count: 252, minutes: 2 },
    { body: 251, count: 253, minutes: 2 },
    { body: 500, count: 502, minutes: 3 },
    { body: 501, count: 503, minutes: 3 },
  ];

  // A titled chapter can no longer show the 0-word meta: the title alone
  // counts ("Chapter One" = 2 words), so an empty body reads "2 words · 1 min read".
  // The omit-read-time-at-0 branch is unreachable for titled chapters.
  it('counts the title for a chapter with an empty body', () => {
    seed([{ id: 'c1', title: 'Chapter One', content: '', order: 0 }]);
    renderPanel();
    expect(screen.getByText('2 words · 1 min read')).toBeTruthy();
    expect(screen.queryByText('0 words')).toBeNull();
  });

  cases.forEach(({ body, count, minutes }) => {
    it(`shows "${minutes} min read" in the meta line for ${count} words (${body} in body)`, () => {
      seed([
        {
          id: 'c1',
          title: 'Chapter One',
          content: words(body),
          order: 0,
        },
      ]);
      renderPanel();
      expect(screen.getByText(`${count.toLocaleString()} words · ${minutes} min read`)).toBeTruthy();
    });
  });
});

function openSheetFor(index: number) {
  const buttons = screen.getAllByRole('button', { name: 'Edit chapter…' });
  if (!buttons[index]) throw new Error('no Edit chapter… button');
  fireEvent.click(buttons[index]);
}

function closeSheet() {
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
}

describe('ChaptersPanel — move controls', () => {
  it('disables move-up on the first row and move-down on the last row', () => {
    renderPanel();
    openSheetFor(0);
    expect((screen.getByRole('button', { name: 'Move up' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Move down' }) as HTMLButtonElement).disabled).toBe(false);
    closeSheet();

    openSheetFor(3);
    expect((screen.getByRole('button', { name: 'Move down' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Move up' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('moves a chapter up, swapping rendered order', () => {
    renderPanel();
    expect(renderedTitles()).toEqual([
      'Chapter One',
      'Chapter Two',
      'Chapter Three',
      'Chapter Four',
    ]);
    openSheetFor(2);
    fireEvent.click(screen.getByRole('button', { name: 'Move up' }));
    expect(renderedTitles()).toEqual([
      'Chapter One',
      'Chapter Three',
      'Chapter Two',
      'Chapter Four',
    ]);
  });

  it('moves a chapter down, swapping rendered order', () => {
    renderPanel();
    openSheetFor(1);
    fireEvent.click(screen.getByRole('button', { name: 'Move down' }));
    expect(renderedTitles()).toEqual([
      'Chapter One',
      'Chapter Three',
      'Chapter Two',
      'Chapter Four',
    ]);
  });
});

describe('ChaptersPanel — include in table of contents', () => {
  it('reflects includeInToc (false = Not in contents, absent = In contents) and toggles both ways', () => {
    seed([
      { id: 'c1', title: 'Chapter One', content: 'one', order: 0, includeInToc: false },
      { id: 'c2', title: 'Chapter Two', content: 'two', order: 1 },
    ]);
    renderPanel();

    expect(screen.getAllByRole('button', { name: 'Not in contents' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'In contents ✓' })).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Not in contents' }));
    expect(screen.getAllByRole('button', { name: 'In contents ✓' })).toHaveLength(2);

    fireEvent.click(screen.getAllByRole('button', { name: 'In contents ✓' })[1]!);
    expect(screen.getAllByRole('button', { name: 'Not in contents' })).toHaveLength(1);
  });
});

describe('ChaptersPanel — delete', () => {
  it('removes the chapter row after confirming', () => {
    renderPanel();
    expect(screen.getByRole('button', { name: 'Chapter Two' })).toBeTruthy();

    openSheetFor(1);
    fireEvent.click(screen.getByRole('button', { name: 'Delete chapter' }));
    // Fix G (Round 25): delete now asks in an in-app popover, not window.confirm.
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    expect(screen.queryByRole('button', { name: 'Chapter Two' })).toBeNull();
    expect(renderedTitles()).toEqual(['Chapter One', 'Chapter Three', 'Chapter Four']);
  });
});

describe('isTocChapter', () => {
  const base = { id: 'c1', title: 'Chapter One', content: 'text', order: 0 };

  it('returns false when includeInToc is false', () => {
    expect(isTocChapter({ ...base, includeInToc: false } as unknown as Chapter)).toBe(false);
  });

  it('returns true when includeInToc is true', () => {
    expect(isTocChapter({ ...base, includeInToc: true } as unknown as Chapter)).toBe(true);
  });

  it('defaults to true when includeInToc is absent', () => {
    expect(isTocChapter({ ...base } as unknown as Chapter)).toBe(true);
  });
});

describe('buildEpub — TOC filtering', () => {
  it('excludes includeInToc:false chapters from every TOC but keeps their chapter file', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const file = String(url).replace('/fonts/', '');
        const buf = readFileSync(join(FONTS_DIR, file));
        return new Response(buf as unknown as BodyInit, { status: 200 });
      })
    );

    const chapters: TestChapter[] = [
      { id: 'c1', title: 'Chapter One', content: 'first chapter body', order: 0 },
      {
        id: 'c2',
        title: 'Chapter Two',
        content: 'hidden chapter body',
        order: 1,
        includeInToc: false,
      },
      { id: 'c3', title: 'Chapter Three', content: 'third chapter body', order: 2 },
    ];

    const blob = await buildEpub(makeState(chapters));
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());

    const toc = await zip.file('OEBPS/toc.xhtml')?.async('string');
    const nav = await zip.file('OEBPS/nav.xhtml')?.async('string');
    const ncx = await zip.file('OEBPS/toc.ncx')?.async('string');

    expect(toc).toBeTruthy();
    expect(nav).toBeTruthy();
    expect(ncx).toBeTruthy();

    for (const doc of [toc!, nav!, ncx!]) {
      expect(doc).toContain('Chapter One');
      expect(doc).toContain('Chapter Three');
      expect(doc).not.toContain('Chapter Two');
    }

    // Positional numbering must not renumber the surviving entry.
    expect(toc!).toContain('Chapter Three');

    // Excluded chapters still export as chapter files.
    expect(zip.file('OEBPS/chapter-2.xhtml')).not.toBeNull();

    vi.unstubAllGlobals();
  });
});

describe('FindReplaceModal — through ManuscriptPanel', () => {
  // The modal now opens in Find-only mode (Round 24 D4). Tests that assert
  // replace UI must switch the modal into Find & Replace mode first. The
  // toggle lives inside the dialog; scope the query there because the
  // Manuscript header button is also named 'Find & Replace'.
  function openReplaceMode() {
    fireEvent.click(screen.getByRole('button', { name: 'Find & Replace' }));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Find & Replace' })).getByRole('button', {
        name: 'Find & Replace',
      }),
    );
  }


  function renderManuscript() {
    return render(
      <AppProvider>
        <ManuscriptPanel />
      </AppProvider>
    );
  }

  const roseChapters = (): TestChapter[] => [
    { id: 'c1', title: 'Chapter One', content: 'A rose is a rose.', order: 0 },
    { id: 'c2', title: 'Chapter Two', content: 'No flowers here.', order: 1 },
    { id: 'c3', title: 'Chapter Three', content: 'rose ROSE Rose', order: 2 },
  ];

  const EMPTY_HELPER = 'Enter text to search across all chapter bodies.';
  const NO_MATCHES =
    'No matches found in chapter content. Check spelling, case sensitivity, or whole-word matching.';

  it('shows the empty-query helper before anything is typed', () => {
    seed(roseChapters());
    renderManuscript();
    fireEvent.click(screen.getByRole('button', { name: 'Find & Replace' }));

    expect(screen.getByText(EMPTY_HELPER)).toBeTruthy();
    expect(screen.queryAllByRole('button', { name: 'Replace This Match' })).toHaveLength(0);
  });

  it('groups case-insensitive matches under their chapter headings', () => {
    seed(roseChapters());
    renderManuscript();
    openReplaceMode();
    fireEvent.change(screen.getByLabelText('Find'), { target: { value: 'rose' } });

    expect(screen.getByText('5 matches')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Replace This Match' })).toHaveLength(5);
    expect(screen.getAllByText('Chapter One').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Chapter Three').length).toBeGreaterThan(0);
    expect(screen.queryByText('Chapter Two')).toBeNull();
    expect(screen.queryByText(/No flowers here/)).toBeNull();
  });

  it('shows the zero-results text and disables Replace All when nothing matches', () => {
    seed(roseChapters());
    renderManuscript();
    openReplaceMode();
    fireEvent.change(screen.getByLabelText('Find'), { target: { value: 'tulip' } });

    expect(screen.getByText(NO_MATCHES)).toBeTruthy();
    expect(screen.queryAllByRole('button', { name: 'Replace This Match' })).toHaveLength(0);
    const replaceAll = screen.getByRole('button', { name: 'Replace All' }) as HTMLButtonElement;
    expect(replaceAll.disabled).toBe(true);
  });

  it('Match case narrows the results and unchecking widens them again', () => {
    seed(roseChapters());
    renderManuscript();
    openReplaceMode();
    fireEvent.change(screen.getByLabelText('Find'), { target: { value: 'Rose' } });
    expect(screen.getByText('5 matches')).toBeTruthy();

    fireEvent.click(screen.getByLabelText('Match case'));
    expect(screen.getByText('1 match')).toBeTruthy();
    expect(screen.queryByText('5 matches')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Replace This Match' })).toHaveLength(1);

    fireEvent.click(screen.getByLabelText('Match case'));
    expect(screen.getByText('5 matches')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Replace This Match' })).toHaveLength(5);
  });

  it('Whole words only skips substring hits inside larger words', () => {
    seed([{ id: 'c1', title: 'Chapter One', content: 'a rosebush bloomed', order: 0 }]);
    renderManuscript();
    openReplaceMode();
    fireEvent.change(screen.getByLabelText('Find'), { target: { value: 'rose' } });

    fireEvent.click(screen.getByLabelText('Whole words only'));
    expect(screen.getByText(NO_MATCHES)).toBeTruthy();
    expect(screen.queryAllByRole('button', { name: 'Replace This Match' })).toHaveLength(0);

    fireEvent.click(screen.getByLabelText('Whole words only'));
    expect(screen.getByText('1 match')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Replace This Match' })).toHaveLength(1);
  });

  it('Replace All cancels cleanly, confirms every match, and Undo restores them', () => {
    seed(roseChapters());
    renderManuscript();
    openReplaceMode();
    fireEvent.change(screen.getByLabelText('Find'), { target: { value: 'rose' } });
    fireEvent.change(screen.getByLabelText('Replace with'), { target: { value: 'lily' } });
    expect(screen.getByText('5 matches')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Replace All' }));
    expect(screen.getByText('Replace 5 matches across 2 chapters?')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('5 matches')).toBeTruthy();
    expect(screen.queryByText(NO_MATCHES)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Undo Last Replace' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Replace All' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Replace All' }));
    expect(screen.getByText(NO_MATCHES)).toBeTruthy();
    expect(screen.queryByText('5 matches')).toBeNull();
    expect(screen.queryAllByRole('button', { name: 'Replace This Match' })).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Undo Last Replace' }));
    expect(screen.getByText('5 matches')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Replace This Match' })).toHaveLength(5);
    expect(screen.getAllByText('Chapter One').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Chapter Three').length).toBeGreaterThan(0);
  });

  it('Replace This Match replaces a single hit and Undo brings it back', () => {
    seed(roseChapters());
    renderManuscript();
    openReplaceMode();
    fireEvent.change(screen.getByLabelText('Find'), { target: { value: 'rose' } });
    fireEvent.change(screen.getByLabelText('Replace with'), { target: { value: 'lily' } });
    expect(screen.getByText('5 matches')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Undo Last Replace' })).toBeNull();

    fireEvent.click(screen.getAllByRole('button', { name: 'Replace This Match' })[0]!);
    expect(screen.getByText('4 matches')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Replace This Match' })).toHaveLength(4);

    fireEvent.click(screen.getByRole('button', { name: 'Undo Last Replace' }));
    expect(screen.getByText('5 matches')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Replace This Match' })).toHaveLength(5);
  });

  it('closing the modal clears the query so reopening starts fresh', () => {
    seed(roseChapters());
    renderManuscript();
    fireEvent.click(screen.getByRole('button', { name: 'Find & Replace' }));
    fireEvent.change(screen.getByLabelText('Find'), { target: { value: 'rose' } });
    expect(screen.getByText('5 matches')).toBeTruthy();

    fireEvent.click(screen.getByText('Close'));
    expect(screen.queryByLabelText('Find')).toBeNull();
    expect(screen.queryByText('5 matches')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Find & Replace' }));
    expect(screen.getByText(EMPTY_HELPER)).toBeTruthy();
    expect((screen.getByLabelText('Find') as HTMLInputElement).value).toBe('');
    expect(screen.queryByText('5 matches')).toBeNull();
  });

  it('case-sensitive Replace All confirms with the literal plural wording', () => {
    seed(roseChapters());
    renderManuscript();
    openReplaceMode();
    fireEvent.change(screen.getByLabelText('Find'), { target: { value: 'Rose' } });
    fireEvent.click(screen.getByLabelText('Match case'));
    fireEvent.change(screen.getByLabelText('Replace with'), { target: { value: 'lily' } });
    expect(screen.getByText('1 match')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Replace All' }));
    expect(screen.getByText('Replace 1 matches across 1 chapters?')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm Replace All' }));
    expect(screen.getByText(NO_MATCHES)).toBeTruthy();
    expect(screen.queryAllByRole('button', { name: 'Replace This Match' })).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Undo Last Replace' })).toBeTruthy();
  });
});