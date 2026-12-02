import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AppProvider } from '../dovepress/store';
import { DEFAULT_THEMES } from '../dovepress/themes';
import ChaptersPanel, { ChapterSheet } from '../dovepress/panels/ChaptersPanel';
import type { Chapter } from '../dovepress/types';

// Ported in Step 6: the card no longer carries epigraph inputs — every test
// below drives the quote through the chapter sheet instead. Assertions are
// the same as the old ChapterRow versions, against the new UI.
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

function openSheet(index = 0) {
  const buttons = screen.getAllByRole('button', { name: 'Edit chapter…' });
  if (!buttons[index]) throw new Error('no Edit chapter… button');
  fireEvent.click(buttons[index]);
}

function quoteField(): HTMLTextAreaElement {
  return screen.getByPlaceholderText('Type or paste the quotation.') as HTMLTextAreaElement;
}

function authorField(): HTMLInputElement {
  return screen.getByPlaceholderText('e.g. Hemingway') as HTMLInputElement;
}

function dialog(): HTMLElement {
  return screen.getByRole('dialog', { name: /Chapter \d/ });
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
});

describe('chapter opening quote', () => {
  it('shows the Quote and Author / Source inputs in the sheet', () => {
    seed();
    openSheet();
    expect(quoteField()).toBeTruthy();
    expect(authorField()).toBeTruthy();
    expect(screen.getByPlaceholderText('e.g. A Moveable Feast')).toBeTruthy();
  });

  it('saves a typed quote after the debounce and previews it', () => {
    vi.useFakeTimers();
    seed();

    openSheet();
    fireEvent.change(quoteField(), { target: { value: 'Carpe diem' } });
    fireEvent.change(authorField(), { target: { value: 'Horace' } });
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(screen.getByText(/Saved ✓/)).toBeTruthy();
    expect(within(dialog()).getByText(/"Carpe diem" — Horace/)).toBeTruthy();
  });

  it('clears the epigraph when the quote is cleared', () => {
    vi.useFakeTimers();
    seed();

    openSheet();
    fireEvent.change(quoteField(), { target: { value: 'Carpe diem' } });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(quoteField().value).toBe('Carpe diem');

    fireEvent.change(quoteField(), { target: { value: '' } });
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(screen.queryByText(/Carpe diem/)).toBeNull();
    expect(screen.getAllByText(/No opening quote/)).toHaveLength(2);
  });

  it('previews an epigraph seeded on the chapter at first render', () => {
    seed('"Be kind." — Plato');

    expect(screen.getByText(/Be kind\./)).toBeTruthy();
    expect(screen.getAllByText(/No opening quote/)).toHaveLength(1);
    openSheet();
    expect(within(dialog()).getByText(/"Be kind\." — Plato/)).toBeTruthy();
  });
});

describe('chapter opening quote fix round', () => {
  it('saves the pending quote on blur, before the debounce fires', () => {
    vi.useFakeTimers();
    seed();

    openSheet();
    fireEvent.change(quoteField(), { target: { value: 'Carpe diem' } });
    fireEvent.change(authorField(), { target: { value: 'Horace' } });
    // No timer advance: the 300 ms save has not fired yet.
    fireEvent.blur(quoteField());

    // Done + reopen proves the blur flushed the save to the store.
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    openSheet();
    expect(quoteField().value).toBe('Carpe diem');
  });

  it('does not revert characters typed after the save round-trip', () => {
    vi.useFakeTimers();
    seed();

    openSheet();
    fireEvent.change(quoteField(), { target: { value: 'Carpe diem ' } });
    act(() => {
      vi.advanceTimersByTime(500);
    });

    // The save normalises the stored value, but the field keeps what was typed.
    expect(quoteField().value).toBe('Carpe diem ');
  });

  it('keeps both chapters epigraphs when their debounced saves overlap', () => {
    vi.useFakeTimers();
    seed();

    openSheet(0);
    fireEvent.change(quoteField(), { target: { value: 'First quote' } });
    fireEvent.change(authorField(), { target: { value: 'First author' } });
    // Done flushes chapter one's pending save before the sheet closes.
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    openSheet(1);
    fireEvent.change(quoteField(), { target: { value: 'Second quote' } });
    fireEvent.change(authorField(), { target: { value: 'Second author' } });
    act(() => {
      vi.advanceTimersByTime(500);
    });

    // First quote lives on chapter one's card only; Second quote is on
    // chapter two's card AND in the open sheet (field + preview).
    expect(screen.getAllByText(/First quote/)).toHaveLength(1);
    expect(screen.getAllByText(/Second quote/)).toHaveLength(3);
  });
});

describe('chapter opening quote fix round 2', () => {
  it('flushes the pending quote for the old chapter before reseeding for a new one', () => {
    vi.useFakeTimers();
    const onEpigraph = vi.fn();
    const noop = () => {};
    const chapterOne: Chapter = {
      id: 'c1',
      title: 'Chapter One',
      content: 'First chapter text.',
      order: 0,
    };
    const chapterTwo: Chapter = {
      id: 'c2',
      title: 'Chapter Two',
      content: 'Second chapter text.',
      order: 1,
    };
    const baseProps = {
      parts: [],
      onClose: noop,
      onRename: noop,
      onAssignPart: noop,
      onAddPart: noop,
      onToggleToc: noop,
      onEpigraph,
      onPolishTypography: noop,
      onSplitRequest: noop,
      onMergeWithNext: noop,
      onMoveUp: noop,
      onMoveDown: noop,
      isFirst: true,
      isLast: false,
      onDelete: noop,
    };
    const { rerender } = render(
      <ChapterSheet chapterId="c1" chapters={[chapterOne, chapterTwo]} {...baseProps} />,
    );

    fireEvent.change(screen.getByPlaceholderText('Type or paste the quotation.'), {
      target: { value: 'Carpe diem' },
    });
    // No timer advance: the 300 ms save has not fired yet.
    expect(onEpigraph).not.toHaveBeenCalled();

    // The same sheet instance now shows a different chapter (new chapter id).
    rerender(
      <ChapterSheet
        chapterId="c2"
        chapters={[chapterOne, chapterTwo]}
        {...baseProps}
        isFirst={false}
        isLast
      />,
    );

    // The pending quote was flushed to the OLD chapter before the reseed.
    expect(onEpigraph).toHaveBeenCalledTimes(1);
    expect(onEpigraph).toHaveBeenCalledWith('c1', expect.stringContaining('Carpe diem'));
    // The field reseeded to the new chapter's (empty) epigraph.
    expect(
      (screen.getByPlaceholderText('Type or paste the quotation.') as HTMLTextAreaElement).value,
    ).toBe('');
  });
});
