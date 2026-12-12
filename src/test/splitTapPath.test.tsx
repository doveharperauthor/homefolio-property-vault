import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AppContent } from '../dovepress/App';
import { AppProvider } from '../dovepress/store';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { computeSplitPoint } from '../dovepress/splitPoint';
import { getChapterRawMap, rawToContentOffset } from '../dovepress/splitOffset';
import { detectChapters } from '../dovepress/chapterDetector';

// Introduction first, Abstract second. Abstract is the split target.
const RAW_TWO =
  '# Introduction\n\nIntro words come first here.\n\n# Abstract\n\nOne two three four five six seven eight.\n';

// Abstract first, so the reorder test can move it down below Introduction.
const RAW_REORDER =
  '# Abstract\n\nAbstract body alpha beta gamma delta.\n\n# Introduction\n\nIntro text lives here.\n';

const ENTER_PROMPT = 'Tap where the new chapter should start.';
const READOUT_RE = /Word \d+ · Character \d+/;

function outsideMessage(title: string): string {
  return `That tap was outside this chapter. Tap in the text of \u201C${title}\u201D.`;
}

function seed(raw: string, activePanel = 'manuscript') {
  const chapters = detectChapters(raw);
  localStorage.setItem(
    'dovepress-state',
    JSON.stringify({
      frontMatter: { title: 'Test Book', author: 'A. Writer' },
      chapters,
      cover: null,
      series: [],
      themes: DEFAULT_THEMES,
      activeThemeId: 'modern-minimal',
      books: [{ id: 'book-1', title: 'Test Book', rawText: raw }],
      activeBookId: 'book-1',
      viewMode: 'scroll',
      deviceMode: 'print',
      activePanel,
      rawText: raw,
      isSaving: false,
      lastSaved: 0,
      setupDone: true,
    }),
  );
}

function renderWorkspace() {
  return render(
    <AppProvider>
      <AppContent />
    </AppProvider>,
  );
}

async function workspaceReady() {
  await waitFor(() => {
    const main = document.querySelector('main');
    if (!main || (main.textContent ?? '').includes('Loading...')) {
      throw new Error('panel still loading');
    }
  });
}

function tab(name: string): HTMLButtonElement {
  const header = document.querySelector('header');
  if (!header) throw new Error('workspace <header> was not rendered');
  return within(header as HTMLElement).getByRole('button', { name }) as HTMLButtonElement;
}

function textarea(): HTMLTextAreaElement {
  return screen.getByPlaceholderText('Paste your manuscript here...') as HTMLTextAreaElement;
}

type TapKind = 'select' | 'click';

/** Place the caret at a raw offset, then dispatch one event of the given kind. */
function tapAt(pos: number, kind: TapKind = 'click') {
  const ta = textarea();
  ta.setSelectionRange(pos, pos);
  if (kind === 'select') fireEvent.select(ta);
  else fireEvent.click(ta);
}

function splitHereButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: 'Split here' }) as HTMLButtonElement;
}

/** The readout string the app should show for a tap at rawPos, targeting `title`. */
function expectedReadout(raw: string, title: string, rawPos: number): string {
  const chapters = detectChapters(raw);
  const chapter = chapters.find((c) => c.title === title);
  if (!chapter) throw new Error(`no chapter titled ${title}`);
  const map = getChapterRawMap(raw, chapters, chapter.id);
  if (!map) throw new Error(`no raw map for ${title}`);
  const point = computeSplitPoint(chapter.content, rawToContentOffset(map, rawPos));
  return `Word ${point.wordIndex} · Character ${point.offset}`;
}

/** Offset one character into `word` inside the chapter that starts at `heading`.
 * Headings are matched by title text: re-serialization (reorder, rename)
 * rewrites '# Abstract' as a numbered heading, so a literal '# Abstract'
 * lookup fails after any reorder. */
