import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AppProvider, useAppDispatch, useAppState } from '../dovepress/store';
import { useHistory } from '../dovepress/historyStore';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { splitChapter } from '../dovepress/chapterOps';

const CONTENT = 'The quick brown fox jumps over the lazy dog. It runs away.';

function seed() {
  localStorage.setItem(
    'dovepress-state',
    JSON.stringify({
      frontMatter: { title: 'Test Book', author: 'A. Writer' },
      chapters: [{ id: 'c1', title: 'Chapter One', content: CONTENT, order: 0 }],
      cover: null,
      series: [],
      themes: DEFAULT_THEMES,
      activeThemeId: 'modern-minimal',
      books: [{ id: 'book-1', title: 'Test Book', rawText: CONTENT }],
      activeBookId: 'book-1',
      viewMode: 'scroll',
      deviceMode: 'print',
      activePanel: 'chapters',
      rawText: CONTENT,
      isSaving: false,
      lastSaved: 0,
      setupDone: true,
    }),
  );
}

function Harness() {
  const state = useAppState();
  const dispatch = useAppDispatch();
  const { past, undo } = useHistory();
  return (
    <div>
      <span data-testid="past-length">{past.length}</span>
      <span data-testid="chapter-count">{state.chapters.length}</span>
      <span data-testid="chapter-one-content">
        {state.chapters.find((c) => c.id === 'c1')?.content ?? ''}
      </span>
      <button
        type="button"
        onClick={() => {
          const result = splitChapter(state, 'c1', CONTENT.indexOf('It runs'), 'New Chapter');
          if (result) dispatch(result.action);
        }}
      >
        harness-split
      </button>
      <button type="button" onClick={() => undo()}>
        harness-undo
      </button>
    </div>
  );
}

describe('splitChapter (Step 2)', () => {
  afterEach(() => {
    cleanup();
  });

  it('emits one SPLIT_CHAPTER action with the old slicing semantics', () => {
    const state = {
      chapters: [{ id: 'c1', title: 'Ch1', content: 'Hello world. Goodbye world.', order: 0 }],
    } as Parameters<typeof splitChapter>[0];
    const result = splitChapter(state, 'c1', 13, 'New Chapter');
    expect(result).not.toBeNull();
    expect(result?.action.type).toBe('SPLIT_CHAPTER');
    if (result?.action.type === 'SPLIT_CHAPTER') {
      expect(result.action.payload.beforeContent).toBe('Hello world.');
      expect(result.action.payload.newChapter.content).toBe('Goodbye world.');
      expect(result.action.payload.newChapter.order).toBe(0.5);
      expect(result.action.payload.newChapter.title).toBe('New Chapter');
    }
    expect(splitChapter(state, 'missing', 5, 'X')).toBeNull();
  });

  it('one dispatch is one undo step: undo restores the original chapter list', () => {
    seed();
    render(
      <AppProvider>
        <Harness />
      </AppProvider>,
    );
    expect(screen.getByTestId('chapter-count').textContent).toBe('1');
    act(() => {
      fireEvent.click(screen.getByText('harness-split'));
    });
    expect(screen.getByTestId('chapter-count').textContent).toBe('2');
    expect(screen.getByTestId('past-length').textContent).toBe('1');
    expect(screen.getByTestId('chapter-one-content').textContent).toBe(
      'The quick brown fox jumps over the lazy dog.',
    );
    act(() => {
      fireEvent.click(screen.getByText('harness-undo'));
    });
    expect(screen.getByTestId('chapter-count').textContent).toBe('1');
    expect(screen.getByTestId('chapter-one-content').textContent).toBe(CONTENT);
  });
});
