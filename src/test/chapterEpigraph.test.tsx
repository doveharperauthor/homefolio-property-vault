import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AppProvider } from '../dovepress/store';
import { DEFAULT_THEMES } from '../dovepress/themes';
import ChaptersPanel from '../dovepress/panels/ChaptersPanel';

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
