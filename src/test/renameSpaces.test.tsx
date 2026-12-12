import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  getDefaultNormalizer,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { AppProvider } from '../dovepress/store';
import { DEFAULT_THEMES } from '../dovepress/themes';
import ChaptersPanel from '../dovepress/panels/ChaptersPanel';
import { AppContent } from '../dovepress/App';

// getByText collapses and trims whitespace by default, which would hide the
// exact bug under test. Use this for any text match where spacing matters.
const exact = { normalizer: getDefaultNormalizer({ trim: false, collapseWhitespace: false }) };

function seed(view: 'panel' | 'workspace' = 'panel') {
  localStorage.setItem(
    'dovepress-state',
    JSON.stringify({
      frontMatter: { title: 'Test Book', author: 'A. Writer' },
      chapters: [
        { id: 'c1', title: 'Introduction', content: 'First chapter text.', order: 0 },
        { id: 'c2', title: 'Chapter Two', content: 'Second chapter text.', order: 1 },
      ],
      cover: null,
      series: [],
      themes: DEFAULT_THEMES,
      activeThemeId: 'modern-minimal',
      books: [{ id: 'b1', title: 'Test Book' }],
      activeBookId: 'b1',
      viewMode: 'scroll',
      deviceMode: 'print',
      activePanel: 'chapters',
      rawText: '',
      isSaving: false,
      lastSaved: 0,
      // AppContent gates the workspace on setupDone (App.tsx:269); the
      // panel-only tests don't care, the workspace test needs it.
      setupDone: true,
    }),
  );

  render(
    <AppProvider>
      {view === 'workspace' ? <AppContent /> : <ChaptersPanel />}
    </AppProvider>,
  );
}

// Global Undo/Redo buttons. aria-label is undoText/redoText, so match the prefix.
// Disabled buttons stay in the accessibility tree, so this works at baseline too.
function historyButton(side: 'Undo' | 'Redo'): HTMLButtonElement {
  return screen.getByRole('button', { name: new RegExp(`^${side}\\b`) }) as HTMLButtonElement;
}

// Entry rows in the open HistoryPopover. The popover has no role or accessible
// name, so scope from its "<side> history" header up to the panel container
// (header span -> header row -> panel). Every button there except Close is an entry.
function historyRows(title: 'Undo history' | 'Redo history'): HTMLElement[] {
  const panel = screen.getByText(title).parentElement?.parentElement;
  if (!panel) throw new Error(`${title} panel not found`);
  return within(panel)
    .getAllByRole('button')
    .filter((b) => b.textContent !== 'Close');
}

function openSheet(index = 0): HTMLElement {
  const buttons = screen.getAllByRole('button', { name: 'Edit chapter…' });
  const button = buttons[index];
  if (!button) throw new Error(`no Edit chapter… button at index ${index}`);
  fireEvent.click(button);
  return screen.getByRole('dialog');
}

// getByLabelText matches the label's own text ("Title"). getByRole's
// accessible name would also include the embedded input's value.
function titleInput(): HTMLInputElement {
  return within(screen.getByRole('dialog')).getByLabelText('Title') as HTMLInputElement;
}

// Raw textContent of the sheet header, `Chapter N — ${chapter.title}`.
// It reads chapter.title from the store, so it reflects committed state.
function sheetHeading(): string {
  return within(screen.getByRole('dialog')).getByRole('heading', { level: 2 }).textContent ?? '';
}

function focusInput(input: HTMLInputElement) {
  act(() => {
    input.focus();
  });
}

// One change event per character, each built from the input's current DOM
// value. If the input were still driven by chapter.title, a trimmed value
// from the previous keystroke would be what the next keystroke appends to,
// which reproduces the original bug.
function typeKeys(input: HTMLInputElement, text: string) {
  for (const ch of text) {
    fireEvent.change(input, { target: { value: input.value + ch } });
  }
}

