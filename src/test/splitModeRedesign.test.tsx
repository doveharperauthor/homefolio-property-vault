import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AppContent } from '../dovepress/App';
import { AppProvider } from '../dovepress/store';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { computeSplitPoint } from '../dovepress/splitPoint';
import { getChapterRawMap, rawToContentOffset } from '../dovepress/splitOffset';
import { detectChapters } from '../dovepress/chapterDetector';

const RAW =
  '# Chapter One\n\nAlpha beta gamma delta epsilon zeta eta theta.\n\n# Chapter Two\n\nSecond chapter text here.\n';

const RAW_VERSE =
  '# Chapter One\n\n```verse\nLine one\nLine two\n```\n\nAfter the poem.\n';

function seed(raw: string = RAW, activePanel = 'manuscript') {
  const chapters = detectChapters(raw);
  localStorage.setItem(
    'dovepress-state',
    JSON.stringify({
      frontMatter: { title: 'Test Book', author: 'A. Writer' },
      chapters,
      cover: null,
      series: [],
      themes: DEFAULT_THEMES,
      activeThemeId: 'modern-minimal',
      books: [{ id: 'book-1', title: 'Test Book', rawText: raw }],
      activeBookId: 'book-1',
      viewMode: 'scroll',
      deviceMode: 'print',
      activePanel,
      rawText: raw,
      isSaving: false,
      lastSaved: 0,
      setupDone: true,
    }),
  );
}

function renderWorkspace() {
  return render(
    <AppProvider>
      <AppContent />
    </AppProvider>,
  );
}

async function workspaceReady() {
  await waitFor(() => {
    const main = document.querySelector('main');
    if (!main || (main.textContent ?? '').includes('Loading...')) {
      throw new Error('panel still loading');
    }
  });
}

function tab(name: string): HTMLButtonElement {
  const header = document.querySelector('header');
  if (!header) throw new Error('workspace <header> was not rendered');
  return within(header as HTMLElement).getByRole('button', { name }) as HTMLButtonElement;
}

function textarea(): HTMLTextAreaElement {
  return screen.getByPlaceholderText('Paste your manuscript here...') as HTMLTextAreaElement;
}

/** Tap the textarea at a raw offset (sets the selection, then clicks). */
function tapAt(pos: number) {
  const ta = textarea();
  ta.setSelectionRange(pos, pos);
  fireEvent.click(ta);
}

async function openSheetForFirstChapter() {
  fireEvent.click(tab('Chapters'));
  await waitFor(() => {
    expect(screen.getAllByRole('button', { name: 'Edit chapter…' }).length).toBeGreaterThan(0);
  });
  fireEvent.click(screen.getAllByRole('button', { name: 'Edit chapter…' })[0] as HTMLButtonElement);
  await waitFor(() => {
    expect(screen.getByRole('button', { name: 'Split chapter…' })).toBeTruthy();
  });
}

