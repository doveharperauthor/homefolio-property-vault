/**
 * Phase 4 — universal history engine & global undo / redo.
 *
 * The REAL AppProvider + appReducer + real AppContent (header buttons, keyboard
 * shortcuts) + real panels are rendered. Nothing internal is mocked: the only
 * external boundary stubbed is IndexedDB (`fake-indexeddb/auto`), and fake
 * timers are used for the typing-pause test only.
 *
 * `Harness` is a test-only setup surface: it dispatches REAL AppActions through
 * the REAL useAppDispatch and reads the REAL useHistory()/useAppState(). It
 * never replaces, wraps or spies on application logic.
 *
 * ---------------------------------------------------------------------------
 * RULE-5 SELF-AUDIT (task 4.10) — what breaks if the feature logic is removed:
 *
 * 1. Discrete entry + undo/redo: without the wrapped dispatch nothing is
 *    recorded, so the Undo button stays disabled and the aria-label assertion
 *    fails; without HISTORY_RESTORE the click cannot restore 1.5; without the
 *    future stack Redo stays disabled and 1.8 never comes back.
 * 2. Typing-pause grouping: delete the 1000ms debounce and each keystroke pushes
 *    its own entry (5 entries, and SET_CHAPTERS would add 5 more) — the
 *    "still disabled before 1000ms" and "exactly ONE entry" assertions fail.
 *    Drop the pre-burst baseState capture and Undo restores the wrong text.
 * 3. Coalescing: remove the <2000ms same-family merge and the burst yields 3
 *    entries — pastLength() === 1 fails; keep the newest snapshot instead of the
 *    original and Undo lands on 1.8 instead of 1.5.
 * 4. View actions: make labelForAction return a label for SET_DEVICE_MODE /
 *    SET_ACTIVE_PANEL and the Undo button enables — the disabled assertion fails.
 * 5. Cap 50: remove pushEntry's oldest-dropping slice and the stack reads 55.
 *    (Also fails if history state is not composed synchronously across the 55
 *    dispatches of one tick.)
 * 6. Keyboard: remove the window listener and no shortcut changes anything;
 *    remove the input/textarea guard and Ctrl+Z inside the manuscript textarea
 *    fires global undo, changing the Undo caption — the assertion fails.
 * 7. formatRelativeTime: pure unit checks of every threshold; wrong buckets or
 *    wording fail immediately.
 * 8. Backup round-trip: without the history parameter the envelope has no
 *    history; without isValidHistory a non-array / malformed history parses
 *    instead of throwing /Invalid or corrupt/.
 * 9. restoreHistory: without it the stack stays empty (pastLength 0) and Undo
 *    cannot walk back through the two restored snapshots.
 * ---------------------------------------------------------------------------
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent, waitFor, screen, within, act } from '@testing-library/react';
import { AppContent } from '../dovepress/App';
import { AppProvider, useAppDispatch, useAppState } from '../dovepress/store';
import { createHistoryEntry, formatRelativeTime, useHistory } from '../dovepress/historyStore';
import { parseProjectBackupFile, serializeProjectBackupWithFonts } from '../dovepress/backup';
import { DEFAULT_THEMES } from '../dovepress/themes';
import type { AppState } from '../dovepress/types';

const STORAGE_KEY = 'dovepress-state';
const ORIGINAL_SPACING = '1.5';

function makeState(): AppState {
  return {
    frontMatter: {
      title: 'The Harbor Bells',
      author: 'Mira Vale',
      penName: '',
      dedication: '',
      copyrightText: '',
      aboutAuthor: '',
    },
    chapters: [
      { id: 'chapter-one', title: 'Chapter One', content: 'The harbor bells rang at dawn.', order: 0 },
    ],
    cover: null,
    // Pin the active theme's line spacing so the assertions are deterministic.
    themes: DEFAULT_THEMES.map((t) =>
      t.id === 'modern-minimal' ? { ...t, lineSpacing: 1.5 } : t,
    ),
    activeThemeId: 'modern-minimal',
    series: [],
    books: [
      {
        id: 'book-one',
        title: 'The Harbor Bells',
        seriesId: null,
        seriesPosition: null,
        themeOverride: null,
        dropCapsOverride: null,
        bodyFontOverride: null,
        headingFontOverride: null,
        sceneBreakOrnamentOverride: null,
      },
    ],
    activeBookId: 'book-one',
    viewMode: 'scroll',
    deviceMode: 'print',
    activePanel: 'manuscript',
    rawText: 'The harbor bells rang at dawn.',
    isSaving: false,
    lastSaved: 0,
    storageError: null,
    setupDone: true,
    darkMode: false,
  } as AppState;
}

/* ------------------------------------------------------------------ harness */

