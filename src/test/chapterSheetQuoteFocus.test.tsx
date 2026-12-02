import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { AppProvider } from '../dovepress/store';
import { DEFAULT_THEMES } from '../dovepress/themes';
import ChaptersPanel from '../dovepress/panels/ChaptersPanel';

function seed() {
  localStorage.setItem(
    'dovepress-state',
    JSON.stringify({
      frontMatter: { title: 'Test Book', author: 'A. Writer' },
      chapters: [
        { id: 'c1', title: 'Prologue', content: 'Prologue text.', order: 0 },
        { id: 'c2', title: 'Chapter One', content: 'First chapter text.', order: 1, epigraph: 'Already set' },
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
    }),
  );
  render(
    <AppProvider>
      <ChaptersPanel />
    </AppProvider>,
  );
}

const origScrollIntoView = Element.prototype.scrollIntoView;

describe('ChapterSheet quote focus — Bug C', () => {
  beforeEach(() => {
    localStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
    seed();
  });

  afterEach(() => {
    cleanup();
    Element.prototype.scrollIntoView = origScrollIntoView;
    localStorage.clear();
  });

  it('scrolls to the quote group and focuses the quote field on + Add', () => {
    const addButtons = screen.getAllByText('+ Add');
    const addButton = addButtons[0];
    if (!addButton) throw new Error('no + Add button');
    fireEvent.click(addButton);
    const quoteField = screen.getByPlaceholderText('Type or paste the quotation.');
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    expect(document.activeElement).toBe(quoteField);
    expect(screen.getByText('Opening quote — Prologue')).toBeInTheDocument();
  });

  it('does not scroll or focus the quote field on Edit chapter…', () => {
    const editButtons = screen.getAllByText('Edit chapter…');
    const editButton = editButtons[0];
    if (!editButton) throw new Error('no Edit chapter… button');
    fireEvent.click(editButton);
    const quoteField = screen.getByPlaceholderText('Type or paste the quotation.');
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(quoteField);
    expect(screen.getByText('Chapter 1 — Prologue')).toBeInTheDocument();
  });
});