function midWord(raw: string, heading: string, word: string): number {
  const title = heading.replace(/^#+\s*/, '');
  const m = new RegExp(`^#{1,6}.*${title}`, 'm').exec(raw);
  if (!m) throw new Error(`heading ${heading} not in raw`);
  const headingAt = m.index;
  const at = raw.indexOf(word, headingAt + m[0].length);
  if (at < 0) throw new Error(`word ${word} not found after ${heading}`);
  return at + 1;
}

function expectValidPoint(raw: string, title: string, pos: number, word: string) {
  expect(screen.queryByText(outsideMessage(title))).toBeNull();
  expect(screen.getByText(expectedReadout(raw, title, pos))).toBeTruthy();
  // Mid-word taps snap to the word start, so the preview begins with the word.
  expect(screen.getByText(/Starts with:/).textContent ?? '').toContain(word);
  // Split here uses aria-disabled (never the disabled attribute).
  expect(splitHereButton().getAttribute('aria-disabled')).toBe('false');
}

function expectOutside(title: string) {
  expect(screen.getByText(outsideMessage(title))).toBeTruthy();
  expect(screen.queryByText(READOUT_RE)).toBeNull();
  expect(splitHereButton().getAttribute('aria-disabled')).toBe('true');
}

/** Toolbar entry: caret at rawPos, then the Manuscript toolbar's Split chapter… button. */
async function enterSplitFromToolbar(rawPos: number) {
  tapAt(rawPos);
  const splitBtn = screen.getByRole('button', { name: 'Split chapter…' }) as HTMLButtonElement;
  expect(splitBtn.disabled).toBe(false);
  fireEvent.click(splitBtn);
  await waitFor(() => {
    expect(screen.getByText(ENTER_PROMPT)).toBeTruthy();
  });
}

async function openChaptersPanel() {
  fireEvent.click(tab('Chapters'));
  await waitFor(() => {
    expect(screen.getAllByRole('button', { name: 'Edit chapter…' }).length).toBeGreaterThan(0);
  });
}

function editButtons(): HTMLButtonElement[] {
  return screen.queryAllByRole('button', { name: 'Edit chapter…' }) as HTMLButtonElement[];
}

/** Sheet entry: open the sheet for chapter `index`, confirm its heading, press Split chapter…. */
async function enterSplitFromSheet(index: number, title: string) {
  const btn = editButtons()[index];
  if (!btn) throw new Error(`no Edit chapter… button at index ${index}`);
  fireEvent.click(btn);
  const dialog = await waitFor(() => screen.getByRole('dialog'));
  expect(within(dialog).getByText(`Chapter ${index + 1} — ${title}`)).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Split chapter…' }));
  await waitFor(() => {
    expect(screen.getByText(ENTER_PROMPT)).toBeTruthy();
  });
}

describe('split tap path (Fix 2)', () => {
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it.each<TapKind>(['select', 'click'])(
    'three successive in-chapter taps move the point each time (%s events)',
    async (kind) => {
      seed(RAW_TWO);
      renderWorkspace();
      await workspaceReady();
      await enterSplitFromToolbar(midWord(RAW_TWO, '# Abstract', 'two'));
      const initial = expectedReadout(RAW_TWO, 'Abstract', midWord(RAW_TWO, '# Abstract', 'two'));
      expect(screen.getByText(initial)).toBeTruthy();

      let previous = initial;
      for (const word of ['four', 'six', 'eight']) {
        const pos = midWord(RAW_TWO, '# Abstract', word);
        tapAt(pos, kind);
        const expected = expectedReadout(RAW_TWO, 'Abstract', pos);
        // Guard the fixture: each tap must land on a different point, and
        // none at content offset 0 (the old stuck-at-0 symptom).
        expect(expected).not.toBe(previous);
        expect(expected).not.toMatch(/Character 0$/);
        expectValidPoint(RAW_TWO, 'Abstract', pos, word);
        expect(screen.queryByText(previous)).toBeNull();
        previous = expected;
      }
    },
  );

  it('a tap in another chapter shows the outside message; a tap back inside restores the point', async () => {
    seed(RAW_TWO);
    renderWorkspace();
    await workspaceReady();
    await enterSplitFromToolbar(midWord(RAW_TWO, '# Abstract', 'three'));

    tapAt(midWord(RAW_TWO, '# Introduction', 'come'));
    expectOutside('Abstract');

    const inside = midWord(RAW_TWO, '# Abstract', 'five');
    tapAt(inside);
    expectValidPoint(RAW_TWO, 'Abstract', inside, 'five');
  });

  it('a tap on the target chapter heading line is outside the chapter', async () => {
    seed(RAW_TWO);
    renderWorkspace();
    await workspaceReady();
    await enterSplitFromToolbar(midWord(RAW_TWO, '# Abstract', 'three'));

    // Inside the word "Abstract" on the heading line itself.
    tapAt(RAW_TWO.indexOf('# Abstract') + 4);
    expectOutside('Abstract');
  });

  it('sheet entry after moving the target chapter down targets the moved chapter', async () => {
    seed(RAW_REORDER);
    renderWorkspace();
    await workspaceReady();
    await openChaptersPanel();

    // Abstract is first; move it below Introduction via its edit sheet
    // (Move down lives in the sheet, not on the list row).
    const firstEdit = editButtons()[0];
    if (!firstEdit) throw new Error('no Edit chapter… button');
    fireEvent.click(firstEdit);
    const sheet = await waitFor(() => screen.getByRole('dialog'));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Move down' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    await enterSplitFromSheet(1, 'Abstract');

    // REORDER_CHAPTERS reorders state.chapters only; rawText keeps the
    // pre-reorder text order (Abstract still first in the manuscript).
    // The split target must still resolve to Abstract (by id), now
    // chapter 2 in the list — asserted by enterSplitFromSheet above.
    const raw = textarea().value;
    const introAt = raw.search(/^#{1,6}.*Introduction/m);
    const abstractAt = raw.search(/^#{1,6}.*Abstract/m);
    expect(abstractAt).toBeGreaterThanOrEqual(0);
    expect(introAt).toBeGreaterThan(abstractAt);

    const inside = midWord(raw, '# Abstract', 'gamma');
    tapAt(inside);
    expectValidPoint(raw, 'Abstract', inside, 'gamma');

    // A tap in the other chapter is outside the target.
    tapAt(midWord(raw, '# Introduction', 'lives'));
    expectOutside('Abstract');
  });

  it('outside, then inside, then Split completes and returns to Chapters', async () => {
    seed(RAW_TWO);
    renderWorkspace();
    await workspaceReady();
    await openChaptersPanel();
    expect(editButtons()).toHaveLength(2);

    await enterSplitFromSheet(1, 'Abstract');

    tapAt(midWord(RAW_TWO, '# Introduction', 'words'));
    expectOutside('Abstract');

    const inside = midWord(RAW_TWO, '# Abstract', 'five');
    tapAt(inside);
    expectValidPoint(RAW_TWO, 'Abstract', inside, 'five');

    fireEvent.click(splitHereButton());
    const dialog = await waitFor(() => screen.getByRole('dialog'));
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Methods' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Split' }));

    // Sheet origin: the panel returns to Chapters with one more chapter.
    await waitFor(() => {
      expect(editButtons()).toHaveLength(3);
    });
    expect(screen.queryByPlaceholderText('Paste your manuscript here...')).toBeNull();

    fireEvent.click(tab('Write'));
    await waitFor(() => {
      expect(textarea().value).toMatch(/^#{1,6}\s+Methods\s*$/m);
    });
    const raw = textarea().value;
    // The new heading sits between "four" and "five" inside the old Abstract body.
    expect(raw.indexOf('four')).toBeLessThan(raw.indexOf('Methods'));
    expect(raw.indexOf('Methods')).toBeLessThan(raw.indexOf('five'));
  });
});
