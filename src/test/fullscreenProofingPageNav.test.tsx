import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { AppProvider } from '../dovepress/store';
import { AppContent } from '../dovepress/App';
import { DEFAULT_THEMES } from '../dovepress/themes';

function seed(viewMode: 'spread' | 'scroll', deviceMode: 'print' | 'tablet' | 'phone' = 'print') {
  const chapters = Array.from({ length: 6 }, (_, i) => ({
    id: `ch-${i + 1}`,
    title: `Chapter ${i + 1}`,
    content: `Content for chapter ${i + 1}.`,
    order: i,
  }));
  const rawText = chapters.map((c) => `# ${c.title}\n\n${c.content}`).join('\n\n');
  const themes = DEFAULT_THEMES.map((t) =>
    t.id === 'modern-minimal' ? { ...t, rectoChapterStarts: false } : t,
  );
  localStorage.setItem(
    'dovepress-state',
    JSON.stringify({
      frontMatter: { title: 'Test Book', author: 'Test Author' },
      chapters,
      cover: null,
      series: [],
      themes,
      activeThemeId: 'modern-minimal',
      books: [{ id: 'book-1', title: 'Test Book', rawText }],
      activeBookId: 'book-1',
      viewMode,
      deviceMode,
      activePanel: 'preview',
      rawText,
      isSaving: false,
      lastSaved: 0,
      setupDone: true,
    }),
  );
}

async function openFullscreen() {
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
  fireEvent.click(screen.getByRole('button', { name: /FULLSCREEN PROOFING/ }));
  const overlay = screen.getByRole('dialog', { name: 'Fullscreen proofing' });
  return overlay;
}

describe('fullscreen proofing page nav — Bug B', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('spread mode: [— | 1] → Next → [2 | 3] → Previous → [— | 1]', async () => {
    seed('spread', 'tablet');
    const overlay = await openFullscreen();
    const scope = within(overlay as HTMLElement);
    expect(scope.getByText(/Page 1 of/)).toBeInTheDocument();
    fireEvent.click(scope.getByText('Next ›'));
    // Verso left: the second spread opens on page 2 (verso) | 3 (recto).
    expect(scope.getByText(/Page 2 of/)).toBeInTheDocument();
    fireEvent.click(scope.getByText('‹ Previous'));
    expect(scope.getByText(/Page 1 of/)).toBeInTheDocument();
  });

  it('spread mode: Next disables at the last pair', async () => {
    seed('spread', 'tablet');
    const overlay = await openFullscreen();
    const scope = within(overlay as HTMLElement);
    const next = scope.getByText('Next ›') as HTMLButtonElement;
    for (let i = 0; i < 6 && !next.disabled; i++) {
      fireEvent.click(next);
    }
    expect(next).toBeDisabled();
  });

  it('exposes fullscreen-page-nav with bordered buttons', async () => {
    seed('spread', 'tablet');
    const overlay = await openFullscreen();
    const scope = within(overlay as HTMLElement);
    expect(scope.getByTestId('fullscreen-page-nav')).toBeInTheDocument();
    expect(scope.getByText('Next ›').className).toContain('border-white');
    expect(scope.getByText('‹ Previous').className).toContain('border-white');
  });

  it('scroll mode: Next advances by 1', async () => {
    seed('scroll');
    const overlay = await openFullscreen();
    const scope = within(overlay as HTMLElement);
    expect(scope.getByText(/Page 1 of/)).toBeInTheDocument();
    fireEvent.click(scope.getByText('Next ›'));
    expect(scope.getByText(/Page 2 of/)).toBeInTheDocument();
  });

  it('long chapter on phone paginates into multiple pages, Next advances by 1 page', async () => {
    const longContent = Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1} ` + 'x'.repeat(60)).join('\n\n');
    const chapters = [{ id: 'ch-long', title: 'Chapter 1', content: longContent, order: 0 }];
    localStorage.setItem(
      'dovepress-state',
      JSON.stringify({
        frontMatter: { title: 'Test Book', author: 'Test Author' },
        chapters,
        cover: null,
        series: [],
        themes: DEFAULT_THEMES.map((t) =>
          t.id === 'modern-minimal' ? { ...t, rectoChapterStarts: false } : t,
        ),
        activeThemeId: 'modern-minimal',
        books: [{ id: 'book-1', title: 'Test Book', rawText: '' }],
        activeBookId: 'book-1',
        viewMode: 'scroll',
        deviceMode: 'phone',
        activePanel: 'preview',
        rawText: '',
        isSaving: false,
        lastSaved: 0,
        setupDone: true,
      }),
    );
    const overlay = await openFullscreen();
    const scope = within(overlay as HTMLElement);
    const first = scope.getByText(/Page 1 of (\d+)/);
    const total = Number(/of (\d+)/.exec(first.textContent ?? '')?.[1]);
    expect(total).toBeGreaterThan(1);
    fireEvent.click(scope.getByText('Next ›'));
    expect(scope.getByText(/Page 2 of/)).toBeInTheDocument();
  });

  it('chapter heading renders only on the first proof page, not page 2', async () => {
    const longContent = Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1} ` + 'x'.repeat(60)).join('\n\n');
    const chapters = [{ id: 'ch-long', title: 'Chapter 1', content: longContent, order: 0 }];
    localStorage.setItem(
      'dovepress-state',
      JSON.stringify({
        frontMatter: { title: 'Test Book', author: 'Test Author' },
        chapters,
        cover: null,
        series: [],
        themes: DEFAULT_THEMES.map((t) =>
          t.id === 'modern-minimal' ? { ...t, rectoChapterStarts: false } : t,
        ),
        activeThemeId: 'modern-minimal',
        books: [{ id: 'book-1', title: 'Test Book', rawText: '' }],
        activeBookId: 'book-1',
        viewMode: 'scroll',
        deviceMode: 'phone',
        activePanel: 'preview',
        rawText: '',
        isSaving: false,
        lastSaved: 0,
        setupDone: true,
      }),
    );
    const overlay = await openFullscreen();
    const scope = within(overlay as HTMLElement);
    // Page 1 is a front-matter page: step forward until the footer shows the
    // chapter, i.e. we are on the chapter's first proof page.
    for (let i = 0; i < 10; i++) {
      const footer = scope.getByText(/Page \d+ of \d+ · /);
      if ((footer.textContent ?? '').includes('Chapter 1')) break;
      fireEvent.click(scope.getByText('Next ›'));
    }
    expect(scope.getByRole('heading', { name: 'Chapter One' })).toBeInTheDocument();
    fireEvent.click(scope.getByText('Next ›'));
    expect(scope.queryByRole('heading', { name: 'Chapter One' })).not.toBeInTheDocument();
    // Still inside Chapter 1: page 1 → page 2 of the same chapter.
    expect(scope.getByText(/Page \d+ of \d+ · Chapter 1 · /)).toBeInTheDocument();
  });
});
