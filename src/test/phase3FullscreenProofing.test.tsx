/**
 * Phase 3 — fullscreen proofing mode + Print 5.5x8.5 device mode.
 *
 * REAL App + REAL AppProvider + REAL panels + REAL reducer. Nothing internal is
 * mocked. The only external boundary stubbed is IndexedDB (`fake-indexeddb/auto`),
 * exactly as in mobileLayoutAndScrolling.test.tsx. State is seeded into
 * localStorage so the workspace mounts with known, valid values.
 *
 * jsdom viewport: window.innerWidth = 1024, window.innerHeight = 768.
 *   availW = 992, availH = 628.
 *   tablet + spread => naturalW 1536 => scale 992/1536 = 0.6458…
 *   phone (auto height) => naturalW 390 => scale 1.
 *
 * ── Rule-5 self-audit (what breaks if the feature logic is removed) ──────────
 * 1. "opens/closes overlay": delete the [⛶ FULLSCREEN PROOFING] button or the
 *    `fullscreen &&` conditional and getByRole('button', /fullscreen proofing/)
 *    / requireOverlay() throws. Delete the exit button's onClick and the final
 *    expect(overlayEl()).toBeNull() fails. Wrong stacking/size classes fail the
 *    className assertions.
 * 2. "Escape": delete the keydown useEffect and the overlay survives Escape →
 *    the last assertion fails. Close on ANY key (no `e.key === 'Escape'` guard)
 *    and the 'a'/'Enter' assertions fail.
 * 3. "top bar": drop renderDeviceButtons from the top bar and
 *    the within(overlay) queries throw. View-mode buttons no longer exist
 *    anywhere (Round 23 Phase 4). If the top bar dispatched nothing (or a
 *    private copy of device state), the post-exit Width/Height readout would
 *    still say 390px/auto instead of 396px/612px.
 * 4. "print55": remove print55 from DEVICE_DIMS/DEVICE_LABELS and the button
 *    query throws. Round 23: proofing is single-page everywhere, so print55
 *    reads 396px, never 792px. Restoring the old 'Print page' label
 *    fails the not.toContain assertion. Chapter starts are recto (right),
 *    so chapter two is not asserted.
 * 5. "page nav": if the bottom bar's Next did not share safeIndex/setPageIndex,
 *    chapter two's text would never appear (and chapter one's would remain).
 * 6. "scaling": remove the scale computation/wrapper and the
 *    [data-testid="fullscreen-frame-scale"] query throws; hard-code scale 1 and
 *    the /scale\(0\.\d+\)/ assertion fails (tested at the 393px viewport now,
 *    where a 432px print page is wider than the 361px available width).
 *    Never recompute on device change and the phone step still reports the
 *    print scale instead of ~0.93.
 * 7. "normal panel": if the overlay were CSS-hidden instead of conditionally
 *    rendered, queryByRole('dialog') would be non-null while closed. If the
 *    refactor broke the normal controls, the Kindle readout (600px/800px) and
 *    the page-select navigation assertions fail.
 *
 * ── 'Print page' sweep ──────────────────────────────────────────────────────
 * The old label existed only in PreviewPanel.tsx; no existing test asserted it,
 * so no existing test needed updating (assertion 4 now guards the rename).
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent, waitFor, screen, within } from '@testing-library/react';
import App from '../dovepress/App';
import { DEFAULT_THEMES } from '../dovepress/themes';
import type { AppState } from '../dovepress/types';

const STORAGE_KEY = 'dovepress-state';

const CH1_TITLE = 'Dawn Sails';
const CH2_TITLE = 'Storm Passed';
const CH1_TEXT = 'the harbor bells rang at dawn';
const CH2_TEXT = 'by dusk the storm had passed';

function makeState(overrides: Partial<AppState> = {}): AppState {
  // Deterministic reading sequence: no recto-only chapter starts, so the item
  // after chapter one is chapter two.
  const themes = DEFAULT_THEMES.map((t) =>
    t.id === 'modern-minimal' ? { ...t, rectoChapterStarts: false } : t,
  );

  return {
    frontMatter: {
      title: 'The Harbor Bells',
      author: 'Mira Vale',
      penName: 'M. Vale',
      dedication: 'For the keepers of small lights.',
      copyrightText: 'Copyright 2024 Mira Vale. All rights reserved.',
      aboutAuthor: 'Mira Vale writes short books about the sea.',
    },
    chapters: [
      {
        id: 'chapter-one',
        title: CH1_TITLE,
        content: 'The harbor bells rang at dawn and Mira counted the sails on the grey water.',
        order: 0,
      },
      {
        id: 'chapter-two',
        title: CH2_TITLE,
        content: 'By dusk the storm had passed and the little town smelled of salt and warm bread.',
        order: 1,
      },
    ],
    cover: null,
    series: [],
    themes,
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
    deviceMode: 'phone',
    activePanel: 'preview',
    rawText: '',
    isSaving: false,
    lastSaved: 0,
    setupDone: true,
    ...overrides,
  } as AppState;
}

/* ------------------------------------------------------------------ helpers */

