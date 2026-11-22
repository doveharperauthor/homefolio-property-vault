/**
 * Mobile layout & scrolling suite.
 *
 * This suite renders the REAL App (AppProvider + appReducer + real panels).
 * No internal logic is mocked — the only external boundary stubbed is IndexedDB
 * (via `fake-indexeddb/auto`). State is seeded explicitly into localStorage so
 * the workspace (not ProjectSetup) mounts with known, valid values.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent, waitFor } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import App from '../dovepress/App';
import { DEFAULT_THEMES } from '../dovepress/themes';
import type { AppState } from '../dovepress/types';

const STORAGE_KEY = 'dovepress-state';

const CHAPTER_ONE_SNIPPET = 'harbor bells rang at dawn';
const CHAPTER_TWO_SNIPPET = 'the storm had passed';

type TestChapter = { id: string; title: string; content: string; order: number; includeInToc?: boolean };

function makeChapters(): TestChapter[] {
  return [
    { id: 'chapter-one', title: 'Chapter One', content: 'The harbor bells rang at dawn and Mira counted the sails on the grey water.', order: 0 },
    { id: 'chapter-two', title: 'Chapter Two', content: 'By dusk the storm had passed and the little town smelled of salt and warm bread.', order: 1 },
  ];
}

function makeState(): AppState {
  return {
    frontMatter: { title: 'The Harbor Bells', author: 'Mira Vale', penName: 'M. Vale', dedication: 'For the keepers of small lights.', copyrightText: 'Copyright 2024 Mira Vale. All rights reserved.', aboutAuthor: 'Mira Vale writes short books about the sea.' },
    chapters: makeChapters(),
    cover: null,
    series: [],
    themes: DEFAULT_THEMES,
    activeThemeId: 'modern-minimal',
    books: [{ id: 'book-one', title: 'The Harbor Bells', seriesId: null, seriesPosition: null, themeOverride: null, dropCapsOverride: null, bodyFontOverride: null, headingFontOverride: null, sceneBreakOrnamentOverride: null }],
    activeBookId: 'book-one',
    viewMode: 'scroll',
    deviceMode: 'phone',
    activePanel: 'manuscript',
    rawText: '',
    isSaving: false,
    lastSaved: 0,
    setupDone: true,
  } as AppState;
}

function seed() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(makeState()));
}

/* ------------------------------------------------------------------ helpers */

function renderWorkspace(): RenderResult {
  return render(<App />);
}

function normalize(text: string | null): string {
  return (text ?? '').replace(/\s+/g, ' ').toLowerCase();
}

function classOf(el: Element): string {
  return el instanceof HTMLElement ? el.className : '';
}

function mainRoot(): HTMLElement {
  const main = document.querySelector('main');
  if (!main) throw new Error('workspace <main> was not rendered');
  return main;
}

function findControl(root: ParentNode, label: RegExp): HTMLElement | null {
  const nodes = Array.from(
    root.querySelectorAll<HTMLElement>('button, [role="tab"], [role="radio"], [role="option"], label'),
  );
  return (
    nodes.find(
      (node) =>
        label.test(normalize(node.textContent)) ||
        label.test(node.getAttribute('aria-label') ?? '') ||
        label.test(node.getAttribute('title') ?? ''),
    ) ?? null
  );
}

function mustControl(root: ParentNode, label: RegExp): HTMLElement {
  const el = findControl(root, label);
  if (!el) throw new Error(`control not found: ${String(label)}`);
  return el;
}

async function openTab(label: RegExp): Promise<void> {
  const tab = await waitFor(() => {
    const tabs = Array.from(document.querySelectorAll<HTMLElement>('[role="tab"]'));
    const pool: ParentNode = tabs.length > 0 ? document : document.body;
    const scoped = tabs.length > 0 ? tabs.find((t) => label.test(normalize(t.textContent))) ?? null : null;
    const found = scoped ?? findControl(pool, label);
    if (!found) throw new Error(`tab not found: ${String(label)}`);
    return found;
  });
  fireEvent.click(tab);
}

