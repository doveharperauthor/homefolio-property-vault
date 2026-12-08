import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React from 'react';
import { render, act } from '@testing-library/react';
import { AppProvider, useAppState, useAppDispatch } from '../dovepress/store';
import { useHistory } from '../dovepress/historyStore';
import { DEFAULT_THEMES } from '../dovepress/themes';

function baseState() {
  return {
    frontMatter: { title: '', author: '', dedication: '' },
    chapters: [
      { id: 'c1', title: 'Chapter One', content: 'Once upon a time there was a dove.' },
    ],
    cover: null,
    series: [],
    themes: DEFAULT_THEMES,
    activeThemeId: DEFAULT_THEMES[0]!.id,
    books: [],
    activeBookId: null,
    viewMode: 'scroll',
    deviceMode: 'print',
    activePanel: 'manuscript',
    rawText: 'Once upon a time there was a dove.',
    isSaving: false,
    lastSaved: 0,
    setupDone: true,
  };
}

function seed(state: any) {
  localStorage.setItem('dovepress-state', JSON.stringify(state));
}

let probe: {
  state: any;
  dispatch: any;
  history: ReturnType<typeof useHistory>;
} | null = null;

function Probe() {
  const state = useAppState();
  const dispatch = useAppDispatch();
  const history = useHistory();
  probe = { state, dispatch, history };
  return null;
}

function mount() {
  render(
    <AppProvider>
      <Probe />
    </AppProvider>,
  );
}

// UPDATE_CHAPTER is a DISCRETE action (immediate history entry). SET_CHAPTERS
// is a text action: it folds into the 1000ms typing timer and creates no
// entry until the timer fires, so it must never be used to seed entries here.
// Discrete actions with the same label family coalesce within 2000ms, so
// successive renames advance fake timers past that window.
function renameChapter(title: string) {
  act(() => {
    probe!.dispatch({
      type: 'UPDATE_CHAPTER',
      payload: { id: 'c1', title },
    });
  });
}

