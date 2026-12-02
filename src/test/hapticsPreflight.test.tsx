import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AppProvider } from '../dovepress/store';
import OutputPanel from '../dovepress/panels/OutputPanel';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { SAMPLE_MANUSCRIPT, SAMPLE_FRONT_MATTER } from '../dovepress/sample';
import { detectChapters } from '../dovepress/chapterDetector';
import type { AppState } from '../dovepress/types';

// F-9(e)(d): component-level test for the preflight haptic branches (Fix
// 3(d)). The real "Run preflight check" button is clicked, the real buildPdf
// runs, and the real runPreflightInspection decides the status — only the
// external boundaries are mocked: @capacitor/* as spies and global fetch
// (buildPdf fetches /fonts/*.ttf at runtime; served from disk as the export
// tests do). Matrix, all with the full sample manuscript:
//   * error   — active theme gutter 0 (< 27pt threshold for any page count),
//               no copyright: hapticError exactly once, no warning.
//   * warning — active theme gutter 54, no copyright: the missing-copyright
//               warning is the only issue (26 even pages): hapticWarning
//               exactly once, no error.
//   * pass    — active theme gutter 54, copyright set: 26 even pages, no
//               issues: no haptic at all. (Page counts probed live 2026-11-23:
//               full sample + modern-minimal/gutter 54 = 26 pages; the same
//               manuscript with the verify-theme at gutter 54 = 21.)
const boundary = vi.hoisted(() => ({
  quotaFails: false,
  calls: [] as Array<{ name: string; arg: unknown }>,
  disk: new Map<string, string>(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true },
}));

vi.mock('@capacitor/filesystem', () => ({
  Filesystem: {
    readFile: (opts: { path: string }): Promise<{ data: string }> => {
      const raw = boundary.disk.get(opts.path);
      if (raw === undefined) {
        return Promise.reject(new Error(`File does not exist: ${opts.path}`));
      }
      return Promise.resolve({ data: raw });
    },
    writeFile: (opts: { path: string; data: string }): Promise<void> => {
      boundary.disk.set(opts.path, opts.data);
      return Promise.resolve();
    },
  },
  Directory: { Documents: 'DOCUMENTS' },
  Encoding: { UTF8: 'UTF8' },
}));

vi.mock('@capacitor/haptics', () => {
  const record = (name: string) => (arg: unknown) => {
    boundary.calls.push({ name, arg });
    return Promise.resolve();
  };
  return {
    Haptics: {
      impact: record('impact'),
      selectionChanged: record('selectionChanged'),
      notification: record('notification'),
    },
    ImpactStyle: { Light: 'LIGHT', Medium: 'MEDIUM', Heavy: 'HEAVY' },
    NotificationType: { Success: 'SUCCESS', Warning: 'WARNING', Error: 'ERROR' },
  };
});

const STORAGE_KEY = 'dovepress-state';
const FONTS_DIR = join(process.cwd(), 'public', 'fonts');

function makeState(gutterMargin: number, copyrightText: string): AppState {
  const themes = DEFAULT_THEMES.map((t) =>
    t.id === 'modern-minimal' ? { ...t, gutterMargin } : t,
  );
  return {
    frontMatter: { ...SAMPLE_FRONT_MATTER, copyrightText },
    chapters: detectChapters(SAMPLE_MANUSCRIPT),
    cover: null,
    series: [],
    themes,
    activeThemeId: 'modern-minimal',
    books: [],
    activeBookId: 'default-book',
    viewMode: 'scroll',
    deviceMode: 'print',
    activePanel: 'export',
    rawText: SAMPLE_MANUSCRIPT,
    isSaving: false,
    lastSaved: 0,
  } as unknown as AppState;
}

function notificationCount(type: string): number {
  return boundary.calls.filter(
    (c) => c.name === 'notification' && (c.arg as { type?: string }).type === type,
  ).length;
}

describe('OutputPanel preflight haptic branches', () => {
  beforeAll(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const file = url.replace('/fonts/', '');
        const buf = readFileSync(join(FONTS_DIR, file));
        return new Response(buf as unknown as BodyInit, { status: 200 });
      }),
    );
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    vi.resetModules();
    boundary.quotaFails = false;
    boundary.calls.length = 0;
    boundary.disk.clear();
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  async function renderWithState(gutterMargin: number, copyrightText: string) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(makeState(gutterMargin, copyrightText)));
    await import('@capacitor/core');
    await import('@capacitor/filesystem');
    await import('@capacitor/haptics');
    render(
      <AppProvider>
        <OutputPanel />
      </AppProvider>,
    );
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Run preflight check' }));
  }

  it('error status: one error haptic, no warning haptic', async () => {
    await renderWithState(0, '');
    await waitFor(() => expect(notificationCount('ERROR')).toBe(1), { timeout: 15000 });
    expect(notificationCount('WARNING')).toBe(0);
  });

  it('warning status: one warning haptic, no error haptic', async () => {
    await renderWithState(54, '');
    await waitFor(() => expect(notificationCount('WARNING')).toBe(1), { timeout: 15000 });
    expect(notificationCount('ERROR')).toBe(0);
  });

  it('pass status: no haptic at all', async () => {
    // Gutter 54 is the app default. The sample now carries one added
    // Epilogue paragraph (Push 4 fix round 2) that flips the full sample's
    // page count to even at gutter 54, so the odd-page-count rule does not
    // fire here.
    await renderWithState(54, SAMPLE_FRONT_MATTER.copyrightText);
    // The pass banner renders once the async preflight has finished; wait
    // for it so the silence assertion below is not a race.
    await waitFor(() => expect(screen.getByText(/Preflight Passed/)).toBeTruthy(), { timeout: 15000 });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(notificationCount('ERROR')).toBe(0);
    expect(notificationCount('WARNING')).toBe(0);
  });
});