describe('split mode (Step 8)', () => {
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('toolbar Split is greyed until the caret is placed, then enters split mode with the point preset', async () => {
    seed();
    renderWorkspace();
    await workspaceReady();
    const splitBtn = screen.getByRole('button', { name: 'Split chapter…' }) as HTMLButtonElement;
    expect(splitBtn.disabled).toBe(true);
    expect(screen.getByText('Put the cursor where you want the break')).toBeTruthy();
    // Tap mid-word inside 'gamma'.
    tapAt(RAW.indexOf('gamma') + 2);
    expect(splitBtn.disabled).toBe(false);
    expect(screen.queryByText('Put the cursor where you want the break')).toBeNull();
    fireEvent.click(splitBtn);
    await waitFor(() => {
      expect(screen.getByText('Tap where the new chapter should start.')).toBeTruthy();
    });
    // Mid-word snaps to the word start: 'gamma' begins the preview.
    expect(screen.getByText(/Starts with:/)).toBeTruthy();
    expect(screen.getByText(/Word \d+ · Character \d+/)).toBeTruthy();
    const chapters = detectChapters(RAW);
    const map = getChapterRawMap(RAW, chapters, chapters[0]?.id ?? '');
    const point = computeSplitPoint(
      chapters[0]?.content ?? '',
      rawToContentOffset(map as NonNullable<typeof map>, RAW.indexOf('gamma') + 2),
    );
    expect(screen.getByText(`Word ${point.wordIndex} · Character ${point.offset}`)).toBeTruthy();
    expect(screen.getByText('New chapter starts here.')).toBeTruthy();
  });

  it('typing, paste and drop in split mode change nothing; Cancel leaves the text byte-identical and editable', async () => {
    seed();
    renderWorkspace();
    await workspaceReady();
    tapAt(RAW.indexOf('delta'));
    fireEvent.click(screen.getByRole('button', { name: 'Split chapter…' }));
    await waitFor(() => {
      expect(screen.getByText('Tap where the new chapter should start.')).toBeTruthy();
    });
    expect((screen.getByRole('button', { name: 'Insert…' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(textarea(), { target: { value: 'HACKED' } });
    expect(textarea().value).toBe(RAW);
    fireEvent.paste(textarea(), { clipboardData: { getData: () => 'pasted' } });
    fireEvent.drop(textarea(), { dataTransfer: { getData: () => 'dropped' } });
    expect(textarea().value).toBe(RAW);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(screen.queryByText('Tap where the new chapter should start.')).toBeNull();
    });
    expect(textarea().value).toBe(RAW);
    fireEvent.change(textarea(), { target: { value: RAW + 'x' } });
    expect(textarea().value).toBe(RAW + 'x');
  });

  it('no spot picked: Split here shakes the banner; a tap then enables it', async () => {
    seed();
    renderWorkspace();
    await workspaceReady();
    await openSheetForFirstChapter();
    fireEvent.click(screen.getByRole('button', { name: 'Split chapter…' }));
    await waitFor(() => {
      expect(screen.getByText('Tap where the new chapter should start.')).toBeTruthy();
    });
    expect(screen.getByText('No spot picked yet.')).toBeTruthy();
    const splitHere = screen.getByRole('button', { name: 'Split here' });
    expect(splitHere.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(splitHere);
    const banner = screen.getByText('Tap where the new chapter should start.');
    expect((banner as HTMLElement).style.animation).toContain('split-shake');
    expect(screen.queryByRole('dialog', { name: 'Title for new chapter' })).toBeNull();
    tapAt(RAW.indexOf('delta'));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Split here' }).getAttribute('aria-disabled')).toBe(
        'false',
      );
    });
  });

  it('spot at the very start is blocked with "One chapter would be empty."', async () => {
    seed();
    renderWorkspace();
    await workspaceReady();
    tapAt(RAW.indexOf('Alpha'));
    fireEvent.click(screen.getByRole('button', { name: 'Split chapter…' }));
    await waitFor(() => {
      expect(screen.getByText('One chapter would be empty.')).toBeTruthy();
    });
    expect(screen.getByRole('button', { name: 'Split here' }).getAttribute('aria-disabled')).toBe(
      'true',
    );
  });

  it('spot inside a poem is blocked with the fence message', async () => {
    seed(RAW_VERSE);
    renderWorkspace();
    await workspaceReady();
    tapAt(RAW_VERSE.indexOf('Line two'));
    fireEvent.click(screen.getByRole('button', { name: 'Split chapter…' }));
    await waitFor(() => {
      expect(screen.getByText("Can't split inside a poem, letter, chat or quote.")).toBeTruthy();
    });
    expect(screen.getByRole('button', { name: 'Split here' }).getAttribute('aria-disabled')).toBe(
      'true',
    );
  });

  it('editor-origin split: title dialog, two chapters, one undo reverses it', async () => {
    seed();
    renderWorkspace();
    await workspaceReady();
    tapAt(RAW.indexOf('delta'));
    fireEvent.click(screen.getByRole('button', { name: 'Split chapter…' }));
    await waitFor(() => {
      expect(screen.getByText('Tap where the new chapter should start.')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Split here' }));
    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'Title for new chapter' })).toBeTruthy();
    });
    const titleInput = screen.getByRole('textbox', { name: 'Title for new chapter' }) as HTMLInputElement;
    expect(titleInput.value).toBe('New Chapter');
    fireEvent.change(titleInput, { target: { value: 'The Split' } });
    fireEvent.click(screen.getByRole('button', { name: 'Split' }));
    await waitFor(() => {
      expect(screen.queryByText('Tap where the new chapter should start.')).toBeNull();
    });
    expect(textarea().value).toContain('# The Split');
    expect(textarea().value).toContain('Alpha beta gamma');
    // Editor origin stays in Write.
    expect(screen.getByPlaceholderText('Paste your manuscript here...')).toBeTruthy();
    // Chapters panel shows both chapters.
    fireEvent.click(tab('Chapters'));
    await waitFor(() => {
      expect(screen.getByText('The Split')).toBeTruthy();
    });
    // One undo reverses the split (chapters AND rawText).
    fireEvent.click(tab('Write'));
    await waitFor(() => {
      expect(textarea().value).toContain('# The Split');
    });
    fireEvent.click(screen.getByRole('button', { name: /^Undo/ }));
    expect(screen.getByText('Only the last 50 changes are kept. History clears when the app reloads.')).toBeTruthy();
    expect(textarea().value).toContain('# The Split');
    const splitRow = within(popoverCard()).getByRole('button', { name: /Split chapter/i });
    fireEvent.click(splitRow);
    await waitFor(() => {
      expect(textarea().value).toBe(RAW);
    });
  });