function Harness() {
  const state = useAppState();
  const dispatch = useAppDispatch();
  const { past, future, restoreHistory } = useHistory();

  const active = state.themes.find((t) => t.id === state.activeThemeId) ?? state.themes[0];
  if (!active) return null;
  const otherId = (state.themes.find((t) => t.id !== active.id) ?? active).id;

  const withSpacing = (value: number): AppState => ({
    ...state,
    themes: state.themes.map((t) => (t.id === active.id ? { ...t, lineSpacing: value } : t)),
  });

  return (
    <div>
      <span data-testid="past-length">{past.length}</span>
      <span data-testid="future-length">{future.length}</span>
      <span data-testid="line-spacing">{active.lineSpacing}</span>
      <span data-testid="device-mode">{state.deviceMode}</span>
      <button
        type="button"
        onClick={() => dispatch({ type: 'UPDATE_THEME', payload: { ...active, lineSpacing: 1.7 } })}
      >
        harness-spacing-17
      </button>
      <button
        type="button"
        onClick={() => dispatch({ type: 'UPDATE_THEME', payload: { ...active, lineSpacing: 1.8 } })}
      >
        harness-spacing-18
      </button>
      <button
        type="button"
        onClick={() => dispatch({ type: 'UPDATE_THEME', payload: { ...active, lineSpacing: 1.9 } })}
      >
        harness-spacing-19
      </button>
      <button
        type="button"
        onClick={() => {
          dispatch({ type: 'SET_DEVICE_MODE', payload: { mode: 'phone' } });
          dispatch({ type: 'SET_ACTIVE_PANEL', payload: { panel: 'manuscript' } });
        }}
      >
        harness-view
      </button>
      <button
        type="button"
        onClick={() => {
          // 55 discrete actions with alternating labels (so the 2s burst merge
          // does not apply) — the stack must still cap at 50.
          for (let i = 0; i < 55; i += 1) {
            if (i % 2 === 0) {
              dispatch({ type: 'SET_DARK_MODE', payload: i % 4 === 0 });
            } else {
              dispatch({ type: 'SET_ACTIVE_THEME', payload: { id: otherId } });
            }
          }
        }}
      >
        harness-55
      </button>
      <button
        type="button"
        onClick={() =>
          restoreHistory([
            createHistoryEntry('Changed line spacing to 1.1', withSpacing(1.1)),
            createHistoryEntry('Changed line spacing to 1.2', withSpacing(1.2)),
          ])
        }
      >
        harness-restore
      </button>
    </div>
  );
}

function renderWorkspace() {
  return render(
    <AppProvider>
      <AppContent />
      <Harness />
    </AppProvider>,
  );
}

/* ------------------------------------------------------------------ helpers */

function headerButton(label: RegExp): HTMLButtonElement {
  const header = document.querySelector('header');
  if (!header) throw new Error('workspace <header> was not rendered');
  return within(header as HTMLElement).getByRole('button', { name: label }) as HTMLButtonElement;
}

function undoButton(): HTMLButtonElement {
  return headerButton(/^Undo/);
}

function redoButton(): HTMLButtonElement {
  return headerButton(/^Redo/);
}

function pastLength(): number {
  return Number(screen.getByTestId('past-length').textContent);
}

function spacing(): string {
  return screen.getByTestId('line-spacing').textContent ?? '';
}

function popoverCard() {
  const footer = screen.getByText('Only the last 50 changes are kept. History clears when the app reloads.');
  return footer.closest('div')!.parentElement as HTMLElement;
}

async function workspaceReady(): Promise<void> {
  await waitFor(() => {
    const main = document.querySelector('main');
    if (!main || (main.textContent ?? '').includes('Loading...')) {
      throw new Error('panel still loading');
    }
  });
}

async function findTextarea(): Promise<HTMLTextAreaElement> {
  return waitFor(() => {
    const el = document.querySelector('main textarea');
    if (!el) throw new Error('manuscript textarea not ready');
    return el as HTMLTextAreaElement;
  });
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(makeState()));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
});

