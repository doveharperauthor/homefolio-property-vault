import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AppProvider } from '../dovepress/store';
import { DEFAULT_THEMES } from '../dovepress/themes';
import ChaptersPanel, { ChapterRow } from '../dovepress/panels/ChaptersPanel';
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

function firstOf(label: string): HTMLElement {
  const el = screen.getAllByLabelText(label)[0];
  if (!el) throw new Error(`no element labelled "${label}"`);
  return el;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
});

describe('chapter opening quote', () => {
  it('shows the Opening quote and Author / source inputs on a chapter row', () => {
    seed();
    expect(screen.getAllByLabelText('Opening quote').length).toBeGreaterThan(0);
    expect(screen.getAllByLabelText('Author / source').length).toBeGreaterThan(0);
    expect(firstOf('Opening quote')).toBeTruthy();
  });

  it('saves a typed quote after the debounce and previews it', () => {
    vi.useFakeTimers();
    seed();

    fireEvent.change(firstOf('Opening quote'), { target: { value: 'Carpe diem' } });
    fireEvent.change(firstOf('Author / source'), { target: { value: 'Horace' } });
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(screen.getByText(/Saved ✓/)).toBeTruthy();
    expect(screen.getByText(/Carpe diem/)).toBeTruthy();
  });

  it('clears the epigraph when the quote is cleared', () => {
    vi.useFakeTimers();
    seed();

    fireEvent.change(firstOf('Opening quote'), { target: { value: 'Carpe diem' } });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.queryByText(/Carpe diem/)).toBeTruthy();

    fireEvent.change(firstOf('Opening quote'), { target: { value: '' } });
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(screen.queryByText(/Carpe diem/)).toBeNull();
    expect(screen.getAllByText(/No opening quote set/i)).toHaveLength(2);
  });

  it('previews an epigraph seeded on the chapter at first render', () => {
    seed('"Be kind." — Plato');

    expect(screen.getByText(/Be kind\./)).toBeTruthy();
    expect(screen.getAllByText(/No opening quote set/i)).toHaveLength(1);
  });
});

describe('chapter opening quote fix round', () => {
  it('saves the pending quote on blur, before the debounce fires', () => {
    vi.useFakeTimers();
    seed();

    fireEvent.change(firstOf('Opening quote'), { target: { value: 'Carpe diem' } });
    fireEvent.change(firstOf('Author / source'), { target: { value: 'Horace' } });
    // No timer advance: the 300 ms save has not fired yet.
    fireEvent.blur(firstOf('Opening quote'));

    // The preview shows the stored epigraph, so the blur flushed the save.
    expect(screen.getByText(/Carpe diem/)).toBeTruthy();
  });

  it('does not revert characters typed after the save round-trip', () => {
    vi.useFakeTimers();
    seed();

    const quote = firstOf('Opening quote') as HTMLInputElement;
    fireEvent.change(quote, { target: { value: 'Carpe diem ' } });
    act(() => {
      vi.advanceTimersByTime(500);
    });

    // The save normalises the stored value, but the field keeps what was typed.
    expect((firstOf('Opening quote') as HTMLInputElement).value).toBe('Carpe diem ');
  });

  it('keeps both chapters epigraphs when their debounced saves overlap', () => {
    vi.useFakeTimers();
    seed();

    const quotes = screen.getAllByLabelText('Opening quote') as HTMLInputElement[];
    const authors = screen.getAllByLabelText('Author / source') as HTMLInputElement[];
    if (!quotes[0] || !quotes[1] || !authors[0] || !authors[1]) {
      throw new Error('expected two chapter rows');
    }
    fireEvent.change(quotes[0], { target: { value: 'First quote' } });
    fireEvent.change(authors[0], { target: { value: 'First author' } });
    fireEvent.change(quotes[1], { target: { value: 'Second quote' } });
    fireEvent.change(authors[1], { target: { value: 'Second author' } });
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(screen.getByText(/First quote/)).toBeTruthy();
    expect(screen.getByText(/Second quote/)).toBeTruthy();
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
      index: 0,
      isFirst: true,
      isLast: false,
      onMoveUp: noop,
      onMoveDown: noop,
      onToggleToc: noop,
      onRename: noop,
      onEpigraph,
      onDelete: noop,
      onMergeWithNext: noop,
      onAddBreakAfter: noop,
      onPolishTypography: noop,
      onSplitRequest: noop,
      onInsertImageRequest: noop,
      onInsertNarrativeRequest: noop,
      onEditImageRequest: noop,
      parts: [],
      onAssignPart: noop,
      effectivePart: null,
      highlighted: false,
    };
    const { rerender } = render(<ChapterRow chapter={chapterOne} {...baseProps} />);

    fireEvent.change(screen.getByLabelText('Opening quote'), {
      target: { value: 'Carpe diem' },
    });
    // No timer advance: the 300 ms save has not fired yet.
    expect(onEpigraph).not.toHaveBeenCalled();

    // The same row instance now shows a different chapter (new chapter id).
    rerender(<ChapterRow chapter={chapterTwo} {...baseProps} index={1} isFirst={false} isLast />);

    // The pending quote was flushed to the OLD chapter before the reseed.
    expect(onEpigraph).toHaveBeenCalledTimes(1);
    expect(onEpigraph).toHaveBeenCalledWith('c1', expect.stringContaining('Carpe diem'));
    // The field reseeded to the new chapter's (empty) epigraph.
    expect((screen.getByLabelText('Opening quote') as HTMLInputElement).value).toBe('');
  });
});
