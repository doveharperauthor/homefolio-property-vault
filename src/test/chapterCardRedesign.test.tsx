import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AppContent } from '../dovepress/App';
import { AppProvider } from '../dovepress/store';
import { DEFAULT_THEMES } from '../dovepress/themes';
import ChaptersPanel, { ChapterRow } from '../dovepress/panels/ChaptersPanel';
import type { Chapter } from '../dovepress/types';

function seed() {
  localStorage.setItem(
    'dovepress-state',
    JSON.stringify({
      frontMatter: { title: 'Test Book', author: 'A. Writer' },
      chapters: [
        { id: 'c1', title: 'Chapter One', content: 'First chapter text.', order: 0 },
        { id: 'c2', title: 'Chapter Two', content: 'Second chapter text.', order: 1 },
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

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('slim chapter card (Step 6)', () => {
  it('tap on the In contents chip toggles it and does not open the editor', () => {
    seed();
    const chips = screen.getAllByRole('button', { name: 'In contents ✓' });
    if (!chips[0]) throw new Error('no In contents chip');
    fireEvent.click(chips[0]);
    expect(screen.getAllByRole('button', { name: 'Not in contents' })).toHaveLength(1);
    // Still on Chapters: no manuscript textarea, Chapters heading present.
    expect(document.querySelector('main textarea, textarea')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Chapters' })).toBeTruthy();
  });

  it('tap on the card body does NOT open the chapter in Write', async () => {
    localStorage.setItem(
      'dovepress-state',
      JSON.stringify({
        frontMatter: { title: 'Test Book', author: 'A. Writer' },
        chapters: [
          { id: 'c1', title: 'Chapter One', content: 'First chapter text.', order: 0 },
          { id: 'c2', title: 'Chapter Two', content: 'Second chapter text.', order: 1 },
        ],
        cover: null,
        series: [],
        themes: DEFAULT_THEMES,
        activeThemeId: 'modern-minimal',
        books: [{ id: 'book-1', title: 'Test Book', rawText: '# Chapter One\n\nFirst chapter text.\n\n# Chapter Two\n\nSecond chapter text.\n' }],
        activeBookId: 'book-1',
        viewMode: 'scroll',
        deviceMode: 'print',
        activePanel: 'chapters',
        rawText: '# Chapter One\n\nFirst chapter text.\n\n# Chapter Two\n\nSecond chapter text.\n',
        isSaving: false,
        lastSaved: 0,
        setupDone: true,
      }),
    );
    render(
      <AppProvider>
        <AppContent />
      </AppProvider>,
    );
    await waitFor(() => {
      const main = document.querySelector('main');
      if (!main || (main.textContent ?? '').includes('Loading...')) {
        throw new Error('panel still loading');
      }
    });
    fireEvent.click(screen.getByTestId('chapter-row-c1'));
    // Still on Chapters: no manuscript textarea, Chapters heading present.
    expect(document.querySelector('main textarea')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Chapters' })).toBeTruthy();
  });

  it('tap on the chapter number badge does NOT open the chapter in Write', async () => {
    localStorage.setItem(
      'dovepress-state',
      JSON.stringify({
        frontMatter: { title: 'Test Book', author: 'A. Writer' },
        chapters: [
          { id: 'c1', title: 'Chapter One', content: 'First chapter text.', order: 0 },
          { id: 'c2', title: 'Chapter Two', content: 'Second chapter text.', order: 1 },
        ],
        cover: null,
        series: [],
        themes: DEFAULT_THEMES,
        activeThemeId: 'modern-minimal',
        books: [{ id: 'book-1', title: 'Test Book', rawText: '# Chapter One\n\nFirst chapter text.\n\n# Chapter Two\n\nSecond chapter text.\n' }],
        activeBookId: 'book-1',
        viewMode: 'scroll',
        deviceMode: 'print',
        activePanel: 'chapters',
        rawText: '# Chapter One\n\nFirst chapter text.\n\n# Chapter Two\n\nSecond chapter text.\n',
        isSaving: false,
        lastSaved: 0,
        setupDone: true,
      }),
    );
    render(
      <AppProvider>
        <AppContent />
      </AppProvider>,
    );
    await waitFor(() => {
      const main = document.querySelector('main');
      if (!main || (main.textContent ?? '').includes('Loading...')) {
        throw new Error('panel still loading');
      }
    });
    // The number badge shows the zero-padded chapter number.
    fireEvent.click(screen.getByText('01'));
    expect(document.querySelector('main textarea')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Chapters' })).toBeTruthy();
  });

  it('tap on the full-width Edit chapter button opens the edit sheet', async () => {
    localStorage.setItem(
      'dovepress-state',
      JSON.stringify({
        frontMatter: { title: 'Test Book', author: 'A. Writer' },
        chapters: [
          { id: 'c1', title: 'Chapter One', content: 'First chapter text.', order: 0 },
          { id: 'c2', title: 'Chapter Two', content: 'Second chapter text.', order: 1 },
        ],
        cover: null,
        series: [],
        themes: DEFAULT_THEMES,
        activeThemeId: 'modern-minimal',
        books: [{ id: 'book-1', title: 'Test Book', rawText: '# Chapter One\n\nFirst chapter text.\n\n# Chapter Two\n\nSecond chapter text.\n' }],
        activeBookId: 'book-1',
        viewMode: 'scroll',
        deviceMode: 'print',
        activePanel: 'chapters',
        rawText: '# Chapter One\n\nFirst chapter text.\n\n# Chapter Two\n\nSecond chapter text.\n',
        isSaving: false,
        lastSaved: 0,
        setupDone: true,
      }),
    );
    render(
      <AppProvider>
        <AppContent />
      </AppProvider>,
    );
    await waitFor(() => {
      const main = document.querySelector('main');
      if (!main || (main.textContent ?? '').includes('Loading...')) {
        throw new Error('panel still loading');
      }
    });
    const editButton = screen.getAllByRole('button', { name: 'Edit chapter…' })[0]!;
    expect(editButton.className).toContain('w-full');
    // Spec-exact classes (Round 23 Opus review caught a 13px / missing-gap drift).
    expect(editButton.className).toContain('text-[14px]');
    expect(editButton.className).toContain('gap-2');
    expect(editButton.className).toContain('rounded-none');
    expect(editButton.className).toContain('transition-transform');
    expect(editButton.className).toContain('active:scale-[0.99]');
    fireEvent.click(editButton);
    // The chapter sheet opens (its Move up control is only in the sheet).
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Move up' })).toBeTruthy();
    });
  });

  it('chapter card shows quote preview with no shortcut buttons', () => {
    const noop = () => {};
    const chapter: Chapter = {
      id: 'c1',
      title: 'Chapter One',
      content: 'First chapter text.',
      order: 0,
      epigraph: 'Already set',
    };
    render(
      <ChapterRow
        chapter={chapter}
        index={0}
        isFirst
        isLast={false}
        onToggleToc={noop}
        onRename={noop}
        onEpigraph={noop}
        onDelete={noop}
        onMergeWithNext={noop}
        onAddBreakAfter={noop}
        onPolishTypography={noop}
        onInsertImageRequest={noop}
        onInsertNarrativeRequest={noop}
        onEditImageRequest={noop}
        onEditChapter={noop}
        onOpenEditor={noop}
        parts={[]}
        onAssignPart={noop}
        effectivePart={null}
        highlighted={false}
      />,
    );
    expect(screen.getByText('Already set')).toBeInTheDocument();
    expect(screen.queryAllByText('+ Add')).toHaveLength(0);
    expect(screen.queryByText('✎')).not.toBeInTheDocument();
  });

  it('title edit commits once on Return', () => {
    const onRename = vi.fn();
    const noop = () => {};
    const chapter: Chapter = {
      id: 'c1',
      title: 'Chapter One',
      content: 'First chapter text.',
      order: 0,
    };
    render(
      <ChapterRow
        chapter={chapter}
        index={0}
        isFirst
        isLast={false}
        onToggleToc={noop}
        onRename={onRename}
        onEpigraph={noop}
        onDelete={noop}
        onMergeWithNext={noop}
        onAddBreakAfter={noop}
        onPolishTypography={noop}
        onInsertImageRequest={noop}
        onInsertNarrativeRequest={noop}
        onEditImageRequest={noop}
        onEditChapter={noop}
        onOpenEditor={noop}
        parts={[]}
        onAssignPart={noop}
        effectivePart={null}
        highlighted={false}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Chapter One' }));
    const input = screen.getByLabelText('Chapter title') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Chapter One — Revised' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onRename).toHaveBeenCalledTimes(1);
    expect(onRename).toHaveBeenCalledWith('c1', 'Chapter One — Revised');
  });

  it('title wraps and is never ellipsized', () => {
    const noop = () => {};
    const chapter: Chapter = {
      id: 'c1',
      title: 'Chapter One',
      content: 'First chapter text.',
      order: 0,
    };
    render(
      <ChapterRow
        chapter={chapter}
        index={0}
        isFirst
        isLast={false}
        onToggleToc={noop}
        onRename={noop}
        onEpigraph={noop}
        onDelete={noop}
        onMergeWithNext={noop}
        onAddBreakAfter={noop}
        onPolishTypography={noop}
        onInsertImageRequest={noop}
        onInsertNarrativeRequest={noop}
        onEditImageRequest={noop}
        onEditChapter={noop}
        onOpenEditor={noop}
        parts={[]}
        onAssignPart={noop}
        effectivePart={null}
        highlighted={false}
      />,
    );

    const title = screen.getByRole('button', { name: 'Chapter One' });
    for (const banned of ['truncate', 'line-clamp', 'text-ellipsis']) {
      expect(title.className).not.toContain(banned);
    }
    expect(title.className).toContain('break-words');
  });

  it('+ New chapter at the bottom adds a chapter', () => {
    seed();
    fireEvent.click(screen.getByRole('button', { name: '+ New chapter' }));
    expect(screen.getAllByTestId(/chapter-row-/)).toHaveLength(3);
  });

  it('header shows live counts and ? opens the instruction popover', () => {
    seed();
    // Canonical count = title words + content words. Titles "Chapter One" (2)
    // and "Chapter Two" (2) add 4 to the 6 content words: 10.
    expect(screen.getByText(/2 chapters · 10 words/)).toBeTruthy();
    expect(screen.queryByText(/auto-detected from your manuscript/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Chapters help' }));
    expect(screen.getByText(/auto-detected from your manuscript/)).toBeTruthy();
  });

  it('Move up in the sheet reorders the chapters', () => {
    seed();
    const editButtons = screen.getAllByRole('button', { name: 'Edit chapter…' });
    if (!editButtons[1]) throw new Error('no Edit chapter… button for chapter two');
    fireEvent.click(editButtons[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Move up' }));
    const rows = screen.getAllByTestId(/chapter-row-/);
    if (!rows[0] || !rows[1]) throw new Error('expected two chapter rows after reorder');
    expect(rows[0].textContent).toContain('Chapter Two');
    expect(rows[1].textContent).toContain('Chapter One');
  });
});
