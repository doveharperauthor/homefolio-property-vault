/**
 * gutterSlider.test.tsx
 *
 * Proves:
 * (a) The gutter slider max attribute is 54.
 * (b) A theme already at gutterMargin 36 stays at 36 after render (no clamping).
 * (c) The preflight gutter rule passes (no gutter-margin issue) when
 *     gutterMargin is 54 and page count is 501 (> 500 → threshold = 54).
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
    // Open the Design panel so the gutter slider is visible.
    // Panel values are 'manuscript' | 'chapters' | 'themes' | 'cover' | ... —
    // the Design tab is 'themes' ('design' matches nothing, so no panel renders).
    activePanel: 'themes',
    rawText,
    isSaving: false,
    lastSaved: 0,
    setupDone: true,
  };

  localStorage.setItem('dovepress-state', JSON.stringify(state));
}


// Open the Design panel's Advanced drawer: the gutter slider lives inside
// the "Customise this theme" collapsible, which starts collapsed, and the
// Advanced drawer inside it also starts collapsed. Mirrors the proven
// layoutHierarchy flow ("hides geometry controls behind the advanced drawer
// toggle").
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

async function findGutterSlider(): Promise<HTMLInputElement> {
  let found: HTMLInputElement | undefined;
  await waitFor(() => {
    const sliders = document.querySelectorAll<HTMLInputElement>('input[type="range"]');
    found = Array.from(sliders).find(
      (s) => s.getAttribute('min') === '0' && Number(s.getAttribute('max')) >= 54,
    );
    expect(found).toBeTruthy();
  });
  return found!;
}

describe('Gutter slider', () => {
  it('(a) slider max attribute is 54', async () => {
    seedState(18);

    render(
      <AppProvider>
        <AppContent />
      </AppProvider>,
    );

    await waitFor(
      () => {
        const main = document.querySelector('main');
        if (!main || (main.textContent ?? '').includes('Loading...')) throw new Error('still loading');
      },
      { timeout: 10_000 },
    );

    await openAdvancedDrawer();
    const gutterSlider = await findGutterSlider();
    expect(gutterSlider.getAttribute('max')).toBe('54');
  });

  it('(b) a theme already at gutterMargin 36 stays at 36 after render', async () => {
    seedState(36);

    render(
      <AppProvider>
        <AppContent />
      </AppProvider>,
    );

    await waitFor(
      () => {
        const main = document.querySelector('main');
        if (!main || (main.textContent ?? '').includes('Loading...')) throw new Error('still loading');
      },
      { timeout: 10_000 },
    );

    await openAdvancedDrawer();
    const gutterSlider = await findGutterSlider();
    // Value must remain 36 — not clamped, not rescaled.
    expect(gutterSlider.value).toBe('36');
  });
});

describe('Preflight gutter rule', () => {
  it('(c) no gutter-margin issue when gutterMargin=54 and pageCount=501', async () => {
    // buildPdf is stubbed to return pageCount=501 → threshold = 54.
    // With gutterMargin=54 the rule should NOT fire.
    seedState(54);

    render(
      <AppProvider>
        <AppContent />
      </AppProvider>,
    );

    // Navigate to Export panel.
    await waitFor(
      () => {
        const main = document.querySelector('main');
        if (!main || (main.textContent ?? '').includes('Loading...')) throw new Error('still loading');
      },
      { timeout: 10_000 },
    );

    // Click the Export tab — waited, not a silent queryByRole that can
    // no-op under parallel load (Round 24: full-suite flake, test took
    // 7.7s and the 5s findByRole for the preflight button expired).
    const exportTab = await screen.findByRole('tab', { name: /export/i }, { timeout: 10_000 })
      .catch(() => screen.findByRole('button', { name: /export/i }, { timeout: 10_000 }));
    fireEvent.click(exportTab);

    // Run preflight.
    const runButton = await screen.findByRole('button', { name: /Run preflight check/i }, { timeout: 15_000 });
    fireEvent.click(runButton);

    // Wait for the banner to appear — either pass or non-gutter warnings.
    await waitFor(
      () => {
        const banner = document.querySelector(
          'p.bg-green-700, p.bg-amber-600, p.bg-red-700',
        );
        if (!banner) throw new Error('preflight banner not visible yet');
      },
      { timeout: 30_000 },
    );

    // No issue with id 'gutter-margin' should be rendered.
    // The issue list items contain the title text.
    const issueItems = document.querySelectorAll('ul > li');
    const gutterIssue = Array.from(issueItems).find((li) =>
      (li.textContent ?? '').toLowerCase().includes('spine gutter'),
    );
    expect(gutterIssue).toBeUndefined();

    // Specifically: no red banner referencing gutter.
    const errorBanner = document.querySelector('p.bg-red-700');
    if (errorBanner) {
      // If there is an error banner it must not be about the gutter.
      expect((errorBanner.textContent ?? '').toLowerCase()).not.toContain('gutter');
    }
  }, 60000);
});
