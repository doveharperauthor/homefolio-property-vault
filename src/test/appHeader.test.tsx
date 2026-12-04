import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { AppProvider } from '../dovepress/store';
import { AppContent } from '../dovepress/App';
import { DEFAULT_THEMES } from '../dovepress/themes';

const RAW = '# Chapter One\n\nFirst para.\n\n# Chapter Two\n\nSecond para.\n';

function seed() {
  localStorage.setItem(
    'dovepress-state',
    JSON.stringify({
      frontMatter: { title: 'Test Book', author: 'A. Writer' },
      chapters: [
        { id: 'c1', title: 'Chapter One', content: 'First para.', order: 0 },
        { id: 'c2', title: 'Chapter Two', content: 'Second para.', order: 1 },
      ],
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
      setupDone: true,
    }),
  );
}

function renderApp() {
  return render(
    <AppProvider>
      <AppContent />
    </AppProvider>,
  );
}

describe('App header layout — Bug A', () => {
  beforeEach(() => {
    seed();
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('slim title button is not a sibling of the undo button', () => {
    renderApp();
    const titleButton = screen.getByTestId('title-bar-button');
    const undoButton = screen.getByTitle('Undo — Nothing to undo yet');
    expect(titleButton.parentElement).not.toBe(undoButton.parentElement);
  });

  it('slim title button grows to fill space, shows the title, and Edit details lives in the popover', () => {
    renderApp();
    const titleButton = screen.getByTestId('title-bar-button');
    // The title button's wrapper grows to fill the header row.
    expect(titleButton.parentElement?.className).toContain('flex-1');
    expect(screen.getByText('Test Book')).toBeVisible();
    // 'Edit details' is no longer in the bar (Round 24 D3) — it lives in the popover.
    expect(screen.queryByText('Edit details')).toBeNull();
    fireEvent.click(titleButton);
    expect(screen.getByTestId('title-popover')).toBeTruthy();
    expect(screen.getByTestId('popover-edit-details-btn')).toBeTruthy();
  });

  it('undo and redo live in their own row, separate from the title header row', () => {
    renderApp();
    const titleButton = screen.getByTestId('title-bar-button');
    const undoButton = screen.getByTitle('Undo — Nothing to undo yet');
    const redoButton = screen.getByTitle('Redo — Nothing to redo yet');
    expect(undoButton.parentElement).toBe(redoButton.parentElement);
    expect(undoButton.parentElement).not.toBe(titleButton.parentElement);
  });
});
