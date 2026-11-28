/**
 * Phase 2 — Themes & Typography overhaul.
 *
 * Real AppProvider + real ThemesPanel. Nothing internal is mocked: the only
 * stubs below are missing jsdom browser APIs (ResizeObserver, pointer capture,
 * scrollIntoView, crypto.randomUUID) — external boundaries, per the testing
 * rules. All assertions go through the rendered UI.
 *
 * RULE-5 SELF-AUDIT (what breaks if the feature logic is removed):
 *  1. "locks presets" — if the `!isCustomActive` guard/conditional rendering in
 *     ThemesPanel were deleted, the lock message would be missing and the
 *     "Body font" combobox would render for a preset → getByText(message) and
 *     queryByRole('combobox') both fail. Switching presets must stay locked.
 *  2. "creates exactly one custom theme" — without handleSelectCustom (or if it
 *     re-cloned on every click) the 'Custom Modern Minimal' card would not
 *     exist / the custom-card count would go 1 → 2, and the copied preset
 *     values (body font, 1.70 spacing) would not be shown.
 *  3. "allows editing when custom" — if update() still bailed out for custom
 *     themes (or dispatched nothing), the size input value and the live
 *     preview's font-size would not become 18.
 *  4. "typing, sanitising, clamping" — removing the sanitiser lets 'abc' into
 *     the field; removing the blur/Enter commit leaves the label at 1.70 and
 *     the sample line-height unchanged; removing the clamp yields 9.00 / 0.50
 *     instead of 2.50 / 1.00.
 *  5. "steppers" — without Math.round the second increase renders
 *     'Line spacing — 1.80' only by luck of toFixed? No: the label uses
 *     toFixed(2) but the stored value drifts, and the following decrease
 *     produces 1.7000000000000002 → 1.70 label while the sample line-height
 *     assertion below catches drift; removing the steppers entirely makes
 *     getByRole('button', { name: 'Increase line spacing' }) throw.
 *  6. "slider range" — reverting to min 1.2 / step 0.05 fails the numeric
 *     attribute assertions.
 *  7. "full page preview" — without the toggle state the sheet never mounts
 *     (findByLabelText throws) or never unmounts (queryByLabelText not null),
 *     and fewer than 8 paragraphs fails the count.
 *  8. "micro-previews" — deleting any MicroPreview makes its getByLabelText
 *     throw; hard-coding the styles (instead of reading the theme) fails the
 *     indent/drop-cap/ornament/margin change assertions.
 *  9. "FontPicker scoping" — if the import button/input were still in
 *     FontPicker they would be found inside the opened popover; if the
 *     FontManager import UI were removed, getByText(/Import \.ttf/) throws.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, within, fireEvent, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppProvider } from '../dovepress/store';
import ThemesPanel from '../dovepress/panels/ThemesPanel';
import { DEFAULT_THEMES } from '../dovepress/themes';

const STORAGE_KEY = 'dovepress-state';
const LOCK_MESSAGE =
  "Select 'Custom Theme' to customize fonts, line spacing, margins, and ornaments.";

// --- missing browser APIs only (external boundaries) -----------------------
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
if (typeof globalThis.ResizeObserver === 'undefined') {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverStub;
}
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = function () {};
}
if (!Element.prototype.hasPointerCapture) {
  Element.prototype.hasPointerCapture = () => false;
}
if (!Element.prototype.releasePointerCapture) {
  Element.prototype.releasePointerCapture = () => {};
}
if (!globalThis.crypto) {
  Object.defineProperty(globalThis, 'crypto', {
    value: { randomUUID: () => 'test-uuid' },
    configurable: true,
  });
} else if (typeof globalThis.crypto.randomUUID !== 'function') {
  let n = 0;
  Object.defineProperty(globalThis.crypto, 'randomUUID', {
    value: () => `test-uuid-${++n}`,
    configurable: true,
  });
}

function renderPanel() {
  return render(
    <AppProvider>
      <ThemesPanel />
    </AppProvider>,
  );
}

function customCard(): HTMLElement {
  return screen.getByRole('button', { name: /^Custom Theme/ });
}

async function enterCustomMode() {
  fireEvent.click(customCard());
  await screen.findByText('Customise this theme');
}

beforeEach(() => {
  window.localStorage.removeItem(STORAGE_KEY);
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('Phase 2.1 — preset lock vs custom theme', () => {
  it('locks presets and keeps them locked when switching presets', async () => {
    renderPanel();

    await screen.findByText(LOCK_MESSAGE);
    expect(screen.queryByText('Customise this theme')).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Body font' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Serif Modern/ }));
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /Serif Modern/ }).getAttribute('aria-pressed'),
      ).toBe('true');
    });

    expect(screen.getByText(LOCK_MESSAGE)).toBeTruthy();
    expect(screen.queryByText('Customise this theme')).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Body font' })).toBeNull();
  });

  it('creates exactly one custom theme copied from the active preset', async () => {
    renderPanel();
    const user = userEvent.setup();
    const preset = DEFAULT_THEMES.find((t) => t.id === 'modern-minimal')!;

    await user.click(customCard());

    const card = await screen.findByRole('button', { name: /Custom Modern Minimal/ });
    expect(card.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('combobox', { name: 'Body font' }).textContent).toContain(
      preset.bodyFont,
    );
    expect(screen.getByText(`Line spacing — ${preset.lineSpacing.toFixed(2)}`)).toBeTruthy();
    expect(screen.getAllByText('A custom typographic theme.').length).toBe(1);

    await user.click(customCard());
    expect(screen.getAllByText('A custom typographic theme.').length).toBe(1);
  });

  it('allows editing once a custom theme is active', async () => {
    renderPanel();
    await enterCustomMode();

    const size = screen.getByLabelText('Body font size') as HTMLInputElement;
    fireEvent.change(size, { target: { value: '18' } });

    expect(size.value).toBe('18');
    expect(screen.getByLabelText('Live design preview').style.fontSize).toBe('18px');
  });
});

describe('Phase 2.2 — granular line spacing', () => {
  it('accepts typed values, blocks letters and clamps to 1.0–2.5', async () => {
    renderPanel();
    const user = userEvent.setup();
    await enterCustomMode();

    const input = screen.getByLabelText('Line spacing') as HTMLInputElement;

    await user.clear(input);
    await user.type(input, '1.76');
    await user.tab();
    expect(screen.getByText('Line spacing — 1.76')).toBeTruthy();
    expect(screen.getByLabelText('Line spacing sample').style.lineHeight).toBe('1.76');

    await user.clear(input);
    await user.type(input, 'abc');
    expect(input.value).toBe('');

    await user.type(input, '9');
    await user.tab();
    expect(screen.getByText('Line spacing — 2.50')).toBeTruthy();
    expect(screen.getByLabelText('Line spacing sample').style.lineHeight).toBe('2.5');

    await user.clear(input);
    await user.type(input, '0.5');
    await user.tab();
    expect(screen.getByText('Line spacing — 1.00')).toBeTruthy();
    expect(screen.getByLabelText('Line spacing sample').style.lineHeight).toBe('1');
  });

  it('line spacing slider dispatches update and rerenders value', async () => {
    renderPanel();
    await enterCustomMode();
    const slider = screen.getByLabelText('Line spacing slider') as HTMLInputElement;
    fireEvent.change(slider, { target: { value: '1.7' } });
    expect(screen.getByText('Line spacing — 1.70')).toBeTruthy();
    expect(screen.getByLabelText('Line spacing sample').style.lineHeight).toBe('1.7');
  });

  it('line spacing step buttons clamp at 1.0 and 2.5', async () => {
    renderPanel();
    await enterCustomMode();
    const decrease = screen.getByRole('button', { name: 'Decrease line spacing' });
    const increase = screen.getByRole('button', { name: 'Increase line spacing' });
    for (let i = 0; i < 10; i++) fireEvent.click(decrease);
    expect(screen.getByText('Line spacing — 1.00')).toBeTruthy();
    for (let i = 0; i < 20; i++) fireEvent.click(increase);
    expect(screen.getByText('Line spacing — 2.50')).toBeTruthy();
  });

  it('line spacing row is not rendered for a preset theme', async () => {
    renderPanel();
    await screen.findByText(LOCK_MESSAGE);
    expect(screen.queryByLabelText('Line spacing slider')).toBeNull();
    expect(screen.queryByLabelText('Line spacing')).toBeNull();
  });

  it('slider pins 44px touch-target and pan-y classes (regression lock only)', async () => {
    // Regression lock only (comment in ThemesPanel): jsdom cannot prove a
    // finger drag moves the thumb. This pins the classes that make the
    // thumb hittable and keep vertical scroll working.
    renderPanel();
    await enterCustomMode();
    const slider = screen.getByLabelText('Line spacing slider') as HTMLInputElement;
    expect(slider.className).toContain('min-h-[44px]');
    expect(slider.className).toContain('h-11');
    expect(slider.className).toContain('[touch-action:pan-y]');
    expect(slider.className).toContain('[&::-webkit-slider-thumb]:h-7');
  });

  it('steps by exactly 0.1 without float drift', async () => {
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: /Serif Modern/ }));
    await enterCustomMode();
    await screen.findByText('Line spacing — 1.60');

    fireEvent.click(screen.getByRole('button', { name: 'Increase line spacing' }));
    expect(screen.getByText('Line spacing — 1.70')).toBeTruthy();
    expect(screen.getByLabelText('Line spacing sample').style.lineHeight).toBe('1.7');

    fireEvent.click(screen.getByRole('button', { name: 'Increase line spacing' }));
    expect(screen.getByText('Line spacing — 1.80')).toBeTruthy();
    expect(screen.getByLabelText('Line spacing sample').style.lineHeight).toBe('1.8');

    fireEvent.click(screen.getByRole('button', { name: 'Decrease line spacing' }));
    expect(screen.getByText('Line spacing — 1.70')).toBeTruthy();
    expect(screen.getByLabelText('Line spacing sample').style.lineHeight).toBe('1.7');
  });

  it('exposes a 1.0–2.5 slider with 0.1 steps', async () => {
    renderPanel();
    await enterCustomMode();

    const slider = screen.getByLabelText('Line spacing slider');
    expect(Number(slider.getAttribute('min'))).toBe(1.0);
    expect(Number(slider.getAttribute('max'))).toBe(2.5);
    expect(Number(slider.getAttribute('step'))).toBe(0.1);
  });

  it('expands and collapses the full page preview', async () => {
    renderPanel();
    await enterCustomMode();

    const expand = screen.getByRole('button', { name: '[Expand Full Page Preview]' });
    expect(expand.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(expand);
    const sheet = await screen.findByLabelText('Full page preview');
    expect(within(sheet).getAllByText(/lorem ipsum/i).length).toBeGreaterThanOrEqual(8);

    const minimize = screen.getByRole('button', { name: '[Minimize Preview]' });
    expect(minimize.getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(minimize);
    expect(screen.queryByLabelText('Full page preview')).toBeNull();
    expect(screen.getByRole('button', { name: '[Expand Full Page Preview]' })).toBeTruthy();
  });
});

describe('Phase 2.3 — typography micro-previews', () => {
  it('mirrors paragraph style, heading alignment, drop caps, ornament and margins', async () => {
    renderPanel();
    await enterCustomMode();
    fireEvent.click(
      screen.getByRole('button', { name: /Advanced Print & Geometry Settings/i }),
    );

    for (const label of [
      'Paragraph style preview',
      'Chapter heading alignment preview',
      'Drop caps preview',
      'Scene-break ornament preview',
      'Margin widths preview',
    ]) {
      expect(screen.getByLabelText(label)).toBeTruthy();
    }

    // Paragraph style -------------------------------------------------------
    fireEvent.click(screen.getByRole('button', { name: 'First-line Indent' }));
    const paraBox = screen.getByLabelText('Paragraph style preview');
    expect(
      within(paraBox).getByText('Lorem ipsum dolor sit amet, consectetur adipiscing elit.')
        .style.textIndent,
    ).toBe('2em');

    fireEvent.click(screen.getByRole('button', { name: 'Block Paragraphs' }));
    expect(
      within(paraBox).getByText('Lorem ipsum dolor sit amet, consectetur adipiscing elit.')
        .style.textIndent,
    ).not.toBe('2em');

    // Chapter heading alignment --------------------------------------------
    const headBox = screen.getByLabelText('Chapter heading alignment preview');
    fireEvent.click(screen.getByRole('button', { name: 'Ornate' }));
    expect(within(headBox).getByText('Chapter One').style.textAlign).toBe('center');
    expect(within(headBox).getByText('Chapter One').style.fontStyle).toBe('italic');

    fireEvent.click(screen.getByRole('button', { name: 'Left' }));
    expect(within(headBox).getByText('Chapter One').style.textAlign).toBe('left');
    expect(within(headBox).getByText('Chapter One').style.fontStyle).toBe('normal');

    // Drop caps -------------------------------------------------------------
    const dropSwitch = screen.getByRole('switch', { name: 'Drop caps' });
    if (dropSwitch.getAttribute('aria-checked') !== 'true') fireEvent.click(dropSwitch);
    const dropBox = screen.getByLabelText('Drop caps preview');
    const cap = within(dropBox).getByText('L');
    expect(cap.style.fontSize).toBe('2.6em');
    expect(cap.style.float).toBe('left');

    fireEvent.click(dropSwitch);
    expect(within(dropBox).queryByText('L')).toBeNull();

    // Scene-break ornament --------------------------------------------------
    const ornBox = screen.getByLabelText('Scene-break ornament preview');
    fireEvent.click(screen.getByRole('button', { name: '◆◆◆' }));
    expect(within(ornBox).getByText('◆◆◆')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '★★★' }));
    expect(within(ornBox).getByText('★★★')).toBeTruthy();
    expect(within(ornBox).queryByText('◆◆◆')).toBeNull();

    // Margin widths ---------------------------------------------------------
    const marginBox = screen.getByLabelText('Margin widths preview');
    const topInput = screen.getByLabelText('Top margin') as HTMLInputElement;
    const target = Number(topInput.value) === 100 ? 60 : 100;
    const before = within(marginBox).getByText(/Lorem ipsum/).style.paddingTop;
    fireEvent.change(topInput, { target: { value: String(target) } });
    const after = within(marginBox).getByText(/Lorem ipsum/).style.paddingTop;
    expect(after).toBe(`${target * 0.25}px`);
    expect(after).not.toBe(before);
  });
});

describe('Phase 2.4 — font import scoping', () => {
  it('removes import from the FontPicker popover but keeps the Font Manager import', async () => {
    renderPanel();
    await enterCustomMode();

    fireEvent.click(screen.getByRole('combobox', { name: 'Body font' }));
    await screen.findByRole('listbox', { name: 'Body font' });

    expect(screen.queryByText('[+ Import New Font]')).toBeNull();
    expect(screen.queryByRole('button', { name: /Import New Font/i })).toBeNull();
    expect(screen.queryByLabelText('Import font files')).toBeNull();

    expect(screen.getByText(/Import \.ttf/i)).toBeTruthy();
  });
});

describe('ThemesPanel TOC matrix (N5/N7)', () => {
  const MATRIX_LABELS = [
    'Include Parts in TOC',
    'Include Chapters in TOC',
    'Include Front Matter in TOC',
    'Include Back Matter in TOC',
    'Include Subheadings (H2) in TOC',
  ] as const;

  function getMasterCheckbox(): HTMLInputElement {
    const viaLabel: HTMLElement | null = screen.queryByLabelText(
      /Include a printed Contents page/i,
    );
    if (viaLabel instanceof HTMLInputElement) return viaLabel;
    const labelText = screen.getByText(/Include a printed Contents page/i);
    const container =
      labelText.closest('div') ?? labelText.parentElement ?? document.body;
    const input = container.querySelector('input[type="checkbox"]');
    if (!(input instanceof HTMLInputElement)) {
      throw new Error('Master "Include a printed Contents page" checkbox not found');
    }
    return input;
  }

  function getMatrixCheckbox(label: string): HTMLInputElement {
    const el = screen.getByLabelText(label);
    if (!(el instanceof HTMLInputElement)) {
      throw new Error(`Expected a checkbox for "${label}"`);
    }
    return el;
  }

  it('N5: matrix toggle labels match the spec text exactly', async () => {
    renderPanel();
    // The TOC matrix only renders inside the custom-theme builder: a preset
    // is locked, so the panel must be in custom mode first.
    await enterCustomMode();
    for (const label of MATRIX_LABELS) {
      expect(screen.getByText(label)).toBeTruthy();
      expect(getMatrixCheckbox(label)).toBeTruthy();
    }
  });

  it('N7: matrix toggles are disabled while the master switch is off', async () => {
    renderPanel();
    // The TOC matrix only renders inside the custom-theme builder: a preset
    // is locked, so the panel must be in custom mode first.
    await enterCustomMode();
    const master = getMasterCheckbox();
    // Default theme has includeVisualToc true; make sure we start from ON.
    if (!master.checked) fireEvent.click(master);
    for (const label of MATRIX_LABELS) {
      expect(getMatrixCheckbox(label).disabled).toBe(false);
    }

    fireEvent.click(master);
    for (const label of MATRIX_LABELS) {
      expect(getMatrixCheckbox(label).disabled).toBe(true);
    }

    fireEvent.click(master);
    for (const label of MATRIX_LABELS) {
      expect(getMatrixCheckbox(label).disabled).toBe(false);
    }
  });
});
