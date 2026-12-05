/**
 * readTabExportVisibility.test.tsx (Round 25, fix H — coordinator rewrite)
 *
 * Sonnet's draft rendered PreviewPanel/OutputPanel bare with named imports;
 * both are default exports that need AppProvider + seeded state, so this
 * drives the real app instead: Read tab must show no export buttons,
 * Export tab must still show all of them.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AppProvider } from '../dovepress/store';
import { AppContent } from '../dovepress/App';
import { DEFAULT_THEMES } from '../dovepress/themes';

const STORAGE_KEY = 'dovepress-state';

function seedState() {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      frontMatter: { title: 'Test Book', author: 'A. Writer' },
      chapters: [
        { id: 'c1', title: 'Chapter One', content: 'Hello world.', order: 0 },
      ],
      cover: null,
      series: [],
      themes: DEFAULT_THEMES,
      activeThemeId: 'modern-minimal',
      books: [{ id: 'b1', title: 'Test Book', rawText: '# Chapter One\n\nHello world.\n' }],
      activeBookId: 'b1',
      viewMode: 'scroll',
      deviceMode: 'print',
      activePanel: 'manuscript',
      rawText: '# Chapter One\n\nHello world.\n',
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

beforeEach(() => {
  localStorage.clear();
  seedState();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('export controls live only in the Export tab (fix H)', () => {
  it('Read tab has no export buttons', async () => {
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: 'Read' }));
    // Wait for the Read panel to finish loading before asserting absence.
    // (10s timeout: in a full-suite run the panel can take longer than the
    // 1s findBy default to render.)
    await screen.findByRole('button', { name: /FULLSCREEN PROOFING/ }, { timeout: 10000 });
    expect(screen.queryByText(/Export EPUB/)).toBeNull();
    expect(screen.queryByText(/Export PDF/)).toBeNull();
  });

  it('Export tab still has its export controls', async () => {
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect(await screen.findByText(/Export EPUB/)).toBeTruthy();
    expect(await screen.findByText(/Export PDF/)).toBeTruthy();
  });
});
