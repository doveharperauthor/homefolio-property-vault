/**
 * selectNone.test.tsx
 *
 * Verifies the workspace root carries the `select-none` Tailwind class
 * (user-select: none including the -webkit- prefix), and that the
 * ManuscriptPanel textarea and the PreviewPanel proofing page container
 * carry `select-text`.
 *
 * NOTE: jsdom does not process CSS stylesheets, so computed user-select
 * values are always "" here. We assert on class names present in the DOM
 * instead. The CSS rules in styles.css and the Tailwind utilities are
 * verified by this class-name check; actual rendering is covered by
 * browser/E2E tests.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AppProvider } from '../dovepress/store';
import { AppContent } from '../dovepress/App';
import { DEFAULT_THEMES } from '../dovepress/themes';

const STORAGE_KEY = 'dovepress-state';

function seedState(activePanel: string) {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      frontMatter: { title: 'Test Book', author: 'A. Writer' },
      chapters: [
        { id: 'c1', title: 'Chapter One', content: 'Hello world.', order: 0 },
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
      activePanel,
      rawText: '# Chapter One\n\nHello world.\n\n# Chapter Two\n\nSecond chapter text.\n',
      isSaving: false,
      lastSaved: 0,
      setupDone: true,
    }),
  );
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('select-none / select-text class placement', () => {
  it('workspace root div carries select-none', () => {
    seedState('manuscript');
    const { container } = render(
      <AppProvider>
        <AppContent />
      </AppProvider>,
    );
    const root = container.querySelector('.app-chrome');
    expect(root).not.toBeNull();
    expect(root?.classList.contains('select-none')).toBe(true);
  });

  it('ManuscriptPanel textarea carries select-text', async () => {
    seedState('manuscript');
    render(
      <AppProvider>
        <AppContent />
      </AppProvider>,
    );
    const textarea = await screen.findByPlaceholderText('Paste your manuscript here...');
    expect(textarea.classList.contains('select-text')).toBe(true);
  });

  it('PreviewPanel proofing page container carries select-text', async () => {
    // The Read tab has no inline preview (Round 23): content only renders
    // inside the fullscreen proofing overlay. Seed like the fullscreen
    // proofing tests do (book carries rawText), wait for loading to clear,
    // open the overlay, then assert the chapter text sits inside select-text.
    localStorage.clear();
    const rawText = '# Chapter One\n\nHello world.\n\n# Chapter Two\n\nSecond chapter text.\n';
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        frontMatter: { title: 'Test Book', author: 'A. Writer' },
        chapters: [
          { id: 'c1', title: 'Chapter One', content: 'Hello world.', order: 0 },
          { id: 'c2', title: 'Chapter Two', content: 'Second chapter text.', order: 1 },
        ],
        cover: null,
        series: [],
        themes: DEFAULT_THEMES,
        activeThemeId: 'modern-minimal',
        books: [{ id: 'b1', title: 'Test Book', rawText }],
        activeBookId: 'b1',
        viewMode: 'scroll',
        deviceMode: 'print',
        activePanel: 'preview',
        rawText,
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
    fireEvent.click(screen.getByRole('button', { name: /FULLSCREEN PROOFING/ }));
    const overlay = screen.getByRole('dialog', { name: 'Fullscreen proofing' });
    // Page 1 is the title page — advance to the chapter content.
    fireEvent.click(within(overlay).getByText('Next Page ›'));
    const text = within(overlay).getByText('Hello world.');
    expect(text.closest('.select-text')).not.toBeNull();
  });
});