/* -------------------------------------------------------------------- tests */

describe('Phase 4 — global history engine', () => {
  it('1. records one discrete action and undoes / redoes it', async () => {
    renderWorkspace();
    await workspaceReady();

    expect(spacing()).toBe(ORIGINAL_SPACING);
    expect(undoButton().disabled).toBe(true);

    fireEvent.click(screen.getByText('harness-spacing-18'));

    expect(spacing()).toBe('1.8');
    expect(pastLength()).toBe(1);
    expect(undoButton().disabled).toBe(false);
    expect(undoButton().getAttribute('aria-label')).toMatch(/Undo: Changed line spacing to 1\.8/);

    fireEvent.click(undoButton());
    expect(screen.getByText('Only the last 50 changes are kept. History clears when the app reloads.')).toBeTruthy();
    expect(spacing()).toBe('1.8');

    const undoRow = within(popoverCard()).getByRole('button', { name: /Changed line spacing to 1\.8/i });
    fireEvent.click(undoRow);
    expect(spacing()).toBe(ORIGINAL_SPACING);
    expect(redoButton().disabled).toBe(false);

    fireEvent.click(redoButton());
    expect(screen.getByText('Only the last 50 changes are kept. History clears when the app reloads.')).toBeTruthy();
    expect(spacing()).toBe(ORIGINAL_SPACING);

    const redoRow = within(popoverCard()).getByRole('button', { name: /Changed line spacing to 1\.8/i });
    fireEvent.click(redoRow);
    expect(spacing()).toBe('1.8');
  });

  it('2. folds a typing burst into ONE entry after a 1000ms pause', async () => {
    renderWorkspace();
    const textarea = await findTextarea();
    const original = textarea.value;
    expect(original.length).toBeGreaterThan(0);

    vi.useFakeTimers();
    try {
      for (let i = 1; i <= 5; i += 1) {
        fireEvent.change(textarea, { target: { value: `${original} word${i}` } });
      }

      // Nothing recorded while the author is still typing.
      expect(pastLength()).toBe(0);
      expect(undoButton().disabled).toBe(true);

      act(() => {
        vi.advanceTimersByTime(1000);
      });

      expect(pastLength()).toBe(1);
      expect(undoButton().getAttribute('aria-label')).toMatch(/Undo: Edited manuscript/);

      fireEvent.click(undoButton());
      expect(screen.getByText('Only the last 50 changes are kept. History clears when the app reloads.')).toBeTruthy();
      const unchanged = document.querySelector('main textarea') as HTMLTextAreaElement;
      expect(unchanged.value).toBe(`${original} word5`);

      const undoRow = within(popoverCard()).getByRole('button', { name: /Edited manuscript/i });
      fireEvent.click(undoRow);
      const restored = document.querySelector('main textarea') as HTMLTextAreaElement;
      expect(restored.value).toBe(original);
      expect(pastLength()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('3. coalesces a stepper burst into a single entry', async () => {
    renderWorkspace();
    await workspaceReady();

    fireEvent.click(screen.getByText('harness-spacing-17'));
    fireEvent.click(screen.getByText('harness-spacing-18'));
    fireEvent.click(screen.getByText('harness-spacing-19'));

    expect(pastLength()).toBe(1);
    expect(undoButton().getAttribute('aria-label')).toMatch(/Undo: Changed line spacing to 1\.9/);

    fireEvent.click(undoButton());
    expect(screen.getByText('Only the last 50 changes are kept. History clears when the app reloads.')).toBeTruthy();
    expect(spacing()).toBe('1.9');

    const undoRow = within(popoverCard()).getByRole('button', { name: /Changed line spacing to 1\.9/i });
    fireEvent.click(undoRow);
    expect(spacing()).toBe(ORIGINAL_SPACING);
    expect(pastLength()).toBe(0);
  });

  it('4. never records view-only actions', async () => {
    renderWorkspace();
    await workspaceReady();

    fireEvent.click(screen.getByText('harness-view'));

    expect(screen.getByTestId('device-mode').textContent).toBe('phone');
    expect(pastLength()).toBe(0);
    expect(undoButton().disabled).toBe(true);
  });

  it('5. caps the undo stack at 50 entries', async () => {
    renderWorkspace();
    await workspaceReady();

    fireEvent.click(screen.getByText('harness-55'));

    expect(pastLength()).toBe(50);
  });

  it('6. supports Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y and skips text fields', async () => {
    renderWorkspace();
    const textarea = await findTextarea();

    fireEvent.click(screen.getByText('harness-spacing-18'));
    expect(spacing()).toBe('1.8');

    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    expect(spacing()).toBe(ORIGINAL_SPACING);
    expect(undoButton().disabled).toBe(true);

    fireEvent.keyDown(window, { key: 'z', ctrlKey: true, shiftKey: true });
    expect(spacing()).toBe('1.8');

    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    expect(spacing()).toBe(ORIGINAL_SPACING);

    fireEvent.keyDown(window, { key: 'y', ctrlKey: true });
    expect(spacing()).toBe('1.8');

    // Native text undo owns keystrokes inside the manuscript textarea.
    const labelBefore = undoButton().getAttribute('aria-label');
    textarea.focus();
    fireEvent.keyDown(textarea, { key: 'z', ctrlKey: true });
    expect(undoButton().getAttribute('aria-label')).toBe(labelBefore);
    expect(spacing()).toBe('1.8');
  });

  it('7. formats relative times', () => {
    const now = Date.now();
    expect(formatRelativeTime(now, now)).toBe('just now');
    expect(formatRelativeTime(now - 2 * 60 * 1000, now)).toBe('2 min ago');
    expect(formatRelativeTime(now - 3 * 60 * 60 * 1000, now)).toBe('3 h ago');
    expect(formatRelativeTime(now - 2 * 24 * 60 * 60 * 1000, now)).toBe('2 d ago');
  });

  it('8. round-trips history through a .dovepress envelope and validates it', async () => {
    const state = makeState();
    const history = [
      createHistoryEntry('Edited manuscript', state),
      createHistoryEntry('Changed line spacing to 1.8', state),
    ];

    const json = await serializeProjectBackupWithFonts(state, history);
    const envelope = parseProjectBackupFile(json);

    expect(envelope.history).toHaveLength(2);
    expect(envelope.history?.map((entry) => entry.label)).toEqual([
      'Edited manuscript',
      'Changed line spacing to 1.8',
    ]);

    const notAnArray = JSON.parse(json) as { history?: unknown };
    notAnArray.history = 'nope';
    expect(() => parseProjectBackupFile(JSON.stringify(notAnArray))).toThrow(/Invalid or corrupt/);

    const malformedEntry = JSON.parse(json) as { history?: unknown };
    malformedEntry.history = [{ id: 7, timestamp: 'yesterday', label: null, state: null }];
    expect(() => parseProjectBackupFile(JSON.stringify(malformedEntry))).toThrow(/Invalid or corrupt/);

    // Old backups without history stay valid.
    const legacy = JSON.parse(json) as { history?: unknown };
    delete legacy.history;
    expect(parseProjectBackupFile(JSON.stringify(legacy)).history).toBeUndefined();
  });

  it('9. repopulates the stack from a restored history', async () => {
    renderWorkspace();
    await workspaceReady();

    fireEvent.click(screen.getByText('harness-restore'));
    expect(pastLength()).toBe(2);
    expect(undoButton().disabled).toBe(false);

    const beforeFirstUndo = spacing();
    fireEvent.click(undoButton());
    expect(spacing()).toBe(beforeFirstUndo);
    const rows = within(popoverCard())
      .getAllByRole('button')
      .filter((b) => b.textContent !== 'Close');
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringMatching(/1\.2/),
      expect.stringMatching(/1\.1/),
    ]);
    const firstRow = within(popoverCard()).getByRole('button', { name: /Changed line spacing to 1\.2/i });
    fireEvent.click(firstRow);
    expect(screen.queryByText('Only the last 50 changes are kept. History clears when the app reloads.')).toBeNull();
    expect(spacing()).toBe('1.2');
    expect(pastLength()).toBe(1);

    fireEvent.click(undoButton());
    expect(spacing()).toBe('1.2');
    const secondRow = within(popoverCard()).getByRole('button', { name: /Changed line spacing to 1\.1/i });
    fireEvent.click(secondRow);
    expect(spacing()).toBe('1.1');
    expect(pastLength()).toBe(0);
    expect(undoButton().disabled).toBe(true);
  });
});