function clearInput(input: HTMLInputElement) {
  fireEvent.change(input, { target: { value: '' } });
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('chapter rename keeps spaces (Fix 3)', () => {
  it('dialog rename typed keystroke-by-keystroke keeps internal spaces', () => {
    seed();
    const dialog = openSheet(0);
    const input = titleInput();
    expect(input.value).toBe('Introduction');

    focusInput(input);
    typeKeys(input, ' ');
    // The trailing space must survive until the next keystroke lands.
    expect(input.value).toBe('Introduction ');
    typeKeys(input, 'TEST');
    expect(input.value).toBe('Introduction TEST');

    // Typing alone must not commit. The store still has the old title.
    expect(sheetHeading()).toBe('Chapter 1 — Introduction');

    fireEvent.blur(input);
    expect(sheetHeading()).toBe('Chapter 1 — Introduction TEST');
    expect(titleInput().value).toBe('Introduction TEST');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getAllByText('Introduction TEST', exact).length).toBeGreaterThan(0);
    expect(screen.queryByText('IntroductionTEST', exact)).toBeNull();
    expect(screen.queryByText('Introduction', exact)).toBeNull();
  });

  it('Enter commits the draft and blurs the input, leaving the sheet open', () => {
    seed();
    openSheet(0);
    const input = titleInput();

    focusInput(input);
    clearInput(input);
    typeKeys(input, 'The Long Way Home');
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(sheetHeading()).toBe('Chapter 1 — The Long Way Home');
    expect(titleInput().value).toBe('The Long Way Home');
    // handleTitleKeyDown calls currentTarget.blur(), so the blur handler ran
    // and consumed the skip guard.
    expect(document.activeElement).not.toBe(titleInput());
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  // Not expressible with the harness in this package: no Undo affordance or
  // history accessor is visible from ChaptersPanel. See the note.
  it('Enter then blur records exactly one history entry; one Undo restores "Introduction", a second Undo does not re-apply a duplicate rename', async () => {
    seed('workspace');

    // Baseline: empty history on both sides.
    expect(historyButton('Undo').getAttribute('aria-label')).toBe('Undo — Nothing to undo yet');
    expect(historyButton('Undo').disabled).toBe(true);
    expect(historyButton('Redo').disabled).toBe(true);

    // Panels are lazy: open Chapters and wait for its rows.
    fireEvent.click(screen.getByRole('button', { name: 'Chapters' }));
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Edit chapter…' }).length).toBeGreaterThan(0);
    });

    const dialog = openSheet(0);
    const input = titleInput();
    expect(input.value).toBe('Introduction');

    focusInput(input);
    typeKeys(input, ' TEST');
    expect(input.value).toBe('Introduction TEST');

    // Enter commits, then calls input.blur(). jsdom fires the real blur event,
    // so onBlur runs a second commit with the same value. This is the path
    // that could record a duplicate entry.
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
    expect(document.activeElement).not.toBe(input);
    expect(sheetHeading()).toBe('Chapter 1 — Introduction TEST');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    // One action recorded.
    expect(historyButton('Undo').getAttribute('aria-label')).toMatch(/^Undo: /);
    expect(historyButton('Undo').disabled).toBe(false);

    // The rename was the only action, so any second row is the duplicate.
    // The total count is a stricter check than counting rows by label text,
    // and it doesn't depend on the label wording in labelForAction.
    fireEvent.click(historyButton('Undo'));
    const rows = historyRows('Undo history');
    // A rename records a pair by design (UPDATE_CHAPTER "Renamed chapter" +
    // SET_RAW_TEXT "Edited manuscript"). The double-commit signature would
    // be TWO "Renamed chapter" rows; there must be exactly one.
    const renameRows = rows.filter((r) => (r.textContent ?? '').includes('Renamed chapter'));
    expect(renameRows).toHaveLength(1);
    expect(rows).toHaveLength(2);
    const [row] = renameRows;
    if (!row) throw new Error('no history row');

    // Jump to the single entry, which restores its pre-rename snapshot.
    fireEvent.click(row);
    expect(screen.queryByText('Undo history')).toBeNull();
    expect(screen.getAllByText('Introduction', exact).length).toBeGreaterThan(0);
    expect(screen.queryByText('Introduction TEST', exact)).toBeNull();
    // A duplicate entry would still be on the past stack and leave an "Undo: …" label.
    expect(historyButton('Undo').getAttribute('aria-label')).toBe('Undo — Nothing to undo yet');
    expect(historyButton('Undo').disabled).toBe(true);
    // The undone rename moved to the redo stack.
    expect(historyButton('Redo').disabled).toBe(false);

    // Second undo attempt. The button is disabled, so use the global shortcut
    // with focus outside any input. The handler ignores input/textarea targets.
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    expect(screen.getAllByText('Introduction', exact).length).toBeGreaterThan(0);
    expect(screen.queryByText('Introduction TEST', exact)).toBeNull();
    expect(historyButton('Undo').getAttribute('aria-label')).toBe('Undo — Nothing to undo yet');
    expect(historyButton('Redo').disabled).toBe(false);
  });

  it('Escape cancels the draft and the window listener closes the sheet', () => {
    seed();
    openSheet(0);
    const input = titleInput();

    focusInput(input);
    typeKeys(input, ' DRAFT');
    expect(input.value).toBe('Introduction DRAFT');

    fireEvent.keyDown(input, { key: 'Escape' });

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getAllByText('Introduction', exact).length).toBeGreaterThan(0);
    expect(screen.queryByText('Introduction DRAFT', exact)).toBeNull();

    openSheet(0);
    expect(titleInput().value).toBe('Introduction');
    expect(sheetHeading()).toBe('Chapter 1 — Introduction');
  });

  it('empty or whitespace-only title resets the draft on blur and leaves the title unchanged', () => {
    seed();
    openSheet(0);
    const input = titleInput();

    focusInput(input);
    clearInput(input);
    expect(input.value).toBe('');
    fireEvent.blur(input);
    expect(sheetHeading()).toBe('Chapter 1 — Introduction');
    expect(titleInput().value).toBe('Introduction');

    focusInput(input);
    clearInput(input);
    typeKeys(input, '   ');
    fireEvent.blur(input);
    expect(sheetHeading()).toBe('Chapter 1 — Introduction');
    expect(titleInput().value).toBe('Introduction');
  });

  it('inline row rename to a multi-word title keeps spaces (regression guard)', () => {
    seed();

    fireEvent.click(screen.getByText('Introduction', exact));
    const rowInput = screen.getByDisplayValue('Introduction') as HTMLInputElement;

    focusInput(rowInput);
    typeKeys(rowInput, ' Part Two');
    expect(rowInput.value).toBe('Introduction Part Two');

    fireEvent.keyDown(rowInput, { key: 'Enter' });
    // If Enter already swapped the input out, this blur hits a detached node
    // and React ignores it.
    fireEvent.blur(rowInput);

    expect(screen.getAllByText('Introduction Part Two', exact).length).toBeGreaterThan(0);
    expect(screen.queryByText('IntroductionPart Two', exact)).toBeNull();
    expect(screen.queryByText('IntroductionPartTwo', exact)).toBeNull();

    openSheet(0);
    expect(sheetHeading()).toBe('Chapter 1 — Introduction Part Two');
  });

  it('trims the ends only and keeps internal double spaces', () => {
    seed();
    const dialog = openSheet(0);
    const input = titleInput();

    focusInput(input);
    clearInput(input);
    typeKeys(input, '  Spaced  Title  ');
    expect(input.value).toBe('  Spaced  Title  ');

    fireEvent.blur(input);
    expect(sheetHeading()).toBe('Chapter 1 — Spaced  Title');
    expect(titleInput().value).toBe('Spaced  Title');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(screen.getAllByText('Spaced  Title', exact).length).toBeGreaterThan(0);
  });
});

