import React from 'react';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, within, fireEvent, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppProvider, useAppDispatch } from '../dovepress/store';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { AppContent } from '../dovepress/App';

function seedState(overrides: Record<string, unknown> = {}) {
  const chapters = [
    { id: 'ch1', title: 'Chapter One', content: 'Some text here.' },
    { id: 'ch2', title: 'Chapter Two', content: 'More text here.' },
  ];
  const state = {
    frontMatter: { title: 'My Book', author: 'Author' },
    chapters,
    cover: null,
    series: [],
    themes: DEFAULT_THEMES,
    activeThemeId: DEFAULT_THEMES[0]!.id,
    books: [],
    activeBookId: null,
    viewMode: 'scroll',
    deviceMode: 'print',
    activePanel: 'manuscript',
    rawText: '',
    isSaving: false,
    lastSaved: 0,
    setupDone: true,
    ...overrides,
  };
  localStorage.setItem('dovepress-state', JSON.stringify(state));
}

// Probe component to dispatch actions directly without going through the UI,
// for building up history quickly and deterministically.
function DispatchProbe({ onReady }: { onReady: (dispatch: ReturnType<typeof useAppDispatch>) => void }) {
  const dispatch = useAppDispatch();
  React.useEffect(() => {
    onReady(dispatch);
  }, [dispatch, onReady]);
  return null;
}

function renderApp() {
  let dispatch: ReturnType<typeof useAppDispatch> | null = null;
  const utils = render(
    <AppProvider>
      <DispatchProbe onReady={(d) => { dispatch = d; }} />
      <AppContent />
    </AppProvider>,
  );
  return { ...utils, getDispatch: () => dispatch! };
}

// Discrete actions record immediately. Three DIFFERENT action types have
// different label families, so they never coalesce — no fake timers needed.
function renameChapter(dispatch: (a: any) => void, id: string, title: string) {
  act(() => {
    dispatch({ type: 'UPDATE_CHAPTER', payload: { id, title } });
  });
}

function tab(name: string) {
  return screen.getByRole('button', { name });
}

function popoverCard() {
  const footer = screen.getByText('Only the last 50 changes are kept. History clears when the app reloads.');
  return footer.closest('div')!.parentElement as HTMLElement;
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
});

describe('History popover UI', () => {
  it('9. Undo/Redo buttons present on every tab', async () => {
    seedState();
    const { getDispatch } = renderApp();
    const dispatch = getDispatch();

    renameChapter(dispatch, 'ch1', 'Chapter One Renamed');

    // The header (with the Undo/Redo buttons) renders on every tab; the
    // panels themselves are lazy, so only the header is asserted here.
    for (const tabName of ['Write', 'Chapters', 'Design', 'Read', 'Export']) {
      fireEvent.click(tab(tabName));
      expect(screen.getByText('▾', { exact: false })).toBeInTheDocument();
    }
  });

  it('10. Popover lists newest first with correct footer', async () => {
    seedState();
    const { getDispatch } = renderApp();
    const dispatch = getDispatch();

    // Three distinct discrete actions → three entries, newest last recorded.
    renameChapter(dispatch, 'ch1', 'First Rename');
    act(() => {
      dispatch({
        type: 'ADD_CHAPTER',
        payload: { id: 'ch3', title: 'Chapter Three', content: 'Third text.', order: 2 },
      });
    });
    act(() => {
      dispatch({ type: 'SET_ACTIVE_THEME', payload: { id: DEFAULT_THEMES[1]!.id } });
    });

    fireEvent.click(screen.getByRole('button', { name: /^Undo:/ }));

    const card = popoverCard();
    const rows = within(card)
      .getAllByRole('button')
      .filter((b) => b.textContent !== 'Close');
    expect(rows.length).toBe(3);
    // Newest first: theme switch, then chapter add, then rename.
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringMatching(/Switched theme/),
      expect.stringMatching(/Added chapter/),
      expect.stringMatching(/Renamed chapter/),
    ]);

    expect(
      screen.getByText('Only the last 50 changes are kept. History clears when the app reloads.'),
    ).toBeInTheDocument();
  });

  it('11. Empty states disabled and no popover opens', async () => {
    const user = userEvent.setup();
    seedState();
    renderApp();

    const undoButton = screen.getByRole('button', { name: /nothing to undo yet/i });
    const redoButton = screen.getByRole('button', { name: /nothing to redo yet/i });

    expect(undoButton).toBeDisabled();
    expect(redoButton).toBeDisabled();

    // userEvent respects disabled (fireEvent does not — it would open the popover).
    await user.click(undoButton);
    await user.click(redoButton);

    expect(screen.queryByText(/Only the last 50 changes are kept/i)).not.toBeInTheDocument();
  });

  it('12. Row tap jumps to snapshot, keeps tab, shows undo/redo note across tabs', async () => {
    seedState({ activePanel: 'manuscript' });
    const { getDispatch } = renderApp();
    const dispatch = getDispatch();

    // Rename on Write.
    renameChapter(dispatch, 'ch1', 'Renamed On Write');

    // Switch to Design.
    fireEvent.click(tab('Design'));
    expect(tab('Design').getAttribute('aria-current')).toBe('page');

    // Open Undo popover and tap the rename row (scoped to the popover card —
    // the header Undo button matches the same name pattern).
    fireEvent.click(screen.getByRole('button', { name: /^Undo:/ }));
    const undoRow = within(popoverCard()).getByRole('button', { name: /Renamed chapter/i });
    fireEvent.click(undoRow);

    expect(screen.getByText(/Undid: Renamed chapter/i)).toBeInTheDocument();
    expect(tab('Design').getAttribute('aria-current')).toBe('page');

    // Live state reverted: chapter title back to pre-rename value.
    fireEvent.click(tab('Chapters'));
    expect(await screen.findByText('Chapter One')).toBeInTheDocument();
    expect(screen.queryByText('Renamed On Write')).not.toBeInTheDocument();

    // Go back to Design to continue the redo flow from there.
    fireEvent.click(tab('Design'));
    expect(tab('Design').getAttribute('aria-current')).toBe('page');

    fireEvent.click(screen.getByRole('button', { name: /^Redo:/ }));
    const redoRow = within(popoverCard()).getByRole('button', { name: /Renamed chapter/i });
    fireEvent.click(redoRow);

    expect(screen.getByText(/Redid: Renamed chapter/i)).toBeInTheDocument();
    expect(tab('Design').getAttribute('aria-current')).toBe('page');

    fireEvent.click(tab('Chapters'));
    expect(await screen.findByText('Renamed On Write')).toBeInTheDocument();
  });
});