function normalize(text: string | null): string {
  return (text ?? '').replace(/\s+/g, ' ').toLowerCase();
}

function bodyText(): string {
  return normalize(document.body.textContent);
}

function panelRoot(): HTMLElement {
  const heading = screen.getByRole('heading', { name: 'Preview & Proofing' });
  const root = heading.parentElement;
  if (!root) throw new Error('preview panel root was not rendered');
  return root;
}

function overlayEl(): HTMLElement | null {
  return screen.queryByRole('dialog', { name: /fullscreen proofing/i });
}

function requireOverlay(): HTMLElement {
  const el = overlayEl();
  if (!el) throw new Error('fullscreen proofing overlay was not rendered');
  return el;
}

function scaledFrame(): HTMLElement {
  const el = requireOverlay().querySelector<HTMLElement>('[data-testid="fullscreen-frame-scale"]');
  if (!el) throw new Error('scaled proofing frame wrapper was not rendered');
  return el;
}

async function openPreviewTab(): Promise<void> {
  await waitFor(() => {
    if (screen.queryByRole('heading', { name: 'Preview & Proofing' })) return;
    const nodes = Array.from(
      document.querySelectorAll<HTMLElement>('[role="tab"], button'),
    );
    const tab = nodes.find((n) => /\bpreview\b/.test(normalize(n.textContent)));
    if (!tab) throw new Error('Preview tab not found');
    fireEvent.click(tab);
  });
  await waitFor(() => {
    if (!screen.queryByRole('heading', { name: 'Preview & Proofing' })) {
      throw new Error('Preview panel not ready');
    }
    if (!bodyText().includes('width:')) throw new Error('Preview readout not ready');
  });
}

async function mountWorkspace(overrides: Partial<AppState> = {}): Promise<void> {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(makeState(overrides)));
  render(<App />);
  await openPreviewTab();
}

function openFullscreen(): HTMLElement {
  fireEvent.click(screen.getByRole('button', { name: /fullscreen proofing/i }));
  return requireOverlay();
}

function selectPage(title: string): void {
  // Inline page jump is gone (Round 23 Phase 4): jump via the fullscreen
  // Options sheet. Changing the sheet select closes the sheet; fullscreen
  // stays open.
  const overlay = overlayEl() ?? openFullscreen();
  fireEvent.click(within(overlay).getByRole('button', { name: 'Proofing options' }));
  const sheet = screen.getByRole('dialog', { name: 'Proofing options' });
  const select = within(sheet).getByRole('combobox') as HTMLSelectElement;
  const option = Array.from(select.options).find(
    (o) => normalize(o.textContent) === normalize(title),
  );
  if (!option) throw new Error(`page option not found: ${title}`);
  fireEvent.change(select, { target: { value: option.value } });
}

/* -------------------------------------------------------------------- suite */

