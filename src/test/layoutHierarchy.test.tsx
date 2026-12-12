/**
 * Layout hierarchy suite (Round 12, Phase 7).
 *
 * Renders the REAL App (AppProvider + appReducer + real panels). No internal
 * logic is mocked; the only external boundary stubbed is IndexedDB via
 * `fake-indexeddb/auto`. State is seeded into localStorage so the workspace
 * (not ProjectSetup) mounts with known, valid values.
 *
 * Every assertion below targets the NEW presentation: compact chapter rows
 * with a number chip and one `N words · M min read` meta line, live totals in
 * the Chapters header (no status rail), segmented matrices
 * (paragraph style / heading alignment / trim), the advanced geometry drawer,
 * the manuscript action grid and the Tier 1 panel titles.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent, waitFor, screen, within } from '@testing-library/react';

// Full-App renders under 29-file parallel load on a 1.5-CPU VM need more than
// Vitest's 5s default per-test wall clock (the panel-readiness waits alone
// carry a 10s budget, same as mobileLayout's goToChapterText). Assertions
// are unchanged; this only raises the harness wall-clock limit for this file.
vi.setConfig({ testTimeout: 60_000 });
import App from '../dovepress/App';
import { DEFAULT_THEMES } from '../dovepress/themes';
import type { AppState } from '../dovepress/types';

// Browser API boundary stubs (jsdom has no FontFace and no document.fonts).
// Nothing of our own is mocked: loadFont, the store and the reducer run for real.
// `check` returns false so the real loadFont path proceeds to FontFace construction.
// Same pattern as darkMode.test.tsx / customFontCatalog.test.ts.
class FakeFontFace {
  constructor(..._args: unknown[]) {}
  load() {
    return Promise.resolve(this);
  }
}
(globalThis as { FontFace?: unknown }).FontFace = FakeFontFace;
Object.defineProperty(document, 'fonts', {
  value: {
    add: () => {},
    check: () => false,
  },
  configurable: true,
});

const STORAGE_KEY = 'dovepress-state';

const words = (n: number) => Array(n).fill('word').join(' ');

type TestChapter = { id: string; title: string; content: string; order: number };

function makeChapters(): TestChapter[] {
  return [
    { id: 'c1', title: 'Chapter One', content: words(500), order: 0 },
    { id: 'c2', title: 'Chapter Two', content: words(12), order: 1 },
  ];
}

function makeState(chapters: TestChapter[]): AppState {
  return {
    frontMatter: {
      title: 'The Harbor Bells',
      author: 'Mira Vale',
      penName: 'M. Vale',
      dedication: 'For the keepers of small lights.',
      copyrightText: 'Copyright 2024 Mira Vale. All rights reserved.',
      aboutAuthor: 'Mira Vale writes short books about the sea.',
    },
    chapters,
    cover: null,
    series: [],
    themes: DEFAULT_THEMES,
    activeThemeId: 'modern-minimal',
    books: [
      {
        id: 'book-one',
        title: 'The Harbor Bells',
        seriesId: null,
        seriesPosition: null,
        themeOverride: null,
        dropCapsOverride: null,
        bodyFontOverride: null,
        headingFontOverride: null,
        sceneBreakOrnamentOverride: null,
      },
    ],
    activeBookId: 'book-one',
    viewMode: 'scroll',
    deviceMode: 'print',
    activePanel: 'manuscript',
    rawText: '',
    isSaving: false,
    lastSaved: 0,
    setupDone: true,
  } as AppState;
}

function seed(chapters: TestChapter[] = makeChapters()) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(makeState(chapters)));
}

/* ------------------------------------------------------------------ helpers */

