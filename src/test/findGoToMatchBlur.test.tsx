import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AppProvider } from '../dovepress/store';
import ManuscriptPanel from '../dovepress/panels/ManuscriptPanel';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { detectChapters } from '../dovepress/chapterDetector';

const RAW = '# Chapter One\n\nThe quick brown fox.\n\n# Chapter Two\n\nSecond para.\n';

function seed(rawText: string) {
  const state = {
    frontMatter: { title: 'Test Book', author: 'A. Writer' },
    chapters: detectChapters(rawText),
    cover: null,
    series: [],
    themes: DEFAULT_THEMES,
    activeThemeId: 'modern-minimal',
    books: [{ id: 'book-1', title: 'Test Book', rawText, chapters: detectChapters(rawText) }],
    activeBookId: 'book-1',
    viewMode: 'scroll',
    deviceMode: 'print',
    activePanel: 'manuscript',
    rawText,
    isSaving: false,
    lastSaved: 0,
  };
  localStorage.setItem('dovepress-state', JSON.stringify(state));
}

function renderPanel(rawText: string = RAW) {
  seed(rawText);
  return render(
    <AppProvider>
      <ManuscriptPanel />
    </AppProvider>,
  );
}

function manuscript(): HTMLTextAreaElement {
  const found = (screen.getAllByRole('textbox') as HTMLTextAreaElement[]).find((box) =>
    box.value.includes('# Chapter One'),
  );
  if (!found) throw new Error('manuscript textarea not found');
  return found;
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('Fix C: Go to match blurs the manuscript on modal close', () => {
  it('closes the Find modal and leaves the manuscript textarea unfocused', () => {
    const focusSpy = vi.spyOn(HTMLTextAreaElement.prototype, 'focus');
    renderPanel();

    fireEvent.click(screen.getByRole('button', { name: 'Open Find and Replace' }));
    const dialog = screen.getByRole('dialog', { name: 'Find & Replace' });
    fireEvent.change(within(dialog).getByPlaceholderText('Text to find'), {
      target: { value: 'fox' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Go to match' }));

    // Guard: onJumpToMatch really focused the textarea, so the blur check below is not vacuous.
    expect(focusSpy).toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'Find & Replace' })).toBeNull();
    expect(document.activeElement).not.toBe(manuscript());
  });
});
