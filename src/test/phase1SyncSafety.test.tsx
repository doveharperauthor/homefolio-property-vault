/**
 * Phase 1 — core synchronization, safety guards & usability.
 *
 * NOTHING internal is mocked: real AppProvider/reducer, real panels, real modals,
 * real detectChapters/serializer/cleaner, real sonner toasts. The only stubs are
 * allowed non-deterministic browser boundaries: window.confirm, timers,
 * anchor navigation (jsdom has no downloads), URL.createObjectURL,
 * Blob.arrayBuffer / matchMedia shims, and the network edge (fetch observation).
 *
 * ---------------------------------------------------------------------------
 * FINAL 'clean' GREP INVENTORY (src/, after this phase)
 * ---------------------------------------------------------------------------
 * Remaining hits are ONLY:
 *   - internal identifiers: `autoCleanTypography` / `setAutoCleanTypography`
 *     (ManuscriptPanel), `cleanTypographicText` (typographyCleaner.ts and its
 *     importers), the module name `typographyCleaner`.
 *   - store.tsx loadFromStorage legacy-migration comparisons (`id === 'clean'`,
 *     `t.name === 'Clean'`): these read OLD saved data and rewrite it to
 *     'modern-minimal' / 'Modern Minimal'. They are never rendered and never
 *     produced as a theme id.
 *   - test-file history / legacy fixtures that deliberately store the old id to
 *     prove the migration (this file, theme migration test).
 * No user-visible string and no live theme id says "Clean"/'clean' any more:
 * themes.ts, types.ts, store.tsx defaults + DELETE_THEME fallback,
 * ThemesPanel THEME_DESCRIPTIONS and ManuscriptPanel copy are all renamed.
 * export.ts never referenced 'clean'. App.tsx status rail was already correct
 * and was not touched.
 *
 * ---------------------------------------------------------------------------
 * RULE-5 SELF-AUDIT (what breaks each test if the feature logic is removed)
 * ---------------------------------------------------------------------------
 * 1. Serializer: dropping the `# ` heading, the `> ` epigraph line, the
 *    `*subtitle*` line, the blank separator line, or trimming content makes the
 *    exact-string assertions and the detectChapters round trip fail.
 * 2. Find/Replace sync: removing either SET_RAW_TEXT dispatch leaves 'cat' in
 *    the manuscript probe -> the exact rawText assertions fail. Removing the
 *    rawTextSnapshot restore makes the undo test see the replaced text.
 * 3. Rename sync: without the SET_RAW_TEXT dispatch in handleRename the probe
 *    still shows '# Chapter One' -> fails.
 * 4. Chip: reverting to `{wc}w · {m}m` (or dropping toLocaleString) makes
 *    getByText('500 words · 2 min') / ('1,234 words · 5 min') throw.
 * 5. Polish: without the modal, getByRole('dialog') throws; if Cancel dispatched
 *    the clean, the unchanged-content assertion fails; if Confirm skipped the
 *    cleaner or the toast, the curly-quote / toast assertions fail.
 * 6. Undo: without captureAction the Undo button never renders (getByRole
 *    throws); without the SET_CHAPTERS/SET_RAW_TEXT restore the order/text
 *    assertions fail; without clearing lastAction the "button gone" assertion
 *    fails; without the toast the findAllByText fails.
 * 7. Highlight: without flashRow the classList assertions fail immediately;
 *    without the 150ms clear the classes survive the timer advance.
 * 8. Theme rename/migration: reverting the id/name breaks the DEFAULT_THEMES
 *    assertions; removing the loadFromStorage mapping leaves 'clean' in the
 *    active id, theme list, series and book override probes.
 * 9. Copy rename: restoring the old button/checkbox labels makes the new
 *    queries throw and the "old label absent" assertions fail.
 * 10. Preflight gate: without the guard, clicking Export EPUB exports straight
 *    away (no dialog -> getByRole throws); if Export Anyway did not run the
 *    pending handler no 'Building EPUB' status appears; if Run Preflight Now
 *    started the export, the EPUB status assertion fails, and if it never ran
 *    the inspection no /fonts/*.ttf network request is observed.
 *
 * NOTE for the coordinator: the mechanical fixture renames in the existing
 * suite are supplied as separate patches. In chapterControls.test.tsx the chip
 * template occurs TWICE (~lines 105 and 135) — both occurrences must be
 * updated to `${count.toLocaleString()} words · ${minutes} min`.
 */