describe('Phase 3 — fullscreen proofing', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('1. opens a fixed, full-viewport, z-9999 black overlay and closes via the exit button', async () => {
    await mountWorkspace();

    const button = screen.getByRole('button', { name: /fullscreen proofing/i });
    expect(normalize(button.textContent)).toBe('[⛶ open fullscreen proofing]');

    fireEvent.click(button);
    const overlay = requireOverlay();
    expect(overlay.className).toContain('fixed');
    expect(overlay.className).toContain('inset-0');
    expect(overlay.className).toContain('z-[9999]');
    expect(overlay.className).toContain('bg-black');

    const exit = within(overlay).getByRole('button', { name: 'Exit fullscreen' });
    expect(normalize(exit.textContent)).toContain('[✕ exit fullscreen]');

    fireEvent.click(exit);
    expect(overlayEl()).toBeNull();
  });

  it('2. Escape closes fullscreen; other keys do not', async () => {
    await mountWorkspace();
    openFullscreen();

    fireEvent.keyDown(window, { key: 'a' });
    expect(overlayEl()).not.toBeNull();
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(overlayEl()).not.toBeNull();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(overlayEl()).toBeNull();
  });

  it('3. top bar hides device controls; the options sheet carries them and drives the shared device state', async () => {
    await mountWorkspace();
    const overlay = openFullscreen();

    for (const label of ['Phone', 'Tablet', 'Kindle', 'Print 6x9', 'Print 5.5x8.5', 'Book spread', 'Single scroll']) {
      expect(within(overlay).queryByRole('button', { name: label })).toBeNull();
    }
    expect(within(overlay).getByRole('button', { name: 'Proofing options' })).toBeTruthy();
    expect(within(overlay).getByRole('button', { name: 'Previous page' })).toBeTruthy();
    expect(within(overlay).getByRole('button', { name: 'Next page' })).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Proofing options' })).toBeNull();

    fireEvent.click(within(overlay).getByRole('button', { name: 'Proofing options' }));
    const sheet = screen.getByRole('dialog', { name: 'Proofing options' });
    expect(sheet.id).toBe('proof-options-panel');
    for (const label of ['Phone', 'Tablet', 'Kindle', 'Print 6x9', 'Print 5.5x8.5']) {
      expect(within(sheet).getByRole('button', { name: label })).toBeTruthy();
    }
    // Round 23: view-mode buttons are gone from the sheet — device + page jump only.
    expect(within(sheet).queryByRole('button', { name: 'Book spread' })).toBeNull();
    expect(within(sheet).queryByRole('button', { name: 'Single scroll' })).toBeNull();

    fireEvent.click(within(sheet).getByRole('button', { name: 'Print 5.5x8.5' }));
    // Device selections leave the sheet open (compare devices back to back).
    expect(screen.getByRole('dialog', { name: 'Proofing options' })).toBeTruthy();
    fireEvent.click(within(overlay).getByRole('button', { name: 'Exit fullscreen' }));

    expect(overlayEl()).toBeNull();
    expect(bodyText()).toContain('width: 396px');
    expect(bodyText()).toContain('height: 612px');
  });

  it('4. Print 5.5x8.5 exists, Print page is gone, and print55 renders a single page', async () => {
    await mountWorkspace();
    const panel = panelRoot();

    expect(within(panel).getByRole('button', { name: 'Print 5.5x8.5' })).toBeTruthy();
    expect(within(panel).getByRole('button', { name: 'Print 6x9' })).toBeTruthy();
    expect(bodyText()).not.toContain('print page');

    fireEvent.click(within(panel).getByRole('button', { name: 'Print 5.5x8.5' }));
    // Single-page proofing: print55 renders at its own 396px width, never doubled.
    expect(bodyText()).toContain('width: 396px');

    selectPage(CH1_TITLE);
    expect(bodyText()).toContain(CH1_TEXT);
  });

  it('4b. phone viewport (393px): print55 shows one page at 396px', async () => {
    setViewport(393, 852);
    try {
      await mountWorkspace();
      const panel = panelRoot();
      fireEvent.click(within(panel).getByRole('button', { name: 'Print 5.5x8.5' }));
      expect(bodyText()).toContain('width: 396px');
      expect(bodyText()).not.toContain('width: 792px');
    } finally {
      setViewport(1024, 768);
    }
  });

  it('5. the fullscreen page controls advance the same page index as the panel', async () => {
    await mountWorkspace({ deviceMode: 'kindle', viewMode: 'scroll' });

    selectPage(CH1_TITLE);
    expect(bodyText()).toContain(CH1_TEXT);
    expect(bodyText()).not.toContain(CH2_TEXT);

    const overlay = openFullscreen();
    fireEvent.click(within(overlay).getByRole('button', { name: 'Next page' }));

    expect(bodyText()).toContain(CH2_TEXT);
    expect(bodyText()).not.toContain(CH1_TEXT);
  });

  it('6. at 393px an oversized print page scales down; switching to Phone rescales', async () => {
    setViewport(393, 852);
    try {
      await mountWorkspace({ deviceMode: 'print' });
      const overlay = openFullscreen();
      fireEvent.click(within(overlay).getByRole('button', { name: 'Proofing options' }));
      const sheet = screen.getByRole('dialog', { name: 'Proofing options' });
      // Print 6x9 (432px) is wider than the 361px available width: scales down.
      expect(scaledFrame().style.transform).toMatch(/scale\(0\.\d+\)/);
      fireEvent.click(within(sheet).getByRole('button', { name: 'Phone' }));
      // Phone (390px) rescales to ~0.93.
      expect(scaledFrame().style.transform).toMatch(/scale\(0\.9\d+\)/);
    } finally {
      setViewport(1024, 768);
    }
  });

  it('7. with fullscreen closed the overlay is absent and the device controls still work', async () => {
    await mountWorkspace();
    expect(overlayEl()).toBeNull();

    const panel = panelRoot();
    fireEvent.click(within(panel).getByRole('button', { name: 'Kindle' }));
    expect(bodyText()).toContain('width: 600px');
    expect(bodyText()).toContain('height: 800px');

    // Page navigation now goes through fullscreen proofing.
    selectPage(CH2_TITLE);
    expect(bodyText()).toContain(CH2_TEXT);
    fireEvent.click(within(requireOverlay()).getByRole('button', { name: 'Exit fullscreen' }));
    expect(overlayEl()).toBeNull();
  });

  it('8. options button reveals the sheet and toggles it closed', async () => {
    await mountWorkspace();
    const overlay = openFullscreen();
    const options = within(overlay).getByRole('button', { name: 'Proofing options' });
    expect(options.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(options);
    expect(options.getAttribute('aria-expanded')).toBe('true');
    const sheet = screen.getByRole('dialog', { name: 'Proofing options' });
    expect(within(sheet).getByRole('combobox')).toBeTruthy();
    fireEvent.click(options);
    expect(options.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('dialog', { name: 'Proofing options' })).toBeNull();
    expect(overlayEl()).not.toBeNull();
  });

  it('9. Escape closes the sheet before exiting fullscreen', async () => {
    await mountWorkspace();
    const overlay = openFullscreen();
    fireEvent.click(within(overlay).getByRole('button', { name: 'Proofing options' }));
    expect(screen.getByRole('dialog', { name: 'Proofing options' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Proofing options' })).toBeNull();
    expect(overlayEl()).not.toBeNull();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(overlayEl()).toBeNull();
  });

  it('10. leaving fullscreen closes the sheet', async () => {
    await mountWorkspace();
    let overlay = openFullscreen();
    fireEvent.click(within(overlay).getByRole('button', { name: 'Proofing options' }));
    expect(screen.getByRole('dialog', { name: 'Proofing options' })).toBeTruthy();
    fireEvent.click(within(overlay).getByRole('button', { name: 'Exit fullscreen' }));
    expect(overlayEl()).toBeNull();
    overlay = openFullscreen();
    expect(screen.queryByRole('dialog', { name: 'Proofing options' })).toBeNull();
    expect(within(overlay).getByRole('button', { name: 'Proofing options' }).getAttribute('aria-expanded')).toBe('false');
  });

  it('11. focus moves to the first device button on open and returns to the options button on close', async () => {
    await mountWorkspace();
    const overlay = openFullscreen();
    const options = within(overlay).getByRole('button', { name: 'Proofing options' });
    fireEvent.click(options);
    expect(document.activeElement).toBe(within(screen.getByRole('dialog', { name: 'Proofing options' })).getByRole('button', { name: 'Phone' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Proofing options' })).toBeNull();
    expect(document.activeElement).toBe(options);
  });

  it('12. page-select change in the sheet jumps the page and closes the sheet', async () => {
    await mountWorkspace({ deviceMode: 'kindle', viewMode: 'scroll' });
    selectPage(CH1_TITLE);
    const overlay = openFullscreen();
    fireEvent.click(within(overlay).getByRole('button', { name: 'Proofing options' }));
    const sheet = screen.getByRole('dialog', { name: 'Proofing options' });
    const select = within(sheet).getByRole('combobox') as HTMLSelectElement;
    const option = Array.from(select.options).find((o) => normalize(o.textContent) === normalize(CH2_TITLE));
    if (!option) throw new Error('page option not found in sheet');
    fireEvent.change(select, { target: { value: option.value } });
    expect(screen.queryByRole('dialog', { name: 'Proofing options' })).toBeNull();
    expect(bodyText()).toContain(CH2_TEXT);
  });

  it('13. tap outside the sheet closes it', async () => {
    await mountWorkspace();
    const overlay = openFullscreen();
    fireEvent.click(within(overlay).getByRole('button', { name: 'Proofing options' }));
    expect(screen.getByRole('dialog', { name: 'Proofing options' })).toBeTruthy();
    fireEvent.mouseDown(scaledFrame());
    expect(screen.queryByRole('dialog', { name: 'Proofing options' })).toBeNull();
    expect(overlayEl()).not.toBeNull();
  });

  // ── r19 item 7: narrow-viewport proofing (David's phone, 393 CSS px wide).
  // A green suite here proves STYLES only (jsdom has no layout); the real
  // proof is David's device re-test. Each test restores the 1024x768 viewport.
  function setViewport(width: number, height: number): void {
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: width });
    Object.defineProperty(window, 'innerHeight', { writable: true, configurable: true, value: height });
    fireEvent(window, new Event('resize'));
  }

  function frameScale(): number {
    const match = /scale\(([\d.]+)\)/.exec(scaledFrame().style.transform);
    if (!match) throw new Error(`no scale in transform: ${scaledFrame().style.transform}`);
    return Number(match[1]);
  }

  function frameWithMinHeight(minHeight: string): HTMLElement | null {
    const candidates = scaledFrame().querySelectorAll<HTMLElement>('div');
    return Array.from(candidates).find((el) => el.style.minHeight === minHeight) ?? null;
  }

  it('14. r19 7a+7c: at 393px the scaled frame anchors top-left and the exit button has no (ESC)', async () => {
    setViewport(393, 852);
    try {
      await mountWorkspace();
      const overlay = openFullscreen();
      expect(scaledFrame().style.transformOrigin).toBe('top left');
      const exit = within(overlay).getByRole('button', { name: 'Exit fullscreen' });
      expect(exit.textContent).toBe('[✕ EXIT FULLSCREEN]');
      expect(exit.getAttribute('aria-label')).toBe('Exit fullscreen');
    } finally {
      setViewport(1024, 768);
    }
  });

  it('15. r19 7a: at 393px the fullscreen wrapper is the scaled width, not the full page width', async () => {
    setViewport(393, 852);
    try {
      await mountWorkspace();
      openFullscreen();
      const scale = frameScale();
      // Phone: previewWidth 390, availW 361 → scale ≈ 0.9256.
      expect(scale).toBeCloseTo(361 / 390, 3);
      const wrapper = scaledFrame().parentElement;
      if (!wrapper) throw new Error('scaled frame has no wrapper');
      expect(Number.parseFloat(wrapper.style.width)).toBeCloseTo(390 * scale, 0);
      expect(Number.parseFloat(wrapper.style.height)).toBeCloseTo(800 * scale, 0);
    } finally {
      setViewport(1024, 768);
    }
  });

  it('16. r19 7b: front-matter pages fill the page height at 393px (minHeight = content box 632px)', async () => {
    setViewport(393, 852);
    try {
      await mountWorkspace();
      for (const label of ['Title page', 'Copyright page', 'Dedication']) {
        selectPage(label);
        openFullscreen();
        expect(frameWithMinHeight('632px')).not.toBeNull();
        fireEvent.click(within(requireOverlay()).getByRole('button', { name: 'Exit fullscreen' }));
        expect(overlayEl()).toBeNull();
      }
    } finally {
      setViewport(1024, 768);
    }
  });

  it('17. r19 7b: half-title page fills the page height at 393px (minHeight = content box 632px)', async () => {
    setViewport(393, 852);
    try {
      await mountWorkspace({
        frontMatter: {
          title: 'The Harbor Bells',
          author: 'Mira Vale',
          penName: 'M. Vale',
          dedication: 'For the keepers of small lights.',
          copyrightText: 'Copyright 2024 Mira Vale. All rights reserved.',
          aboutAuthor: 'Mira Vale writes short books about the sea.',
          includeHalfTitle: true,
        },
      } as Partial<AppState>);
      selectPage('Half-title page');
      openFullscreen();
      expect(frameWithMinHeight('632px')).not.toBeNull();
    } finally {
      setViewport(1024, 768);
    }
  });
});
