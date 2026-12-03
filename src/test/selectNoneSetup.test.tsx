/**
 * selectNoneSetup.test.tsx
 *
 * Verifies the ProjectSetup screen root also carries `app-chrome` and
 * `select-none` so that setup-screen chrome is non-selectable.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { AppProvider } from '../dovepress/store';
import { AppContent } from '../dovepress/App';

const STORAGE_KEY = 'dovepress-state';

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('ProjectSetup select-none', () => {
  it('setup screen root carries app-chrome and select-none', async () => {
    // Do NOT seed setupDone — the app should show the setup screen
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        frontMatter: { title: '', author: '' },
        chapters: [],
        cover: null,
        series: [],
        themes: [],
        activeThemeId: '',
        books: [],
        activeBookId: '',
        viewMode: 'scroll',
        deviceMode: 'print',
        activePanel: 'manuscript',
        rawText: '',
        isSaving: false,
        lastSaved: 0,
        setupDone: false,
      }),
    );
    const { container } = render(
      <AppProvider>
        <AppContent />
      </AppProvider>,
    );
    // The store loads async — wait for "Loading..." to clear first.
    await waitFor(() => {
      expect(screen.queryByText('Loading...')).not.toBeInTheDocument();
    });
    const root = container.querySelector('.app-chrome');
    expect(root).not.toBeNull();
    expect(root?.classList.contains('select-none')).toBe(true);
  });
});
