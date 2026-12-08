/**
 * gutterStepper.test.tsx
 *
 * Replaces gutterSlider.test.tsx now that the type="range" slider has been
 * replaced by a ◀ value ▶ stepper.
 *
 * Proves:
 * (a) Tapping the Increase/Decrease buttons changes the gutter margin by 1.
 * (b) The value clamps at 0 and 54.
 * (c) The value persists across reload (localStorage round-trip).
 * (d) Preflight reads the new value — stepping into the threshold clears
 *     the gutter-margin error.
 */
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AppProvider } from '../dovepress/store';
import { AppContent } from '../dovepress/App';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { SAMPLE_FRONT_MATTER } from '../dovepress/sample';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// Stub buildPdf so the test controls the page count exactly.
vi.mock('../dovepress/export', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../dovepress/export')>();
  return {
    ...actual,
    buildPdf: async () => ({ pageCount: 501, blob: new Blob([]) }),
  };
});

function seedState(gutterMargin: number) {
  const loremText = 'Lorem ipsum dolor sit amet. '.repeat(100);
  const chapters = Array.from({ length: 2 }, (_, i) => ({
    id: `ch-${i + 1}`,
    title: `Chapter ${i + 1}`,
    content: loremText,
    order: i,
  }));
  const rawText = chapters.map((c) => `# ${c.title}\n\n${c.content}`).join('\n\n');

  const state = {
    frontMatter: { ...SAMPLE_FRONT_MATTER, copyrightText: '© 2026 Jane Doe. All rights reserved.' },
    chapters,
    cover: null,
    themes: [
      {
        ...DEFAULT_THEMES[0]!,
        id: 'test-theme',
        name: 'Test Theme',
        gutterMargin,
      },
    ],
    activeThemeId: 'test-theme',
    series: [],
    books: [{ id: 'b1', title: 'Test Book', rawText }],
    activeBookId: 'b1',
    viewMode: 'scroll',
    deviceMode: 'print',
    // Open the Design panel so the gutter stepper is visible.
    activePanel: 'themes',
    rawText,
    isSaving: false,
    lastSaved: 0,
    setupDone: true,
  };

  localStorage.setItem('dovepress-state', JSON.stringify(state));
}

// Open the Design panel's Advanced drawer: the gutter stepper lives inside
// the "Customise this theme" collapsible, which starts collapsed, and the
// Advanced drawer inside it also starts collapsed.
async function openAdvancedDrawer() {
  const customise = await screen.findByText('Customise this theme');
  const customiseButton = customise.closest('button');
  if (customiseButton?.getAttribute('aria-expanded') === 'false') {
    fireEvent.click(customiseButton);
  }
  const drawer = await screen.findByRole('button', { name: /Advanced Print & Geometry · Heading Image/i });
  if (drawer.getAttribute('aria-expanded') === 'false') {
    fireEvent.click(drawer);
  }
  await waitFor(() => {
    expect(
      screen
        .getByRole('button', { name: /Advanced Print & Geometry · Heading Image/i })
        .getAttribute('aria-expanded'),
    ).toBe('true');
  });
}

function getGutterValueInput(): HTMLInputElement {
  return screen.getByLabelText('Gutter margin') as HTMLInputElement;
}

function getDecreaseButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Decrease gutter margin' });
}

function getIncreaseButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Increase gutter margin' });
}

async function waitForLoaded() {
  await waitFor(
    () => {
      const main = document.querySelector('main');
      if (!main || (main.textContent ?? '').includes('Loading...')) throw new Error('still loading');
    },
    { timeout: 10_000 },
  );
}