function textOf(el: Element | null): string {
  return (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function classOf(el: Element): string {
  return el instanceof HTMLElement ? el.className : '';
}

function hasClass(el: Element, name: string): boolean {
  return classOf(el)
    .split(/\s+/)
    .some((token) => token === name || token.endsWith(`:${name}`));
}

function findControl(root: ParentNode, label: RegExp): HTMLElement | null {
  const nodes = Array.from(
    root.querySelectorAll<HTMLElement>('button, [role="tab"], label'),
  );
  return (
    nodes.find(
      (node) =>
        label.test(textOf(node)) ||
        label.test(node.getAttribute('aria-label') ?? '') ||
        label.test(node.getAttribute('title') ?? ''),
    ) ?? null
  );
}

async function openTab(label: RegExp): Promise<void> {
  const tab = await waitFor(
    () => {
      const tabs = Array.from(document.querySelectorAll<HTMLElement>('[role="tab"]'));
      const scoped = tabs.find((t) => label.test(textOf(t))) ?? null;
      const found = scoped ?? findControl(document.body, label);
      if (!found) throw new Error(`tab not found: ${String(label)}`);
      return found;
    },
    // Panel mounts involve async font loading; default 1000ms starves under
    // full-suite parallel load (same 10s patience as mobileLayout's goToChapterText).
    { timeout: 10000, interval: 50 },
  );
  fireEvent.click(tab);
}

function gridAncestor(start: HTMLElement, cols: number): HTMLElement {
  const wanted = `grid-cols-${cols}`;
  let node: HTMLElement | null = start.parentElement;
  while (node) {
    if (hasClass(node, 'grid') && hasClass(node, wanted)) return node;
    node = node.parentElement;
  }
  throw new Error(`no ${wanted} grid ancestor found`);
}

/** The bordered chapter row: the closest bordered ancestor of the title button. */
function chapterRow(title: string): HTMLElement {
  const titleButton = screen.getByRole('button', { name: title });
  let node: HTMLElement | null = titleButton.parentElement;
  while (node) {
    const bordered = classOf(node)
      .split(/\s+/)
      .some((token) => token === 'border' || token.startsWith('border-'));
    if (bordered) return node;
    node = node.parentElement;
  }
  throw new Error(`bordered chapter row not found for "${title}"`);
}

function renderedChapterTitles(): string[] {
  return screen
    .getAllByRole('button', { name: /^Chapter (One|Two)$/ })
    .map((el) => textOf(el));
}

function h2ByTitle(title: string): HTMLElement {
  const heading = Array.from(document.querySelectorAll<HTMLElement>('h2')).find(
    (el) => textOf(el).toLowerCase() === title.toLowerCase(),
  );
  if (!heading) throw new Error(`h2 "${title}" was not rendered`);
  return heading;
}

function pdfExportButton(): HTMLButtonElement {
  const btn = Array.from(document.querySelectorAll('button')).find((b) => {
    const label = textOf(b);
    return /pdf/i.test(label) && /(export|download)/i.test(label);
  });
  if (!btn) throw new Error('Export PDF button was not rendered');
  return btn;
}

/**
 * Opens the Themes panel and returns a control by accessible name. The
 * "Customise this theme" section is expanded once, only if the control is not
 * already mounted.
 */
async function themesControl(name: string | RegExp): Promise<HTMLElement> {
  await openTab(/design/i);
  await waitFor(
    () => {
      if (screen.queryByRole('button', { name })) return;
      if (
        !screen.queryByText('Customise this theme') &&
        !screen.queryByRole('button', { name: /^Custom Theme/ })
      ) {
        throw new Error('themes panel not ready');
      }
    },
    { timeout: 10000, interval: 50 },
  );
  if (!screen.queryByRole('button', { name })) {
    // Phase 2: presets are locked — enter custom mode to expose the controls.
    // Entering custom mode auto-expands the section, so only click the
    // header when it is present but collapsed.
    if (!screen.queryByText('Customise this theme')) {
      fireEvent.click(screen.getByRole('button', { name: /^Custom Theme/ }));
    }
    if (!screen.queryByRole('button', { name })) {
      const header = await screen.findByText('Customise this theme');
      const headerButton = header.closest('button');
      if (headerButton?.getAttribute('aria-expanded') === 'false') {
        fireEvent.click(headerButton);
      }
    }
  }
  return waitFor(
    () => {
      const el = screen.queryByRole('button', { name });
      if (!el) throw new Error(`themes control not found: ${String(name)}`);
      return el;
    },
    { timeout: 10000, interval: 50 },
  );
}

/* -------------------------------------------------------------------- suite */

describe('layout hierarchy', () => {
  beforeEach(() => {
    localStorage.clear();
    seed();
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('shows live chapter/word totals in the Chapters header and no status rail', async () => {
    render(<App />);

    // The header status rail is gone (Steps 3-4 redesign): the totals live
    // in the Chapters header, and the theme name is not in the header.
    await openTab(/chapters/i);
    await waitFor(() => screen.getByRole('button', { name: 'Chapter One' }), {
      timeout: 10000,
    });
    // Canonical: (500 + 2 "Chapter One") + (12 + 2 "Chapter Two") = 516.
    expect(screen.getByText(/2 chapters · 516 words/)).toBeTruthy();
    expect(document.querySelector('[role="status"]')).toBeNull();

    cleanup();
    localStorage.clear();
    seed([]);
    render(<App />);

    await openTab(/chapters/i);
    await waitFor(() => screen.getByText(/0 chapters · 0 words/), { timeout: 10000 });
    expect(screen.getByText(/No chapters yet\. Paste or upload your manuscript in the Write tab\./)).toBeTruthy();
  });

  it('compacts chapter rows to p-3 with a number chip, one meta line and move controls in the sheet', async () => {
    render(<App />);
    await openTab(/chapters/i);
    await waitFor(() => screen.getByRole('button', { name: 'Chapter One' }));

    const rowOne = chapterRow('Chapter One');
    const rowTwo = chapterRow('Chapter Two');

    for (const row of [rowOne, rowTwo]) {
      expect(hasClass(row, 'p-3')).toBe(true);
      expect(hasClass(row, 'p-4')).toBe(false);
    }

    expect(within(rowOne).getByText('01')).toBeTruthy();
    expect(within(rowTwo).getByText('02')).toBeTruthy();
    // Canonical: 500 + 2 title words = 502 (3 min); 12 + 2 = 14 (1 min).
    expect(within(rowOne).getByText('502 words · 3 min read')).toBeTruthy();
    expect(within(rowTwo).getByText('14 words · 1 min read')).toBeTruthy();

    expect(renderedChapterTitles()).toEqual(['Chapter One', 'Chapter Two']);
    const editButtons = screen.getAllByRole('button', { name: 'Edit chapter…' });
    fireEvent.click(editButtons[1]!);
    fireEvent.click(screen.getByRole('button', { name: 'Move up' }));
    expect(renderedChapterTitles()).toEqual(['Chapter Two', 'Chapter One']);
  });

  it('offers paragraph style as a two-up pressed-button matrix that toggles', async () => {
    render(<App />);
    const indent = await themesControl('First-line Indent');
    const block = screen.getByRole('button', { name: 'Block Paragraphs' });

    const grid = gridAncestor(indent, 2);
    expect(grid.contains(block)).toBe(true);

    // Default theme (modern-minimal) uses first-line indents per the Push 4
    // spec — block spacing is only for executive/swiss/accessible presets.
    expect(indent.getAttribute('aria-pressed')).toBe('true');
    expect(block.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(block);

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Block Paragraphs' }).getAttribute('aria-pressed'),
      ).toBe('true');
    });
    expect(
      screen.getByRole('button', { name: 'First-line Indent' }).getAttribute('aria-pressed'),
    ).toBe('false');

    fireEvent.click(indent);

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'First-line Indent' }).getAttribute('aria-pressed'),
      ).toBe('true');
    });
    expect(
      screen.getByRole('button', { name: 'Block Paragraphs' }).getAttribute('aria-pressed'),
    ).toBe('false');
  });

  it('offers chapter heading alignment as a three-up pressed-button strip', async () => {
    render(<App />);
    const left = await themesControl('Left');
    const centered = screen.getByRole('button', { name: 'Centered' });
    const ornate = screen.getByRole('button', { name: 'Ornate' });

    const grid = gridAncestor(left, 3);
    expect(grid.contains(centered)).toBe(true);
    expect(grid.contains(ornate)).toBe(true);

    expect(left.getAttribute('aria-pressed')).toBe('true');
    expect(centered.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(centered);

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Centered' }).getAttribute('aria-pressed'),
      ).toBe('true');
    });
    expect(screen.getByRole('button', { name: 'Left' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('lays trim sizes out as a three-up matrix that drives the Export PDF label', async () => {
    render(<App />);
    await openTab(/export/i);

    const small = await waitFor(() => screen.getByRole('button', { name: '5 × 8 in' }));
    const medium = screen.getByRole('button', { name: '5.5 × 8.5 in' });
    const large = screen.getByRole('button', { name: '6 × 9 in' });

    const grid = gridAncestor(small, 3);
    expect(grid.contains(medium)).toBe(true);
    expect(grid.contains(large)).toBe(true);

    fireEvent.click(large);
    await waitFor(() => expect(textOf(pdfExportButton())).toContain('6 × 9 in'));

    fireEvent.click(small);
    await waitFor(() => {
      const label = textOf(pdfExportButton());
      expect(label).toContain('5 × 8 in');
      expect(label).not.toContain('6 × 9 in');
    });
    expect(screen.getByRole('button', { name: '5 × 8 in' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('hides geometry controls behind the advanced drawer toggle', async () => {
    render(<App />);
    await openTab(/design/i);

    // Phase 2: presets are locked — enter custom mode to expose the controls.
    // Entering custom mode auto-expands the section; only click the header
    // when it is present but collapsed.
    const customCard = await waitFor(() =>
      screen.getByRole('button', { name: /^Custom Theme/ }),
    );
    fireEvent.click(customCard);
    const customise = await waitFor(() => screen.getByText('Customise this theme'));
    const customiseButton = customise.closest('button');
    if (customiseButton?.getAttribute('aria-expanded') === 'false') {
      fireEvent.click(customiseButton);
    }

    const drawer = await waitFor(() =>
      screen.getByRole('button', { name: /Advanced Print & Geometry · Heading Image/i }),
    );
    expect(drawer.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText(/gutter margin/i)).toBeNull();

    fireEvent.click(drawer);
    await waitFor(() => {
      expect(
        screen
          .getByRole('button', { name: /Advanced Print & Geometry · Heading Image/i })
          .getAttribute('aria-expanded'),
      ).toBe('true');
    });
    expect(screen.getByText(/gutter margin/i)).toBeTruthy();

    fireEvent.click(
      screen.getByRole('button', { name: /Advanced Print & Geometry · Heading Image/i }),
    );
    await waitFor(() => {
      expect(
        screen
          .getByRole('button', { name: /Advanced Print & Geometry · Heading Image/i })
          .getAttribute('aria-expanded'),
      ).toBe('false');
    });
    expect(screen.queryByText(/gutter margin/i)).toBeNull();
  });

  it('groups the manuscript actions in a three-up grid under an editor overline', async () => {
    render(<App />);

    const findReplace = await waitFor(() =>
      screen.getByRole('button', { name: 'Find & Replace' }),
    );
    const smart = screen.getByRole('button', { name: 'Polish Typography' });
    const upload = screen.getByText('Upload file');

    const grid = gridAncestor(upload, 3);
    expect(grid.contains(smart)).toBe(true);
    expect(grid.contains(findReplace)).toBe(true);

    expect(screen.getByText('// MANUSCRIPT EDITOR · MARKDOWN')).toBeTruthy();
  });

  it('renders Chapters and Manuscript panel titles at Tier 1', async () => {
    render(<App />);

    const manuscriptTitle = await waitFor(() => h2ByTitle('Manuscript'));
    expect(hasClass(manuscriptTitle, 'text-[22px]')).toBe(true);
    expect(hasClass(manuscriptTitle, 'font-black')).toBe(true);

    await openTab(/chapters/i);

    const chaptersTitle = await waitFor(() => h2ByTitle('Chapters'));
    expect(hasClass(chaptersTitle, 'text-[18px]')).toBe(true);
    expect(hasClass(chaptersTitle, 'font-bold')).toBe(true);
  });
});
