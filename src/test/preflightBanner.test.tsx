import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The real buildPdf fetches /fonts/*.ttf at runtime, which fails in jsdom
// (no server to serve the fonts). Stub only the page-counting step so the
// test exercises the REAL inspection logic and the REAL banner JSX.
// Default stub page count 251 is odd (odd-page warning) and needs more
// gutter than the seeded 18pt (gutter error), so the default report is
// 1 error + 1 warning — the exact case the count-mismatch bug broke.
// A vi.fn() (not a bare async stub) lets individual tests override the
// page count with mockResolvedValueOnce for pass/other-count scenarios.
const { buildPdfMock } = vi.hoisted(() => {
  return { buildPdfMock: vi.fn(async () => ({ pageCount: 251, blob: new Blob([]) })) };
});

vi.mock('../dovepress/export', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../dovepress/export')>();
  return {
    ...actual,
    buildPdf: buildPdfMock,
  };
});

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AppProvider } from '../dovepress/store';
import { AppContent } from '../dovepress/App';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { SAMPLE_FRONT_MATTER } from '../dovepress/sample';
import { formatPreflightErrorBannerText } from '../dovepress/preflightBannerText';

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

function seedPassState() {
  // Even page count avoids the odd-page-count warning; gutterMargin 54 is
  // always >= the threshold at every page-count bracket, so the gutter
  // error does not fire either. Net result: a clean report (0 errors, 0 warnings).
  buildPdfMock.mockResolvedValueOnce({ pageCount: 250, blob: new Blob([]) });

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
        gutterMargin: 54,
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

function seedWarningOnlyState() {
  // Leaves buildPdfMock at its default (251 pages, odd) so the odd-page
  // warning fires. gutterMargin 36 meets the threshold for 251 pages, so
  // the gutter error does not fire. Net result: 0 errors, 1 warning.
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
        gutterMargin: 36,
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

  it('shows the green "Preflight Passed" banner for a clean report', async () => {
    seedPassState();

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

    fireEvent.click(screen.getByRole('button', { name: /Run preflight check/i }));

    await waitFor(
      () => {
        if (!document.querySelector('p.bg-green-700')) throw new Error('pass banner not visible yet');
      },
      { timeout: 30_000 },
    );

    const passBanner = document.querySelector('p.bg-green-700');
    expect(passBanner).toBeTruthy();
    expect(passBanner!.textContent ?? '').toContain('Preflight Passed');
  }, 60000);

  it('shows the amber "Preflight Warnings" banner with the right count for warning-only reports', async () => {
    seedWarningOnlyState();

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

    fireEvent.click(screen.getByRole('button', { name: /Run preflight check/i }));

    await waitFor(
      () => {
        if (!document.querySelector('p.bg-amber-600')) throw new Error('warning banner not visible yet');
      },
      { timeout: 30_000 },
    );

    const warningBanner = document.querySelector('p.bg-amber-600');
    expect(warningBanner).toBeTruthy();
    const text = warningBanner!.textContent ?? '';
    expect(text).toContain('Preflight Warnings');
    expect(text).toContain('(1)');
  }, 60000);

  it('no banner state leaks the literal string "--- END ---"', async () => {
    // Pass (green).
    seedPassState();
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
    fireEvent.click(screen.getByRole('button', { name: /Run preflight check/i }));
    await waitFor(
      () => {
        if (!document.querySelector('p.bg-green-700')) throw new Error('pass banner not visible yet');
      },
      { timeout: 30_000 },
    );
    expect(document.body.textContent ?? '').not.toContain('--- END ---');
    cleanup();
    localStorage.clear();

    // Warning-only (amber).
    seedWarningOnlyState();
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
    fireEvent.click(screen.getByRole('button', { name: /Run preflight check/i }));
    await waitFor(
      () => {
        if (!document.querySelector('p.bg-amber-600')) throw new Error('warning banner not visible yet');
      },
      { timeout: 30_000 },
    );
    expect(document.body.textContent ?? '').not.toContain('--- END ---');
    cleanup();
    localStorage.clear();

    // Error + warning (red).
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
    fireEvent.click(screen.getByRole('button', { name: /Run preflight check/i }));
    await waitFor(
      () => {
        if (!document.querySelector('p.bg-red-700')) throw new Error('error banner not visible yet');
      },
      { timeout: 30_000 },
    );
    expect(document.body.textContent ?? '').not.toContain('--- END ---');
  }, 90000);

  it('gutter issue card renders three numbered steps naming the stepper, not a slider', async () => {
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

    fireEvent.click(screen.getByRole('button', { name: /Run preflight check/i }));

    await waitFor(
      () => {
        if (!document.querySelector('p.bg-red-700')) throw new Error('error banner not visible yet');
      },
      { timeout: 30_000 },
    );

    const issueItems = Array.from(document.querySelectorAll('ul > li'));
    const gutterIssue = issueItems.find((li) => (li.textContent ?? '').toLowerCase().includes('gutter'));
    expect(gutterIssue).toBeTruthy();

    const stepsList = gutterIssue!.querySelector('ol');
    expect(stepsList).toBeTruthy();

    const steps = Array.from(stepsList!.querySelectorAll('li'));
    expect(steps).toHaveLength(3);
    expect(steps[2]!.textContent ?? '').toMatch(/stepper/i);
    expect(steps[2]!.textContent ?? '').not.toMatch(/slider/i);
  }, 60000);
});

describe('formatPreflightErrorBannerText', () => {
  it.each([
    [0, 0, '✕ Preflight Errors (0 errors, 0 warnings) — Print Rejection Likely'],
    [0, 1, '✕ Preflight Errors (0 errors, 1 warning) — Print Rejection Likely'],
    [0, 2, '✕ Preflight Errors (0 errors, 2 warnings) — Print Rejection Likely'],
    [1, 0, '✕ Preflight Errors (1 error, 0 warnings) — Print Rejection Likely'],
    [1, 1, '✕ Preflight Errors (1 error, 1 warning) — Print Rejection Likely'],
    [1, 2, '✕ Preflight Errors (1 error, 2 warnings) — Print Rejection Likely'],
    [2, 0, '✕ Preflight Errors (2 errors, 0 warnings) — Print Rejection Likely'],
    [2, 1, '✕ Preflight Errors (2 errors, 1 warning) — Print Rejection Likely'],
    [2, 2, '✕ Preflight Errors (2 errors, 2 warnings) — Print Rejection Likely'],
  ])('errorCount=%i, warningCount=%i', (errorCount, warningCount, expected) => {
    expect(formatPreflightErrorBannerText(errorCount, warningCount)).toBe(expected);
  });
});