function hasTextarea(root: ParentNode): boolean {
  return root.querySelector('textarea') !== null;
}

async function previewReady(): Promise<HTMLElement> {
  return waitFor(() => {
    const root = mainRoot();
    mustControl(root, /phone/i);
    mustControl(root, /scroll/i);
    return root;
  });
}

/**
 * Page forward like a real reader until a chapter is on screen. The
 * reading sequence starts on the title page, then front matter, then
 * chapters — so chapter text is never visible on first render.
 */
async function goToChapterText(): Promise<void> {
  await waitFor(
    () => {
      const root = mainRoot();
      const text = normalize(root.textContent);
      if (text.includes(CHAPTER_ONE_SNIPPET) || text.includes(CHAPTER_TWO_SNIPPET)) return;
      const nextBtn = Array.from(document.querySelectorAll('button')).find(
        (b) => /next/i.test(b.textContent ?? '') && !b.disabled,
      );
      if (!nextBtn) throw new Error('no enabled Next button while paging to chapter text');
      fireEvent.click(nextBtn);
      throw new Error('not on a chapter page yet');
    },
    { timeout: 10000, interval: 50 },
  );
}

async function exportReady(): Promise<HTMLElement> {
  return waitFor(() => {
    const root = mainRoot();
    return mustControl(root, /(epub|pdf|download)/i);
  });
}

function innermostMatching(root: ParentNode, predicate: (el: HTMLElement) => boolean): HTMLElement[] {
  const matches = Array.from(root.querySelectorAll<HTMLElement>('*')).filter(predicate);
  return matches.filter((el) => !matches.some((other) => other !== el && el.contains(other)));
}

function frameShowsChapterText(frame: HTMLElement): boolean {
  const text = normalize(frame.textContent);
  return text.includes(CHAPTER_ONE_SNIPPET) || text.includes(CHAPTER_TWO_SNIPPET);
}

function readerFrames(root: ParentNode): HTMLElement[] {
  return innermostMatching(root, frameShowsChapterText);
}

function contentAnchor(root: ParentNode): HTMLElement {
  const anchors = innermostMatching(root, (el) => normalize(el.textContent).includes(CHAPTER_ONE_SNIPPET));
  const anchor = anchors[0];
  if (!anchor) throw new Error('chapter content was not rendered');
  return anchor;
}

