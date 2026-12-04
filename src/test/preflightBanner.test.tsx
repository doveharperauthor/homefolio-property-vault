import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The real buildPdf fetches /fonts/*.ttf at runtime, which fails in jsdom
// (no server to serve the fonts). Stub only the page-counting step so the
// test exercises the REAL inspection logic and the REAL banner JSX:
// the stubbed page count 251 is odd (odd-page warning) and needs more
// gutter than the seeded 18pt (gutter error), so the report is 1 error +
// 1 warning — the exact case the count-mismatch bug broke.
vi.mock('../dovepress/export', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../dovepress/export')>();
  return {
    ...actual,
    buildPdf: async () => ({ pageCount: 251, blob: new Blob([]) }),
  };
});

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AppProvider } from '../dovepress/store';
import { AppContent } from '../dovepress/App';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { SAMPLE_FRONT_MATTER } from '../dovepress/sample';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function seedState() {
  // gutterMargin 18 triggers the gutter-margin error.
  // We add several chapters with enough text so buildPdf produces pages,
  // which may also trip the odd-page-count warning depending on content length.
  const loremText = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(200);
  const chapters = Array.from({ length: 4 }, (_, i) => ({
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
        gutterMargin: 18,
      },
    ],
    activeThemeId: 'test-theme',
    series: [],
    books: [{ id: 'b1', title: 'Test Book', rawText }],
    activeBookId: 'b1',
    viewMode: 'scroll',
    deviceMode: 'print',
    activePanel: 'export',
    rawText,
    isSaving: false,
    lastSaved: 0,
    setupDone: true,
  };

  localStorage.setItem('dovepress-state', JSON.stringify(state));
}

describe('Preflight banner', () => {
  it('singular forms appear for 1 error and 1 warning (gutter=18, 251 pages)', async () => {
    // The mock returns pageCount=251 (odd-page warning) and gutterMargin=18
    // triggers the gutter error — so we get exactly 1 error + 1 warning.
    // The banner must read "1 error" and "1 warning" (not "1 errors"/"1 warnings").
    seedState();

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

    const runButton = screen.getByRole('button', { name: /Run preflight check/i });
    fireEvent.click(runButton);

    await waitFor(
      () => {
        const banner = document.querySelector('p.bg-red-700');
        if (!banner) throw new Error('error banner not visible yet');
      },
      { timeout: 30_000 },
    );

    const errorBanner = document.querySelector('p.bg-red-700');
    expect(errorBanner).toBeTruthy();
    const text = errorBanner!.textContent ?? '';
    // Must use singular "1 error" not "1 errors"
    expect(text).toMatch(/1 error[^s]/);
    // Must use singular "1 warning" not "1 warnings"
    expect(text).toMatch(/1 warning[^s]/);
  }, 60000);

  it('rendered issue list length matches the counts shown in the banner', async () => {
    seedState();

    render(
      <AppProvider>
        <AppContent />
      </AppProvider>,
    );

    // Wait for the app to finish loading.
    await waitFor(
      () => {
        const main = document.querySelector('main');
        if (!main || (main.textContent ?? '').includes('Loading...')) throw new Error('still loading');
      },
      { timeout: 10_000 },
    );

    // Click "Run preflight check".
    const runButton = screen.getByRole('button', { name: /Run preflight check/i });
    fireEvent.click(runButton);

    // Wait for the preflight banner to appear (it shows error/warning text).
    await waitFor(
      () => {
        const banner = document.querySelector('p.bg-red-700, p.bg-amber-600');
        if (!banner) throw new Error('preflight banner not visible yet');
      },
      { timeout: 30_000 },
    );

    // Extract the counts displayed in the banner.
    const errorBanner = document.querySelector('p.bg-red-700');
    const warningBanner = document.querySelector('p.bg-amber-600');

    let bannerTotal: number;

    if (errorBanner) {
      // Banner text is like: "✕ Preflight Errors (2 errors, 1 warning) — Print Rejection Likely"
      // or singular: "✕ Preflight Errors (1 error, 1 warning) — Print Rejection Likely"
      const text = errorBanner.textContent ?? '';
      const errorMatch = text.match(/(\d+)\s*error/);
      const warningMatch = text.match(/(\d+)\s*warning/);
      const errorCount = errorMatch ? Number(errorMatch[1]) : 0;
      const warningCount = warningMatch ? Number(warningMatch[1]) : 0;
      bannerTotal = errorCount + warningCount;
    } else if (warningBanner) {
      // Banner text is like: "! Preflight Warnings (3)"
      const text = warningBanner.textContent ?? '';
      const countMatch = text.match(/\((\d+)\)/);
      bannerTotal = countMatch ? Number(countMatch[1]) : 0;
    } else {
      throw new Error('No error or warning banner found');
    }

    // The details should be auto-opened (status !== 'pass').
    // Count the rendered <li> issue cards.
    const issueList = document.querySelectorAll('ul > li');
    const renderedCount = issueList.length;

    // The core property: banner counts must match rendered issue list length.
    expect(bannerTotal).toBeGreaterThan(0);
    expect(renderedCount).toBe(bannerTotal);
  }, 60000);
});
