import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { AppProvider } from '../dovepress/store';
import ChaptersPanel from '../dovepress/panels/ChaptersPanel';
import { DEFAULT_THEMES } from '../dovepress/themes';
import type { AppState, Chapter } from '../dovepress/types';

// F-9(e)(a): component-level test for the Polish haptic wire-up (Fix 3(a)).
// Only external boundaries are mocked: @capacitor/* as spies. Chapters are
// seeded in localStorage and the panel runs inside the real AppProvider, so
// the Tidy text button (in the chapter sheet) and the confirm modal exercise
// the real dispatch path.
// The haptic under test is hapticAction (Haptics.impact, Medium): the
// "Tidy text" button fires it once when the modal opens, and the modal's
// "Confirm Format" button fires it once more when the polish is applied.
const boundary = vi.hoisted(() => ({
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

function makeChapters(): Chapter[] {
  return [
    {
      id: 'c1',
      title: 'Chapter One',
      content: 'He said "hello" -- and waited...',
      order: 0,
    } as Chapter,
    { id: 'c2', title: 'Chapter Two', content: 'solo', order: 1 } as Chapter,
  ];
}

function makeState(chapters: Chapter[]): AppState {
  return {
    frontMatter: { title: 'Test Book', author: 'Test Author', penName: '', dedication: '', copyrightText: '', aboutAuthor: '' },
    chapters,
    cover: null,
    series: [],
    themes: DEFAULT_THEMES,
    activeThemeId: 'modern-minimal',
    books: [{ id: 'book-1', title: 'Test Book', seriesId: null, seriesPosition: null, themeOverride: null, dropCapsOverride: null, bodyFontOverride: null, headingFontOverride: null, sceneBreakOrnamentOverride: null }],
    activeBookId: 'book-1',
    viewMode: 'scroll',
    deviceMode: 'print',
    activePanel: 'chapters',
    rawText: '',
    isSaving: false,
    lastSaved: 0,
  } as AppState;
}

function impactCount(): number {
  return boundary.calls.filter((c) => c.name === 'impact').length;
}

const flushHaptics = async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

describe('ChaptersPanel Polish haptics', () => {
  beforeEach(() => {
    vi.resetModules();
    boundary.calls.length = 0;
    boundary.disk.clear();
    localStorage.clear();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(makeState(makeChapters())));
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('Tidy text fires one impact when the modal opens, and exactly one more on Confirm Format', async () => {
    await import('@capacitor/core');
    await import('@capacitor/filesystem');
    await import('@capacitor/haptics');
    render(
      <AppProvider>
        <ChaptersPanel />
      </AppProvider>,
    );
    await flushHaptics();
    expect(impactCount()).toBe(0);

    // Tidy text lives in the chapter sheet now (Step 6); the haptic fires
    // when the confirm modal opens, exactly as the old card Polish did.
    const editButtons = screen.getAllByRole('button', { name: 'Edit chapter…' });
    if (!editButtons[0]) throw new Error('Edit chapter… button missing');
    fireEvent.click(editButtons[0]);
    const tidyButton = screen.getByRole('button', { name: 'Tidy text' });
    if (!tidyButton) throw new Error('Tidy text button missing');
    fireEvent.click(tidyButton);
    await flushHaptics();
    expect(impactCount()).toBe(1);
    expect(screen.getByRole('button', { name: 'Confirm Format' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm Format' }));
    await flushHaptics();
    expect(impactCount()).toBe(2);
    expect(screen.queryByRole('button', { name: 'Confirm Format' })).toBeNull();

    // The polish itself ran through the real reducer: straight quotes are
    // curly now and the double hyphen is an em-dash. Round 30: on native the
    // book lives in the native file, not the localStorage mirror.
    await waitFor(() => {
      const raw = boundary.disk.get('dovepress_state.json');
      expect(raw).toBeTruthy();
      expect(JSON.parse(raw as string).chapters.find((c: Chapter) => c.id === 'c1')?.content).toContain('\u201c');
    }, { timeout: 5000 });
    const saved = JSON.parse(boundary.disk.get('dovepress_state.json') as string) as AppState;
    const polished = saved.chapters.find((c) => c.id === 'c1');
    expect(polished?.content).toContain('\u201c');
    expect(polished?.content).toContain('\u2014');
    expect(polished?.content).toContain('\u2026');
  });
});