function paddedAncestor(el: HTMLElement): HTMLElement | null {
  let node: HTMLElement | null = el;
  while (node) {
    if (/\bp[xy]?-(\d|px|\[)/.test(classOf(node))) return node;
    node = node.parentElement;
  }
  return null;
}

function findDeviceGrid(root: ParentNode): HTMLElement {
  const phone = mustControl(root, /phone/i);
  let node: HTMLElement | null = phone.parentElement;
  while (node) {
    const cls = classOf(node);
    if (/\bgrid\b/.test(cls) && /grid-cols-/.test(cls)) return node;
    node = node.parentElement;
  }
  throw new Error('device selector grid not found');
}

function findViewGrid(root: ParentNode): HTMLElement {
  const spread = mustControl(root, /spread/i);
  let node: HTMLElement | null = spread.parentElement;
  while (node) {
    const cls = classOf(node);
    if (/\bgrid\b/.test(cls) && /grid-cols-/.test(cls)) return node;
    node = node.parentElement;
  }
  throw new Error('view selector grid not found');
}

/* -------------------------------------------------------------------- suite */

describe('mobile layout and scrolling', () => {
  beforeEach(() => {
    localStorage.clear();
    seed();
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('gives the workspace <main> a shrinkable, scrollable flex box', async () => {
    const { container } = renderWorkspace();
    const main = await waitFor(() => {
      const el = container.querySelector('main');
      if (!el) throw new Error('workspace <main> was not rendered');
      return el;
    });

    const cls = classOf(main);
    expect(cls).toMatch(/\bflex-1\b/);
    expect(cls).toMatch(/min-[hw]-0/);
    expect(cls).toMatch(/overflow-(y-auto|auto)/);
  });

  it('keeps horizontal padding around panel content on narrow screens', async () => {
    renderWorkspace();

    await openTab(/preview/i);
    const previewRoot = await previewReady();
    await goToChapterText();
    const previewPadded = paddedAncestor(contentAnchor(previewRoot));
    expect(previewPadded).not.toBeNull();
    expect(classOf(previewPadded as HTMLElement)).toMatch(/\bp[xy]?-(\d|px|\[)/);

    await openTab(/export/i);
    const exportControl = await exportReady();
    const exportPadded = paddedAncestor(exportControl);
    expect(exportPadded).not.toBeNull();
    expect(classOf(exportPadded as HTMLElement)).toMatch(/\bp[xy]?-(\d|px|\[)/);
  });

  it('exposes both view modes and every device in the Preview panel', async () => {
    renderWorkspace();
    await openTab(/preview/i);
    const root = await previewReady();
    await goToChapterText();

    expect(findControl(root, /spread/i)).not.toBeNull();
    expect(findControl(root, /scroll/i)).not.toBeNull();
    expect(findControl(root, /phone/i)).not.toBeNull();
    expect(findControl(root, /tablet/i)).not.toBeNull();
    expect(findControl(root, /kindle/i)).not.toBeNull();
    expect(findControl(root, /print/i)).not.toBeNull();

    const frames = readerFrames(root);
    expect(frames.length).toBeGreaterThan(0);
    expect(frameShowsChapterText(frames[0] as HTMLElement)).toBe(true);
  });

  it('lays the preview selectors out as compact grids', async () => {
    renderWorkspace();
    await openTab(/preview/i);
    const root = await previewReady();

    const deviceGrid = findDeviceGrid(root);
    expect(classOf(deviceGrid)).toMatch(/\bgrid\b/);
    expect(classOf(deviceGrid)).toMatch(/grid-cols-(2|4)/);
    expect(classOf(deviceGrid)).toMatch(/gap-(0\.5|1|1\.5|2)/);
    for (const label of [/phone/i, /tablet/i, /kindle/i, /print/i]) {
      expect(deviceGrid.contains(mustControl(root, label))).toBe(true);
    }

    const viewGrid = findViewGrid(root);
    expect(classOf(viewGrid)).toMatch(/\bgrid\b/);
    expect(classOf(viewGrid)).toMatch(/grid-cols-2/);
    expect(classOf(viewGrid)).toMatch(/gap-(0\.5|1|1\.5|2)/);
    expect(viewGrid.contains(mustControl(root, /spread/i))).toBe(true);
    expect(viewGrid.contains(mustControl(root, /scroll/i))).toBe(true);
  });

  it('never lets the manuscript textarea be resized horizontally', async () => {
    renderWorkspace();
    const textarea = await waitFor(() => {
      const root = mainRoot();
      if (!hasTextarea(root)) throw new Error('manuscript textarea not rendered');
      return root.querySelector('textarea') as HTMLTextAreaElement;
    });

    expect(hasTextarea(mainRoot())).toBe(true);
    expect(classOf(textarea)).toMatch(/resize-(none|y)/);
    expect(classOf(textarea)).not.toMatch(/resize-x/);
    expect(classOf(textarea)).not.toMatch(/(^|\s)resize(\s|$)/);
  });

  it('falls back to the phone reader frame when the persisted device mode is unknown', async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...makeState(), deviceMode: 'desktop' as never }),
    );

    renderWorkspace();
    await openTab(/preview/i);
    const root = await previewReady();
    await goToChapterText();

    expect(normalize(document.body.textContent)).not.toMatch(/something went wrong/);
    expect(findControl(root, /spread/i)).not.toBeNull();
    expect(findControl(root, /scroll/i)).not.toBeNull();

    const frames = readerFrames(root);
    expect(frames.length).toBeGreaterThan(0);
    expect(frameShowsChapterText(frames[0] as HTMLElement)).toBe(true);
  });
});