beforeEach(() => {
  localStorage.clear();
  probe = null;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('history engine', () => {
  it('1. jumpToEntry moves target + newer to Redo in order', () => {
    vi.useFakeTimers();
    seed(baseState());
    mount();

    renameChapter('Rename A');
    act(() => vi.advanceTimersByTime(2100));
    renameChapter('Rename B');
    act(() => vi.advanceTimersByTime(2100));
    renameChapter('Rename C');

    const past = probe!.history.past;
    expect(past.length).toBe(3);
    const oldest = past[0];

    act(() => probe!.history.jumpToEntry(oldest!.id));
    expect(probe!.state.chapters[0].title).toBe('Chapter One');

    act(() => probe!.history.redo());
    expect(probe!.state.chapters[0].title).toBe('Rename A');

    act(() => probe!.history.redo());
    expect(probe!.state.chapters[0].title).toBe('Rename B');

    act(() => probe!.history.redo());
    expect(probe!.state.chapters[0].title).toBe('Rename C');
    vi.useRealTimers();
  });

  it('1b. jumpToFutureEntry redoes forward to a middle future entry', () => {
    vi.useFakeTimers();
    seed(baseState());
    mount();

    renameChapter('Rename A');
    act(() => vi.advanceTimersByTime(2100));
    renameChapter('Rename B');
    act(() => vi.advanceTimersByTime(2100));
    renameChapter('Rename C');

    const oldest = probe!.history.past[0];
    act(() => probe!.history.jumpToEntry(oldest!.id));
    expect(probe!.state.chapters[0].title).toBe('Chapter One');

    // Future is oldest-first: [C-label (newest state), B-label, A-label].
    // Jump forward to the middle entry (B-label): live becomes 'Rename B',
    // one redo remains (to 'Rename C').
    const future = probe!.history.future;
    expect(future.length).toBe(3);
    const middle = future[1];
    act(() => probe!.history.jumpToFutureEntry(middle!.id));
    expect(probe!.state.chapters[0].title).toBe('Rename B');
    expect(probe!.history.future.length).toBe(1);

    act(() => probe!.history.redo());
    expect(probe!.state.chapters[0].title).toBe('Rename C');
    vi.useRealTimers();
  });

  it('2. new action after jump keeps a "Before going back" row with the pre-jump state', () => {
    vi.useFakeTimers();
    seed(baseState());
    mount();

    renameChapter('Rename A');
    act(() => vi.advanceTimersByTime(2100));
    renameChapter('Rename B');

    // Capture the PRE-jump state before jumping: that is what the guard row must preserve.
    const preJumpRawText = probe!.state.rawText;
    const preJumpTitle = probe!.state.chapters[0].title;

    const past = probe!.history.past;
    const oldest = past[0];
    act(() => probe!.history.jumpToEntry(oldest!.id));
    expect(probe!.state.chapters[0].title).toBe('Chapter One');

    act(() => {
      probe!.dispatch({ type: 'SET_ACTIVE_THEME', payload: { id: DEFAULT_THEMES[1]!.id } });
    });

    const newPast = probe!.history.past;
    const beforeGoingBack = newPast.find((e) => e.label === 'Before going back');
    expect(beforeGoingBack).toBeTruthy();

    act(() => probe!.history.jumpToEntry(beforeGoingBack!.id));
    expect(probe!.state.rawText).toBe(preJumpRawText);
    expect(probe!.state.chapters[0].title).toBe(preJumpTitle);
    vi.useRealTimers();
  });

  it('3. undo/redo/jump never switch tabs', () => {
    const s = baseState();
    s.activePanel = 'manuscript';
    seed(s);
    mount();

    renameChapter('Tab Test Rename');

    act(() => {
      probe!.dispatch({ type: 'SET_ACTIVE_PANEL', payload: { panel: 'themes' } });
    });
    expect(probe!.state.activePanel).toBe('themes');

    act(() => probe!.history.undo());
    expect(probe!.state.activePanel).toBe('themes');
    expect(probe!.state.chapters[0].title).toBe('Chapter One');

    act(() => probe!.history.redo());
    expect(probe!.state.activePanel).toBe('themes');
    expect(probe!.state.chapters[0].title).toBe('Tab Test Rename');

    const past = probe!.history.past;
    const target = past[past.length - 1];
    act(() => probe!.history.jumpToEntry(target!.id));
    expect(probe!.state.activePanel).toBe('themes');
  });

  it('4. flush before fold timer: typed text is not lost on an immediate jump', () => {
    vi.useFakeTimers();
    seed(baseState());
    mount();

    renameChapter('Earlier Rename');
    const pastBefore = probe!.history.past;
    const earlierEntry = pastBefore[pastBefore.length - 1];

    act(() => {
      probe!.dispatch({ type: 'SET_RAW_TEXT', payload: 'Freshly typed content for the dove.' });
    });

    act(() => vi.advanceTimersByTime(0));

    act(() => probe!.history.jumpToEntry(earlierEntry!.id));
    expect(probe!.state.chapters[0].title).toBe('Chapter One');

    // Redo walks forward: first the rename, then the typed text.
    act(() => probe!.history.redo());
    expect(probe!.state.chapters[0].title).toBe('Earlier Rename');
    act(() => probe!.history.redo());
    expect(probe!.state.rawText).toBe('Freshly typed content for the dove.');

    vi.useRealTimers();
  });

  it('5. Replace All is one row and does not merge with subsequent typing', () => {
    vi.useFakeTimers();
    const s = baseState();
    s.rawText = 'Fico is here. Fico again. Fico Fico Fico Fico Fico Fico Fico Fico Fico Fico.';
    seed(s);
    mount();

    act(() => {
      probe!.dispatch({
        type: 'REPLACE_ALL',
        payload: {
          chapters: probe!.state.chapters,
          rawText: probe!.state.rawText.replace(/Fico/g, 'Rico'),
          from: 'Fico',
          to: 'Rico',
          count: 12,
        },
      });
    });

    const pastAfterReplace = probe!.history.past;
    const replaceRows = pastAfterReplace.filter((e) => e.label === "Replaced 'Fico' with 'Rico' (12)");
    expect(replaceRows.length).toBe(1);
    const countBefore = pastAfterReplace.length;

    act(() => {
      probe!.dispatch({ type: 'SET_RAW_TEXT', payload: probe!.state.rawText + ' more text' });
    });
    act(() => vi.advanceTimersByTime(1000));

    const pastAfterTyping = probe!.history.past;
    expect(pastAfterTyping.length).toBe(countBefore + 1);
    expect(pastAfterTyping[pastAfterTyping.length - 1]!.label).not.toBe("Replaced 'Fico' with 'Rico' (12)");

    vi.useRealTimers();
  });

  it('6. LOAD_SAMPLE/RESTORE_BACKUP collapse prior state into one Undo row', () => {
    seed(baseState());
    mount();

    renameChapter('Edit Before Swap');
    const preSwapRawText = probe!.state.rawText;
    const preSwapChapters = probe!.state.chapters;

    act(() => {
      probe!.dispatch({ type: 'LOAD_SAMPLE', payload: {} });
    });

    const past = probe!.history.past;
    expect(past.length).toBe(1);
    expect(past[0]!.label).toBe('Before loading sample book');

    act(() => probe!.history.undo());
    expect(probe!.state.rawText).toBe(preSwapRawText);
    expect(probe!.state.chapters[0].title).toBe(preSwapChapters[0].title);
  });

  it('6b. RESTORE_BACKUP collapses prior state into one Undo row', () => {
    seed(baseState());
    mount();

    renameChapter('Edit Before Restore');
    const preSwapRawText = probe!.state.rawText;

    const backupState = {
      ...baseState(),
      rawText: 'Backup manuscript text.',
      chapters: [{ id: 'bk1', title: 'Backup Chapter', content: 'Backup manuscript text.' }],
    };

    act(() => {
      probe!.dispatch({ type: 'RESTORE_BACKUP', payload: backupState });
    });

    const past = probe!.history.past;
    expect(past.length).toBe(1);
    expect(past[0]!.label).toBe('Before restoring backup');

    act(() => probe!.history.undo());
    expect(probe!.state.rawText).toBe(preSwapRawText);
  });

  it('7. Redo flushes pending typing instead of overwriting it', () => {
    vi.useFakeTimers();
    seed(baseState());
    mount();

    renameChapter('Rename Before Undo');
    act(() => vi.advanceTimersByTime(2100));

    act(() => probe!.history.undo());
    expect(probe!.state.chapters[0].title).toBe('Chapter One');

    act(() => {
      probe!.dispatch({ type: 'SET_RAW_TEXT', payload: 'Typed right after undo.' });
    });
    act(() => vi.advanceTimersByTime(0));

    act(() => probe!.history.redo());

    expect(probe!.state.rawText).toBe('Typed right after undo.');

    vi.useRealTimers();
  });

  it('8. IMPORT_MANUSCRIPT is one labelled entry and Undo restores text, chapters and parts', () => {
    const oldRaw = '# Chapter One\n\nOld body.';
    const newRaw = '# Imported\n\nNew body.';
    seed({
      ...baseState(),
      rawText: oldRaw,
      chapters: [{ id: 'c1', title: 'Chapter One', content: 'Old body.', order: 0, partId: 'p1' }],
      parts: [{ id: 'p1', title: 'Part One', number: 1, order: 0 }],
    });
    mount();

    act(() => {
      probe!.dispatch({
        type: 'IMPORT_MANUSCRIPT',
        payload: {
          rawText: newRaw,
          chapters: [{ id: 'n1', title: 'Imported', content: 'New body.', order: 0 }],
          parts: [],
          label: 'Imported Scrivener project',
        },
      });
    });

    expect(probe!.state.rawText).toBe(newRaw);
    expect(probe!.state.parts).toEqual([]);
    expect(probe!.history.past).toHaveLength(1);
    expect(probe!.history.past[0]!.label).toBe('Imported Scrivener project');

    act(() => {
      probe!.history.undo();
    });

    expect(probe!.state.rawText).toBe(oldRaw);
    expect(probe!.state.chapters[0]!.partId).toBe('p1');
    expect(probe!.state.parts[0]!.id).toBe('p1');

    act(() => {
      probe!.history.redo();
    });

    expect(probe!.state.rawText).toBe(newRaw);
    expect(probe!.state.chapters[0]!.id).toBe('n1');
    expect(probe!.state.parts).toEqual([]);
  });

  it('9. IMPORT_MANUSCRIPT does not coalesce with a typing burst', () => {
    vi.useFakeTimers();
    const original = baseState().rawText;
    seed(baseState());
    mount();

    act(() => {
      probe!.dispatch({ type: 'SET_RAW_TEXT', payload: 'Typed words.' });
    });
    act(() => {
      probe!.dispatch({
        type: 'IMPORT_MANUSCRIPT',
        payload: {
          rawText: '# Imported\n\nBody.',
          chapters: [{ id: 'n1', title: 'Imported', content: 'Body.', order: 0 }],
          parts: [],
          label: 'Imported DOCX file',
        },
      });
    });

    expect(probe!.history.past.map((entry: { label: string }) => entry.label)).toEqual([
      'Edited manuscript',
      'Imported DOCX file',
    ]);

    act(() => {
      probe!.history.undo();
    });
    expect(probe!.state.rawText).toBe('Typed words.');

    act(() => {
      probe!.history.undo();
    });
    expect(probe!.state.rawText).toBe(original);

    vi.useRealTimers();
  });

  it('10. two imports in a row are two entries', () => {
    seed(baseState());
    mount();

    const firstRaw = '# First\n\nFirst body.';
    const secondRaw = '# Second\n\nSecond body.';

    act(() => {
      probe!.dispatch({
        type: 'IMPORT_MANUSCRIPT',
        payload: {
          rawText: firstRaw,
          chapters: [{ id: 'f1', title: 'First', content: 'First body.', order: 0 }],
          parts: [],
          label: 'Imported DOCX file',
        },
      });
    });
    act(() => {
      probe!.dispatch({
        type: 'IMPORT_MANUSCRIPT',
        payload: {
          rawText: secondRaw,
          chapters: [{ id: 's1', title: 'Second', content: 'Second body.', order: 0 }],
          parts: [],
          label: 'Imported Scrivener project',
        },
      });
    });

    expect(probe!.history.past.map((entry: { label: string }) => entry.label)).toEqual([
      'Imported DOCX file',
      'Imported Scrivener project',
    ]);

    act(() => {
      probe!.history.undo();
    });

    expect(probe!.state.rawText).toBe(firstRaw);
  });
});
