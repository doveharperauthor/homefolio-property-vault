import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import { AppProvider, useAppState, useAppDispatch, appReducer } from '../dovepress/store';
import { useHistory } from '../dovepress/historyStore';
import { DEFAULT_THEMES } from '../dovepress/themes';

const RAW = '# Chapter One\n\nFirst para.\n';

function seed(setupDone: boolean) {
  localStorage.setItem(
    'dovepress-state',
    JSON.stringify({
      frontMatter: { title: 'Test Book', author: 'A. Writer' },
      chapters: [{ id: 'c1', title: 'Chapter One', content: 'First para.', order: 0 }],
      cover: null,
      series: [],
      themes: DEFAULT_THEMES,
      activeThemeId: 'modern-minimal',
      books: [{ id: 'book-1', title: 'Test Book', rawText: RAW }],
      activeBookId: 'book-1',
      viewMode: 'scroll',
      deviceMode: 'print',
      activePanel: 'manuscript',
      rawText: RAW,
      isSaving: false,
      lastSaved: 0,
      setupDone,
    }),
  );
}

function Probe() {
  const state = useAppState();
  const dispatch = useAppDispatch();
  const { canUndo, undo } = useHistory();
  return (
    <div>
      <div data-testid="setupDone">{String(state.setupDone)}</div>
      <div data-testid="canUndo">{String(canUndo)}</div>
      <button onClick={() => dispatch({ type: 'SET_SETUP_DONE', payload: true })}>
        enter-workspace
      </button>
      <button onClick={() => dispatch({ type: 'SET_SETUP_DONE', payload: false })}>
        leave-workspace
      </button>
      <button onClick={() => dispatch({ type: 'SET_DARK_MODE', payload: true })}>
        toggle-dark
      </button>
      <button onClick={undo}>undo</button>
    </div>
  );
}

function renderProbe() {
  return render(
    <AppProvider>
      <Probe />
    </AppProvider>,
  );
}

describe('undo boundary at setup/workspace edge', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('entering the workspace resets the undo stack (canUndo === false)', () => {
    seed(true);
    renderProbe();

    act(() => {
      fireEvent.click(screen.getByText('toggle-dark'));
    });
    expect(screen.getByTestId('canUndo').textContent).toBe('true');

    act(() => {
      fireEvent.click(screen.getByText('leave-workspace'));
    });
    act(() => {
      fireEvent.click(screen.getByText('enter-workspace'));
    });

    expect(screen.getByTestId('setupDone').textContent).toBe('true');
    expect(screen.getByTestId('canUndo').textContent).toBe('false');
  });

  it('setup-screen edits never record into the in-book undo stack', () => {
    seed(false);
    renderProbe();

    expect(screen.getByTestId('setupDone').textContent).toBe('false');

    act(() => {
      fireEvent.click(screen.getByText('toggle-dark'));
    });
    expect(screen.getByTestId('canUndo').textContent).toBe('false');

    act(() => {
      fireEvent.click(screen.getByText('enter-workspace'));
    });
    expect(screen.getByTestId('canUndo').textContent).toBe('false');

    act(() => {
      fireEvent.click(screen.getByText('toggle-dark'));
    });
    expect(screen.getByTestId('canUndo').textContent).toBe('true');
  });

  it('HISTORY_RESTORE preserves setupDone === true (undo cannot eject from workspace)', () => {
    seed(true);
    renderProbe();

    act(() => {
      fireEvent.click(screen.getByText('toggle-dark'));
    });
    expect(screen.getByTestId('canUndo').textContent).toBe('true');

    act(() => {
      fireEvent.click(screen.getByText('undo'));
    });

    expect(screen.getByTestId('setupDone').textContent).toBe('true');
    expect(screen.getByTestId('canUndo').textContent).toBe('false');
  });
});

type ReducerState = Parameters<typeof appReducer>[0];

describe('HISTORY_RESTORE reducer guard', () => {
  it('forces setupDone true when restoring a setup-era snapshot inside the workspace', () => {
    const current = { setupDone: true, rawText: 'now' } as unknown as ReducerState;
    const snapshot = { setupDone: false, rawText: 'before' } as unknown as ReducerState;
    const next = appReducer(current, { type: 'HISTORY_RESTORE', payload: snapshot });
    expect(next.setupDone).toBe(true);
    expect(next.rawText).toBe('before');
  });

  it('restores setupDone as-is while still in setup', () => {
    const current = { setupDone: false, rawText: 'now' } as unknown as ReducerState;
    const snapshot = { setupDone: false, rawText: 'before' } as unknown as ReducerState;
    const next = appReducer(current, { type: 'HISTORY_RESTORE', payload: snapshot });
    expect(next.setupDone).toBe(false);
  });
});