describe('rename commit integrity + row/part/epigraph typing (Fix 3 follow-ups)', () => {
  function seedCustom(overrides: Record<string, unknown>) {
    localStorage.setItem(
      'dovepress-state',
      JSON.stringify({
        frontMatter: { title: 'Test Book', author: 'A. Writer' },
        chapters: [
          { id: 'c1', title: 'Introduction', content: 'First chapter text.', order: 0 },
          { id: 'c2', title: 'Chapter Two', content: 'Second chapter text.', order: 1 },
        ],
        cover: null,
        series: [],
        themes: DEFAULT_THEMES,
        activeThemeId: 'modern-minimal',
        books: [{ id: 'b1', title: 'Test Book' }],
        activeBookId: 'b1',
        viewMode: 'scroll',
        deviceMode: 'print',
        activePanel: 'chapters',
        rawText: '',
        isSaving: false,
        lastSaved: 0,
        setupDone: true,
        ...overrides,
      }),
    );
    render(
      <AppProvider>
        <ChaptersPanel />
      </AppProvider>,
    );
  }

  it('dialog rename + Done + blur-on-removal records exactly one "Renamed chapter" entry', async () => {
    seed('workspace');
    fireEvent.click(screen.getByRole('button', { name: 'Chapters' }));
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Edit chapter…' }).length).toBeGreaterThan(0);
    });
    const dialog = openSheet(0);
    const input = titleInput();
    focusInput(input);
    typeKeys(input, ' TEST');
    expect(input.value).toBe('Introduction TEST');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    // Blur fired as the sheet unmounts (Chromium/Android WebView dispatch it
    // to the old fiber): must not commit a second time.
    fireEvent.blur(input);
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(historyButton('Undo'));
    const rows = historyRows('Undo history');
    const renameRows = rows.filter((r) => (r.textContent ?? '').includes('Renamed chapter'));
    expect(renameRows).toHaveLength(1);
  });

  it('renaming to the unchanged title records nothing', async () => {
    seed('workspace');
    expect(historyButton('Undo').getAttribute('aria-label')).toBe('Undo — Nothing to undo yet');
    fireEvent.click(screen.getByRole('button', { name: 'Chapters' }));
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Edit chapter…' }).length).toBeGreaterThan(0);
    });
    openSheet(0);
    const input = titleInput();
    focusInput(input);
    fireEvent.change(input, { target: { value: 'Introduction' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(historyButton('Undo').getAttribute('aria-label')).toBe('Undo — Nothing to undo yet');
  });

  it('row rename keeps a space typed char-by-char', () => {
    seed();
    fireEvent.click(screen.getByRole('button', { name: 'Introduction' }));
    const input = screen.getByDisplayValue('Introduction') as HTMLInputElement;
    clearInput(input);
    for (const ch of 'Two Words') {
      fireEvent.change(input, { target: { value: input.value + ch } });
      if (input.value.length === 4) expect(input.value).toBe('Two ');
    }
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByRole('button', { name: 'Two Words' })).toBeTruthy();
  });

  it('part rename keeps a space typed char-by-char', () => {
    seedCustom({
      parts: [{ id: 'p1', title: 'Part A', number: 1, order: 0 }],
      chapters: [
        { id: 'c1', title: 'Introduction', content: 'First chapter text.', order: 0, partId: 'p1' },
        { id: 'c2', title: 'Chapter Two', content: 'Second chapter text.', order: 1, partId: 'p1' },
      ],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Part A' }));
    const input = screen.getByLabelText('Part 1 title') as HTMLInputElement;
    clearInput(input);
    for (const ch of 'Two Words') {
      fireEvent.change(input, { target: { value: input.value + ch } });
      if (input.value.length === 4) expect(input.value).toBe('Two ');
    }
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByRole('button', { name: 'Two Words' })).toBeTruthy();
  });

  describe('epigraph attribution typing', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    function seedEpigraph() {
      seedCustom({
        chapters: [
          {
            id: 'c1',
            title: 'Introduction',
            content: 'First chapter text.',
            order: 0,
            epigraph: '"A quote."',
          },
          { id: 'c2', title: 'Chapter Two', content: 'Second chapter text.', order: 1 },
        ],
      });
      openSheet(0);
    }

    const author = () => screen.getByPlaceholderText('e.g. Hemingway') as HTMLInputElement;
    const source = () => screen.getByPlaceholderText('e.g. A Moveable Feast') as HTMLInputElement;
    // Advance past the 300ms debounce after every key: the epigraph prop then
    // round-trips between keystrokes, the worst case for reseeding.
    const tick = () =>
      act(() => {
        vi.advanceTimersByTime(350);
      });

    function typeWithTicks(get: () => HTMLInputElement, text: string) {
      for (const ch of text) {
        const input = get();
        fireEvent.change(input, { target: { value: input.value + ch } });
        tick();
      }
    }

    it('author "Jane " → "Doe" keeps the space', () => {
      seedEpigraph();
      for (const ch of 'Jane Doe') {
        const input = author();
        fireEvent.change(input, { target: { value: input.value + ch } });
        tick();
        if (author().value.length === 5) expect(author().value).toBe('Jane ');
      }
      expect(author().value).toBe('Jane Doe');
      const saved = JSON.parse(localStorage.getItem('dovepress-state') ?? '{}');
      expect(saved.chapters[0].epigraph).toBe('"A quote." — Jane Doe');
    });

    it('source-only typing stays in the source field', () => {
      seedEpigraph();
      typeWithTicks(source, 'Penguin Books');
      expect(source().value).toBe('Penguin Books');
      expect(author().value).toBe('');
    });

    it('author containing ", " stays in the author field while typing', () => {
      seedEpigraph();
      typeWithTicks(author, 'Smith, Jane');
      expect(author().value).toBe('Smith, Jane');
      expect(source().value).toBe('');
    });
  });
});