function popoverCard() {
  const footer = screen.getByText('Only the last 50 changes are kept. History clears when the app reloads.');
  return footer.closest('div')!.parentElement as HTMLElement;
}

  it('sheet-origin split goes to Chapters after Split', async () => {
    seed();
    renderWorkspace();
    await workspaceReady();
    await openSheetForFirstChapter();
    fireEvent.click(screen.getByRole('button', { name: 'Split chapter…' }));
    await waitFor(() => {
      expect(screen.getByText('Tap where the new chapter should start.')).toBeTruthy();
    });
    tapAt(RAW.indexOf('delta'));
    fireEvent.click(screen.getByRole('button', { name: 'Split here' }));
    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'Title for new chapter' })).toBeTruthy();
    });
    const titleInput = screen.getByRole('textbox', { name: 'Title for new chapter' }) as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: 'The Split' } });
    fireEvent.click(screen.getByRole('button', { name: 'Split' }));
    await waitFor(() => {
      expect(screen.getByText('The Split')).toBeTruthy();
    });
    expect(screen.queryByText('Tap where the new chapter should start.')).toBeNull();
  });

  it('leaving split mode for another chapter leaves no banner and no lock', async () => {
    seed();
    renderWorkspace();
    await workspaceReady();
    tapAt(RAW.indexOf('delta'));
    fireEvent.click(screen.getByRole('button', { name: 'Split chapter…' }));
    await waitFor(() => {
      expect(screen.getByText('Tap where the new chapter should start.')).toBeTruthy();
    });
    // Leave Write: split mode clears.
    fireEvent.click(tab('Chapters'));
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Edit chapter…' }).length).toBe(2);
    });
    expect(screen.queryByText('Tap where the new chapter should start.')).toBeNull();
    // Open Write again via the Write tab: no banner, no lock. (Card tap no
    // longer opens the editor — Round 23 Phase 1 — so go via the tab.)
    fireEvent.click(tab('Write'));
    await waitFor(() => {
      expect(textarea()).toBeTruthy();
    });
    expect(screen.queryByText('Tap where the new chapter should start.')).toBeNull();
    fireEvent.change(textarea(), { target: { value: RAW + 'y' } });
    expect(textarea().value).toBe(RAW + 'y');
  });
});