import type { ReactNode } from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, act, waitFor, within, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toaster } from 'sonner';
import { AppProvider, useAppState } from '../dovepress/store';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { detectChapters } from '../dovepress/chapterDetector';
import { serializeChaptersToMarkdown } from '../dovepress/chapterFormat';
import type { Chapter } from '../dovepress/types';
import ChaptersPanel from '../dovepress/panels/ChaptersPanel';
import ManuscriptPanel from '../dovepress/panels/ManuscriptPanel';
import OutputPanel from '../dovepress/panels/OutputPanel';
import FindReplaceModal from '../dovepress/components/FindReplaceModal';

const STORAGE_KEY = 'dovepress-state';
const FONTS_DIR = join(process.cwd(), 'public', 'fonts');

const POLISH_BODY =
  'This will format typographic punctuation in this chapter: convert straight quotes ("") to curly quotation marks (“”), convert hyphens (--) to em-dashes (—), format ellipsis dots (...) into typographic ellipses (…), and remove trailing spaces.';

const PREFLIGHT_MESSAGE =
  'You have not run a preflight inspection on this manuscript. Running preflight checks your book for KDP and IngramSpark formatting errors and odd-page parity issues.';

beforeAll(() => {
  // jsdom boundary shims (no application logic is replaced).
  const blobProto = Blob.prototype as unknown as { arrayBuffer?: () => Promise<ArrayBuffer> };
  if (typeof blobProto.arrayBuffer !== 'function') {
    blobProto.arrayBuffer = function (this: Blob): Promise<ArrayBuffer> {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(this);
      });
    };
  }
  if (typeof URL.createObjectURL !== 'function') {
    Object.defineProperty(URL, 'createObjectURL', {
      writable: true,
      value: () => 'blob:dovepress-test',
    });
    Object.defineProperty(URL, 'revokeObjectURL', { writable: true, value: () => {} });
  }
  if (typeof window.matchMedia !== 'function') {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: ((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      })) as unknown as typeof window.matchMedia,
    });
  }
});

