import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AppProvider } from '../dovepress/store';
import { DEFAULT_THEMES } from '../dovepress/themes';
import ChaptersPanel, { ChapterSheet } from '../dovepress/panels/ChaptersPanel';
import type { Chapter } from '../dovepress/types';

function seed(epigraph?: string) {
  const first: Record<string, unknown> = {
    id: 'c1',
    title: 'Chapter One',
    content: 'First chapter text.',
    order: 0,
  };
  if (epigraph) first['epigraph'] = epigraph;

  localStorage.setItem(
    'dovepress-state',
    JSON.stringify({
      frontMatter: { title: 'Test Book', author: 'A. Writer' },
      chapters: [first, { id: 'c2', title: 'Chapter Two', content: 'Second chapter text.', order: 1 }],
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
    }),
  );

  render(
    <AppProvider>
      <ChaptersPanel />
    </AppProvider>,
  );
}

function openSheet() {
  const buttons = screen.getAllByRole('button', { name: 'Edit chapter…' });
  if (!buttons[0]) throw new Error('no Edit chapter… button');
  fireEvent.click(buttons[0]);
}

function quoteField(): HTMLTextAreaElement {
  return screen.getByPlaceholderText('Type or paste the quotation.') as HTMLTextAreaElement;
}

function authorField(): HTMLInputElement {
  return screen.getByPlaceholderText('e.g. Hemingway') as HTMLInputElement;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
});

describe('chapter sheet (Step 5)', () => {
  it('saves a typed quote after the debounce and previews it as it prints', () => {
    vi.useFakeTimers();
    seed();

    openSheet();
    fireEvent.change(quoteField(), { target: { value: 'Carpe diem' } });
    fireEvent.change(authorField(), { target: { value: 'Horace' } });
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(screen.getByText(/Saved ✓/)).toBeTruthy();
    expect(within(screen.getByRole('dialog')).getByText(/"Carpe diem" — Horace/)).toBeTruthy();
  });

  it('Done flushes a pending save immediately', () => {
    vi.useFakeTimers();
    seed();

    openSheet();
    fireEvent.change(quoteField(), { target: { value: 'Carpe diem' } });
    // No timer advance: the 300 ms save has not fired yet.
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    // Reopen: the quote survived because Done flushed it.
    openSheet();
    expect(quoteField().value).toBe('Carpe diem');
  });

  it('Remove quote clears it; Undo within 5s restores it', () => {
    vi.useFakeTimers();
    seed('"Be kind." — Plato');

    openSheet();
    // Seeded value is in the sheet field (and its preview); the textarea's
    // text content counts as a text match, so assert via the field value.
    expect(quoteField().value).toBe('Be kind.');
    fireEvent.click(screen.getByRole('button', { name: 'Remove quote' }));
    expect(quoteField().value).toBe('');
    expect(screen.queryByText(/Be kind\./)).toBeNull();
    expect(screen.getByText(/Opening quote removed/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    // Restored: the sheet field reseeds from the stored value, the sheet
    // preview shows it, and the card behind shows it too.
    expect(quoteField().value).toBe('Be kind.');
    expect(screen.getAllByText(/Be kind\./)).toHaveLength(3);
  });

  it('author-only (no quote) shows the nothing-to-quote preview line', () => {
    vi.useFakeTimers();
    seed();

    openSheet();
    fireEvent.change(authorField(), { target: { value: 'Horace' } });
    expect(screen.getByText(/Nothing to quote yet/)).toBeTruthy();
  });
});

describe('chapter sheet live state (direct render)', () => {
  const noop = () => {};
  const chapterOne: Chapter = { id: 'c1', title: 'Chapter One', content: 'First.', order: 0 };
  const chapterTwo: Chapter = { id: 'c2', title: 'Chapter Two', content: 'Second.', order: 1 };

  function sheetProps(chapters: Chapter[], onClose: () => void = noop) {
    return {
      chapterId: 'c1',
      chapters,
      parts: [],
      onClose,
      onRename: noop,
      onAssignPart: noop,
      onAddPart: noop,
      onToggleToc: noop,
      onEpigraph: noop,
      onPolishTypography: noop,
      onSplitRequest: noop,
      onMergeWithNext: noop,
      onMoveUp: noop,
      onMoveDown: noop,
      isFirst: chapters[0]?.id === 'c1',
      isLast: chapters[chapters.length - 1]?.id === 'c1',
      onDelete: noop,
    };
  }

  function renderSheet(chapters: Chapter[], onClose: () => void = noop) {
    return render(<ChapterSheet {...sheetProps(chapters, onClose)} />);
  }

  it('reorder with the sheet open updates the header number live', () => {
    const { rerender } = renderSheet([chapterOne, chapterTwo]);
    expect(screen.getByRole('heading', { name: /Chapter 1 — Chapter One/ })).toBeTruthy();

    rerender(<ChapterSheet {...sheetProps([chapterTwo, chapterOne])} />);
    expect(screen.getByRole('heading', { name: /Chapter 2 — Chapter One/ })).toBeTruthy();
  });

  it('delete from outside closes the sheet', () => {
    const onClose = vi.fn();
    const { rerender } = renderSheet([chapterOne, chapterTwo], onClose);
    expect(onClose).not.toHaveBeenCalled();

    rerender(<ChapterSheet {...sheetProps([chapterTwo], onClose)} />);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('merge label shows the live next chapter title; hidden when last', () => {
    const { rerender } = renderSheet([chapterOne, chapterTwo]);
    expect(
      screen.getByRole('button', { name: /Merge into next chapter \(Chapter Two\)/ }),
    ).toBeTruthy();

    const renamed: Chapter = { ...chapterTwo, title: 'Chapter Two — Revised' };
    rerender(<ChapterSheet {...sheetProps([chapterOne, renamed])} />);
    expect(
      screen.getByRole('button', { name: /Merge into next chapter \(Chapter Two — Revised\)/ }),
    ).toBeTruthy();

    rerender(<ChapterSheet {...sheetProps([chapterOne])} />);
    expect(screen.queryByRole('button', { name: /Merge into next chapter/ })).toBeNull();
  });
});
