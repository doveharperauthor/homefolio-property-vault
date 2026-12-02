import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { AppProvider } from '../dovepress/store';
import { AppContent } from '../dovepress/App';
import { DEFAULT_THEMES } from '../dovepress/themes';

function seed(viewMode: 'spread' | 'scroll') {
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
      deviceMode: 'print',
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

  it('spread mode: Next advances by 2, Previous returns by 2', async () => {
    seed('spread');
    const overlay = await openFullscreen();
    const scope = within(overlay as HTMLElement);
    expect(scope.getByText(/ITEM 1 OF/)).toBeInTheDocument();
    fireEvent.click(scope.getByText('Next ›'));
    expect(scope.getByText(/ITEM 3 OF/)).toBeInTheDocument();
    fireEvent.click(scope.getByText('‹ Previous'));
    expect(scope.getByText(/ITEM 1 OF/)).toBeInTheDocument();
  });

  it('spread mode: Next disables at the last pair', async () => {
    seed('spread');
    const overlay = await openFullscreen();
    const scope = within(overlay as HTMLElement);
    const next = scope.getByText('Next ›') as HTMLButtonElement;
    for (let i = 0; i < 6 && !next.disabled; i++) {
      fireEvent.click(next);
    }
    expect(next).toBeDisabled();
  });

  it('exposes fullscreen-page-nav with bordered buttons', async () => {
    seed('spread');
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
    expect(scope.getByText(/ITEM 1 OF/)).toBeInTheDocument();
    fireEvent.click(scope.getByText('Next ›'));
    expect(scope.getByText(/ITEM 2 OF/)).toBeInTheDocument();
  });
});