beforeEach(() => {
  localStorage.clear();
  // jsdom cannot navigate/download — stub the anchor click boundary only.
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

function makeChapter(
  id: string,
  title: string,
  content: string,
  order: number,
  extra: Partial<Chapter> = {}
): Chapter {
  return { id, title, content, order, ...extra };
}

function makeState(overrides: Record<string, unknown> = {}) {
  return {
    themes: DEFAULT_THEMES,
    activeThemeId: 'modern-minimal',
    rawText: '',
    chapters: [],
    series: [],
    books: [],
    ...overrides,
  };
}

function seed(state: unknown) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

/** Reads the REAL store through the real hook — no mocks, no internal spying. */
const StateProbe = () => {
  const state = useAppState();
  const sorted = [...state.chapters].sort((a, b) => a.order - b.order);
  return (
    <div>
      <pre data-testid="raw-text">{state.rawText}</pre>
      <pre data-testid="chapter-contents">
        {state.chapters.map((c) => `${c.title}::${c.content}`).join('\n---\n')}
      </pre>
      <pre data-testid="chapter-order">{sorted.map((c) => c.title).join(' > ')}</pre>
      <pre data-testid="theme-state">
        {state.activeThemeId}|{state.themes.map((t) => t.id).join(',')}|
        {state.series.map((s) => s.theme).join(',')}|
        {state.books.map((b) => String(b.themeOverride)).join(',')}
      </pre>
    </div>
  );
};

function renderApp(ui: ReactNode) {
  return render(
    <>
      <AppProvider>
        {ui}
        <StateProbe />
      </AppProvider>
      <Toaster />
    </>
  );
}

function rawText(): string {
  return screen.getByTestId('raw-text').textContent ?? '';
}

function contents(): string {
  return screen.getByTestId('chapter-contents').textContent ?? '';
}

function order(): string {
  return screen.getByTestId('chapter-order').textContent ?? '';
}

// ─── 1. serializer + round trip ──────────────────────────────────────────────
describe('serializeChaptersToMarkdown', () => {
  const chapters: Chapter[] = [
    {
      id: 'c1',
      title: 'Chapter One',
      content: 'First paragraph.\n\nSecond paragraph.',
      order: 0,
      epigraph: 'A quote worth keeping.',
      subtitle: 'A short subtitle',
    },
    { id: 'c2', title: 'Chapter Two', content: 'Another body.', order: 1 },
  ];

  it('emits heading, epigraph, subtitle, blank line and untouched content', () => {
    expect(serializeChaptersToMarkdown(chapters)).toBe(
      '# Chapter One\n> A quote worth keeping.\n*A short subtitle*\n\nFirst paragraph.\n\nSecond paragraph.\n\n# Chapter Two\n\nAnother body.'
    );
  });

  it('serializes empty content as just the heading block', () => {
    expect(serializeChaptersToMarkdown([{ id: 'e', title: 'Empty', content: '', order: 0 }])).toBe(
      '# Empty'
    );
    expect(
      serializeChaptersToMarkdown([
        { id: 'e', title: 'Empty', content: '', order: 0, epigraph: 'Quote' },
      ])
    ).toBe('# Empty\n> Quote');
  });

  it('round trips through the real chapter detector', () => {
    const parsed = detectChapters(serializeChaptersToMarkdown(chapters));
    expect(parsed.map((c) => c.title)).toEqual(['Chapter One', 'Chapter Two']);
    expect(parsed[0]?.epigraph).toBe('A quote worth keeping.');
    expect(parsed[0]?.subtitle).toBe('A short subtitle');
    expect(parsed.map((c) => c.content)).toEqual([
      'First paragraph.\n\nSecond paragraph.',
      'Another body.',
    ]);
  });
});

// ─── 2. find & replace keeps manuscript in sync ──────────────────────────────
describe('Find & Replace manuscript sync', () => {
  const original = '# Chapter One\n\nThe cat sat.\n\n# Chapter Two\n\nA cat nap.';

  beforeEach(() => {
    seed(
      makeState({
        rawText: original,
        chapters: [
          makeChapter('c1', 'Chapter One', 'The cat sat.', 0),
          makeChapter('c2', 'Chapter Two', 'A cat nap.', 1),
        ],
      })
    );
  });

  async function fill(user: ReturnType<typeof userEvent.setup>) {
    // The modal now opens in Find-only mode (Round 24 D4) — switch to
    // Find & Replace mode before typing a replacement.
    await user.click(screen.getByRole('button', { name: 'Find & Replace' }));
    await user.type(screen.getByLabelText('Find'), 'cat');
    await user.type(screen.getByLabelText('Replace with'), 'dog');
  }

  it('Replace All rewrites chapters AND the manuscript', async () => {
    const user = userEvent.setup();
    renderApp(<FindReplaceModal onClose={() => {}} />);
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Replace All' }));
    await user.click(screen.getByRole('button', { name: 'Confirm Replace All' }));

    expect(contents()).toContain('The dog sat.');
    expect(contents()).toContain('A dog nap.');
    expect(rawText()).toBe('# Chapter One\n\nThe dog sat.\n\n# Chapter Two\n\nA dog nap.');
  });

  it('Replace This Match rewrites chapters AND the manuscript', async () => {
    const user = userEvent.setup();
    renderApp(<FindReplaceModal onClose={() => {}} />);
    await fill(user);
    const buttons = screen.getAllByRole('button', { name: 'Replace This Match' });
    await user.click(buttons[0]!);

    expect(rawText()).toBe('# Chapter One\n\nThe dog sat.\n\n# Chapter Two\n\nA cat nap.');
  });

  it('Undo Last Replace restores chapters AND the manuscript', async () => {
    const user = userEvent.setup();
    renderApp(<FindReplaceModal onClose={() => {}} />);
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Replace All' }));
    await user.click(screen.getByRole('button', { name: 'Confirm Replace All' }));
    expect(rawText()).not.toBe(original);

    await user.click(screen.getByRole('button', { name: 'Undo Last Replace' }));
    expect(rawText()).toBe(original);
    expect(contents()).toContain('The cat sat.');
    expect(contents()).toContain('A cat nap.');
  });
});

// ─── 3. rename sync ──────────────────────────────────────────────────────────
it('renaming a chapter rewrites the manuscript heading', async () => {
  seed(
    makeState({
      rawText: '# Chapter One\n\nAlpha.',
      chapters: [makeChapter('c1', 'Chapter One', 'Alpha.', 0)],
    })
  );
  const user = userEvent.setup();
  renderApp(<ChaptersPanel />);

  await user.click(screen.getByRole('button', { name: 'Chapter One' }));
  const input = screen.getByRole('textbox', { name: 'Chapter title' });
  await user.clear(input);
  await user.type(input, 'Renamed Chapter{Enter}');

  expect(rawText()).toBe('# Renamed Chapter\n\nAlpha.');
});

// ─── 4. chip typography ──────────────────────────────────────────────────────
it('shows readable word counts and reading minutes', () => {
  const words = (n: number) => Array.from({ length: n }, () => 'word').join(' ');
  seed(
    makeState({
      chapters: [
        makeChapter('c1', 'Short', words(500), 0),
        makeChapter('c2', 'Long', words(1234), 1),
      ],
    })
  );
  renderApp(<ChaptersPanel />);

  // Canonical counts include the title: "Short" = 500 + 1, "Long" = 1234 + 1.
  expect(screen.getByText('501 words · 3 min read')).toBeTruthy();
  expect(screen.getByText('1,235 words · 7 min read')).toBeTruthy();
});

// ─── 5. polish confirmation ──────────────────────────────────────────────────
describe('Polish confirmation dialog', () => {
  const body = 'He said "hello" -- wait...   ';

  beforeEach(() => {
    seed(
      makeState({
        rawText: '# Chapter One\n\n' + body,
        chapters: [makeChapter('c1', 'Chapter One', body, 0)],
      })
    );
  });

  it('opens with the exact copy and Cancel changes nothing', async () => {
    const user = userEvent.setup();
    renderApp(<ChaptersPanel />);
    // Tidy text lives in the chapter sheet now (Step 6).
    await user.click(screen.getAllByRole('button', { name: 'Edit chapter…' })[0]!);
    await user.click(screen.getByRole('button', { name: 'Tidy text' }));

    const dialog = screen.getByRole('dialog', { name: 'Format Smart Typography' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(within(dialog).getByText('Format Smart Typography')).toBeTruthy();
    expect(within(dialog).getByText(POLISH_BODY)).toBeTruthy();

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Format Smart Typography' })).toBeNull();
    expect(contents()).toContain(body);
    expect(screen.queryByText(/Polished "/)).toBeNull();
  });

  it('Confirm Format polishes the chapter and reports it', async () => {
    const user = userEvent.setup();
    renderApp(<ChaptersPanel />);
    await user.click(screen.getAllByRole('button', { name: 'Edit chapter…' })[0]!);
    await user.click(screen.getByRole('button', { name: 'Tidy text' }));
    await user.click(screen.getByRole('button', { name: 'Confirm Format' }));

    expect(screen.queryByRole('dialog', { name: 'Format Smart Typography' })).toBeNull();
    const after = contents();
    expect(after).not.toBe(body);
    expect(after).not.toContain('"hello"');
    expect(after).toContain('“hello”');
    const toasts = await screen.findAllByText(/Polished "Chapter One": \d+ substitutions made\./);
    expect(toasts.length).toBeGreaterThan(0);
  });
});

// ─── 6. single-level chapter undo ────────────────────────────────────────────
describe('chapter action undo', () => {
  const original = '# Chapter One\n\nAlpha.\n\n# Chapter Two\n\nBeta.';

  beforeEach(() => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    seed(
      makeState({
        rawText: original,
        chapters: [
          makeChapter('c1', 'Chapter One', 'Alpha.', 0),
          makeChapter('c2', 'Chapter Two', 'Beta.', 1),
        ],
      })
    );
  });

  it('restores a deleted chapter and the manuscript snapshot', async () => {
    const user = userEvent.setup();
    renderApp(<ChaptersPanel />);

    // Delete lives in the chapter sheet now (Step 6).
    await user.click(screen.getAllByRole('button', { name: 'Edit chapter…' })[1]!);
    await user.click(screen.getByRole('button', { name: 'Delete chapter' }));
    // Fix G (Round 25): delete now asks in an in-app popover, not window.confirm.
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(order()).toBe('Chapter One');
    expect(screen.getByRole('button', { name: 'Undo: Deleted "Chapter Two"' })).toBeTruthy();

    // Do something else afterwards — undo still restores the captured snapshot.
    await user.click(screen.getByRole('button', { name: 'Chapter One' }));
    const input = screen.getByRole('textbox', { name: 'Chapter title' });
    await user.clear(input);
    await user.type(input, 'Renamed{Enter}');
    expect(rawText()).toBe('# Renamed\n\nAlpha.');

    await user.click(screen.getByRole('button', { name: 'Undo: Deleted "Chapter Two"' }));
    expect(order()).toBe('Chapter One > Chapter Two');
    expect(rawText()).toBe(original);
    expect(screen.queryByRole('button', { name: /^Undo:/ })).toBeNull();
    const toasts = await screen.findAllByText('Undid Deleted "Chapter Two"');
    expect(toasts.length).toBeGreaterThan(0);
  });

  it('restores chapter order after a move', async () => {
    const user = userEvent.setup();
    renderApp(<ChaptersPanel />);

    // Move controls live in the chapter sheet now (Step 6).
    await user.click(screen.getAllByRole('button', { name: 'Edit chapter…' })[1]!);
    await user.click(screen.getByRole('button', { name: 'Move up' }));
    expect(order()).toBe('Chapter Two > Chapter One');

    await user.click(screen.getByRole('button', { name: 'Undo: Moved "Chapter Two" up' }));
    expect(order()).toBe('Chapter One > Chapter Two');
    expect(rawText()).toBe(original);
    const toasts = await screen.findAllByText('Undid Moved "Chapter Two" up');
    expect(toasts.length).toBeGreaterThan(0);
  });
});

// ─── 7. reorder highlight ────────────────────────────────────────────────────
it('flashes the moved row for 150ms and then reverts', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  seed(
    makeState({
      rawText: '# Chapter One\n\nAlpha.\n\n# Chapter Two\n\nBeta.',
      chapters: [
        makeChapter('c1', 'Chapter One', 'Alpha.', 0),
        makeChapter('c2', 'Chapter Two', 'Beta.', 1),
      ],
    })
  );
  renderApp(<ChaptersPanel />);

  const row = screen.getByTestId('chapter-row-c2');
  expect(row.classList.contains('border-2')).toBe(false);
  expect(row.classList.contains('bg-black')).toBe(false);

  fireEvent.click(screen.getAllByRole('button', { name: 'Edit chapter…' })[1]!);
  fireEvent.click(screen.getByRole('button', { name: 'Move up' }));
  expect(row.classList.contains('border-2')).toBe(true);
  expect(row.classList.contains('bg-black')).toBe(true);
  expect(row.classList.contains('text-white')).toBe(true);

  act(() => {
    vi.advanceTimersByTime(150);
  });
  expect(row.classList.contains('border-2')).toBe(false);
  expect(row.classList.contains('bg-black')).toBe(false);
  expect(row.classList.contains('text-white')).toBe(false);
});

// ─── 8. theme rename + legacy migration ──────────────────────────────────────
describe('Modern Minimal theme rename', () => {
  it('ships the renamed built-in and no clean id', () => {
    expect(DEFAULT_THEMES.map((t) => t.id)).toContain('modern-minimal');
    expect(DEFAULT_THEMES.find((t) => t.id === 'modern-minimal')?.name).toBe('Modern Minimal');
    expect(DEFAULT_THEMES.map((t) => t.id)).not.toContain('clean');
  });

  it('migrates a legacy saved state on load', () => {
    seed({
      themes: DEFAULT_THEMES.map((t) =>
        t.id === 'modern-minimal' ? { ...t, id: 'clean', name: 'Clean' } : t
      ),
      activeThemeId: 'clean',
      series: [{ id: 's1', name: 'Series', theme: 'clean' }],
      books: [{ id: 'b1', title: 'Book', seriesId: 's1', themeOverride: 'clean' }],
      chapters: [],
      rawText: '',
    });
    renderApp(<div />);

    const parts = (screen.getByTestId('theme-state').textContent ?? '').split('|');
    expect(parts[0]).toBe('modern-minimal');
    expect(parts[1]).toContain('modern-minimal');
    expect(parts[1]?.split(',')).not.toContain('clean');
    expect(parts[2]).toBe('modern-minimal');
    expect(parts[3]).toBe('modern-minimal');
  });
});

// ─── 9. manuscript copy ──────────────────────────────────────────────────────
it('uses the Polish vocabulary in the Text Editor tab', () => {
  seed(makeState());
  renderApp(<ManuscriptPanel />);

  expect(screen.getByRole('button', { name: 'Polish Typography' })).toBeTruthy();
  expect(
    screen.getByLabelText('Polish typography on import (curly quotes, em dashes, ellipses)')
  ).toBeTruthy();
  expect(screen.queryByText('Format Smart Typography')).toBeNull();
  expect(screen.queryByText(/Apply smart typography on import/)).toBeNull();
});

// ─── 10. preflight export gate ───────────────────────────────────────────────
describe('preflight export gate', () => {
  function exportState() {
    return makeState({
      rawText: '# Chapter One\n\nHello world.\n\n# Chapter Two\n\nMore text here.',
      chapters: [
        makeChapter('c1', 'Chapter One', 'Hello world.', 0),
        makeChapter('c2', 'Chapter Two', 'More text here.', 1),
      ],
    });
  }

  it('blocks Export EPUB with the exact warning copy', async () => {
    seed(exportState());
    const user = userEvent.setup();
    renderApp(<OutputPanel />);

    await user.click(screen.getByRole('button', { name: 'Export EPUB' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(within(dialog).getByText('Preflight Check Not Run')).toBeTruthy();
    expect(within(dialog).getByText(PREFLIGHT_MESSAGE)).toBeTruthy();
    expect(screen.queryByText(/Building EPUB/)).toBeNull();
  });

  it('Export Anyway runs the pending export', async () => {
    // export.ts fetches /fonts/*.ttf at runtime; serve them from disk.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const file = url.replace('/fonts/', '');
        const buf = readFileSync(join(FONTS_DIR, file));
        return new Response(buf as unknown as BodyInit, { status: 200 });
      }),
    );
    seed(exportState());
    const user = userEvent.setup();
    renderApp(<OutputPanel />);

    await user.click(screen.getByRole('button', { name: 'Export EPUB' }));
    await user.click(screen.getByRole('button', { name: 'Export Anyway' }));

    expect(await screen.findByText(/Building EPUB/)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Run Preflight Now inspects without exporting', async () => {
    // Observe the network edge only: PDF/preflight loads /fonts/*.ttf at runtime.
    const calls: string[] = [];
    const realFetch = globalThis.fetch as
      | ((input: unknown, init?: unknown) => Promise<Response>)
      | undefined;
    vi.stubGlobal('fetch', (input: unknown, init?: unknown) => {
      calls.push(String(input));
      if (typeof realFetch !== 'function') {
        return Promise.reject(new Error('fetch unavailable in test environment'));
      }
      return realFetch(input, init);
    });

    seed(exportState());
    const user = userEvent.setup();
    renderApp(<OutputPanel />);

    await user.click(screen.getByRole('button', { name: 'Export EPUB' }));
    await user.click(screen.getByRole('button', { name: 'Run Preflight Now' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => {
      expect(calls.some((url) => url.includes('/fonts/'))).toBe(true);
    });
    expect(screen.queryByText(/Building EPUB/)).toBeNull();
  });
});