describe('Gutter stepper', () => {
  it('(a) Increase/Decrease buttons change the value by 1', async () => {
    seedState(18);

    render(
      <AppProvider>
        <AppContent />
      </AppProvider>,
    );

    await waitForLoaded();
    await openAdvancedDrawer();

    expect(getGutterValueInput().value).toBe('18');

    fireEvent.click(getIncreaseButton());
    await waitFor(() => expect(getGutterValueInput().value).toBe('19'));

    fireEvent.click(getDecreaseButton());
    fireEvent.click(getDecreaseButton());
    await waitFor(() => expect(getGutterValueInput().value).toBe('17'));
  });

  it('(b) clamps at 0 and 54', async () => {
    // Seed next to each boundary and step past it, instead of hammering
    // the button 60 times: each click re-renders the whole app in jsdom
    // and the 60-click loop exceeds the test timeout for no extra signal.
    seedState(1);

    render(
      <AppProvider>
        <AppContent />
      </AppProvider>,
    );

    await waitForLoaded();
    await openAdvancedDrawer();

    expect(getGutterValueInput().value).toBe('1');
    fireEvent.click(getDecreaseButton());
    await waitFor(() => expect(getGutterValueInput().value).toBe('0'));
    fireEvent.click(getDecreaseButton());
    await waitFor(() => expect(getGutterValueInput().value).toBe('0'));

    // Jump to the top boundary via the text field, then step past it.
    const input = getGutterValueInput();
    fireEvent.change(input, { target: { value: '53' } });
    fireEvent.blur(input);
    await waitFor(() => expect(getGutterValueInput().value).toBe('53'));
    fireEvent.click(getIncreaseButton());
    await waitFor(() => expect(getGutterValueInput().value).toBe('54'));
    fireEvent.click(getIncreaseButton());
    await waitFor(() => expect(getGutterValueInput().value).toBe('54'));
  }, 60000);

  it('(c) persists across reload', async () => {
    seedState(18);

    const { unmount } = render(
      <AppProvider>
        <AppContent />
      </AppProvider>,
    );

    await waitForLoaded();
    await openAdvancedDrawer();

    fireEvent.click(getIncreaseButton());
    fireEvent.click(getIncreaseButton());
    fireEvent.click(getIncreaseButton());
    await waitFor(() => expect(getGutterValueInput().value).toBe('21'));

    await waitFor(
      () => {
        const saved = JSON.parse(localStorage.getItem('dovepress-state') ?? '{}');
        // themes[0] is a built-in preset after load migration, not the
        // active theme — find the active theme by id.
        const active = (saved.themes ?? []).find(
          (t: { id?: string }) => t.id === saved.activeThemeId,
        );
        expect(active?.gutterMargin).toBe(21);
      },
      { timeout: 10_000 },
    );

    unmount();
    cleanup();

    render(
      <AppProvider>
        <AppContent />
      </AppProvider>,
    );

    await waitForLoaded();
    await openAdvancedDrawer();

    expect(getGutterValueInput().value).toBe('21');
  });

  it('(d) preflight reads the new value — stepping to the threshold clears the gutter error', async () => {
    // buildPdf is stubbed to return pageCount=501 → threshold = 54.
    // Seed one below the threshold so the rule fires, then step up to 54.
    seedState(53);

    render(
      <AppProvider>
        <AppContent />
      </AppProvider>,
    );

    await waitForLoaded();
    await openAdvancedDrawer();

    expect(getGutterValueInput().value).toBe('53');
    fireEvent.click(getIncreaseButton());
    await waitFor(() => expect(getGutterValueInput().value).toBe('54'));

    const exportTab = await screen.findByRole('tab', { name: /export/i }, { timeout: 10_000 })
      .catch(() => screen.findByRole('button', { name: /export/i }, { timeout: 10_000 }));
    fireEvent.click(exportTab);

    const runButton = await screen.findByRole('button', { name: /Run preflight check/i }, { timeout: 15_000 });
    fireEvent.click(runButton);

    await waitFor(
      () => {
        const banner = document.querySelector('p.bg-green-700, p.bg-amber-600, p.bg-red-700');
        if (!banner) throw new Error('preflight banner not visible yet');
      },
      { timeout: 30_000 },
    );

    const issueItems = document.querySelectorAll('ul > li');
    const gutterIssue = Array.from(issueItems).find((li) =>
      (li.textContent ?? '').toLowerCase().includes('spine gutter'),
    );
    expect(gutterIssue).toBeUndefined();

    const errorBanner = document.querySelector('p.bg-red-700');
    if (errorBanner) {
      expect((errorBanner.textContent ?? '').toLowerCase()).not.toContain('gutter');
    }
  }, 60000);
});
