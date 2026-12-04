import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { AppProvider } from '../dovepress/store';
import { AppContent } from '../dovepress/App';
import { DEFAULT_THEMES } from '../dovepress/themes';

function seed(activePanel: string) {
  const chapters = [
    {
      id: 'ch-1',
      title: 'Chapter One',
      content: 'The harbor bells rang at dawn.',
      order: 0,
    },
  ];
  localStorage.setItem(
    'dovepress-state',
    JSON.stringify({
      frontMatter: { title: 'Test Book', author: 'Test Author' },
      chapters,
      cover: null,
      series: [],
      themes: DEFAULT_THEMES,
      activeThemeId: 'modern-minimal',
      books: [{ id: 'book-1', title: 'Test Book', rawText: '' }],
      activeBookId: 'book-1',
      viewMode: 'scroll',
      deviceMode: 'phone',
      activePanel,
      rawText: 'The harbor bells rang at dawn.',
      isSaving: false,
      lastSaved: 0,
      setupDone: true,
    }),
  );
}

async function mount(activePanel: string) {
  seed(activePanel);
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
}

// A text field is iOS-zoom-safe when its class sets 16px or larger, or sets
// no text size at all (inherits the 16px+ panel base). Anything smaller
// (text-xs / text-sm / text-[13px] / text-[14px] / text-[15px]) fails.
function assertFieldsSixteenPx(root: HTMLElement) {
  const fields = Array.from(root.querySelectorAll('input, textarea, select')) as HTMLElement[];
  expect(fields.length).toBeGreaterThan(0);
  for (const field of fields) {
    const cls = field.className ?? '';
    const bad = /(?:^|\s)(text-xs|text-sm|text-\[(?:\d|1[0-5])(?:\.\d+)?px\])(?:\s|$)/.test(cls);
    expect(bad, `${field.tagName} class "${cls}" is under 16px`).toBe(false);
  }
}

describe('iPhone ergonomics — Phase 4', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('nav renders exactly 5 tabs in one non-wrapping grid row, each 44px tall', async () => {
    await mount('manuscript');
    const nav = document.querySelector('nav');
    expect(nav).not.toBeNull();
    expect(nav!.className).toMatch(/grid-cols-5/);
    expect(nav!.className).not.toMatch(/flex-wrap/);
    const buttons = Array.from(nav!.querySelectorAll('button'));
    expect(buttons.length).toBe(5);
    for (const b of buttons) {
      expect(b.className).toContain('min-h-[44px]');
    }
  });

  it('manuscript panel text fields are all 16px or larger', async () => {
    await mount('manuscript');
    assertFieldsSixteenPx(document.body);
  });

  it('preview page-jump select is 16px', async () => {
    await mount('preview');
    // The page-jump select lives in the fullscreen Options sheet now (Round 23 Phase 4).
    fireEvent.click(screen.getByRole('button', { name: /open fullscreen proofing/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Proofing options' }));
    const select = document.querySelector('select');
    expect(select).not.toBeNull();
    expect(select!.className).toContain('text-[16px]');
  });

  it('chapter sheet Move buttons are 44px tall', async () => {
    await mount('chapters');
    // The card itself is a button containing "Edit chapter…" text; the sheet
    // opener is the standalone button with exactly that label.
    const opener = screen.getByRole('button', { name: 'Edit chapter…' });
    fireEvent.click(opener);
    const moveUp = screen.getByRole('button', { name: 'Move up' });
    const moveDown = screen.getByRole('button', { name: 'Move down' });
    expect(moveUp.className).toContain('min-h-[44px]');
    expect(moveDown.className).toContain('min-h-[44px]');
  });
});
