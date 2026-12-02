import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import React from 'react';
import { AppProvider } from '../dovepress/store';
import ThemesPanel from '../dovepress/panels/ThemesPanel';
import { getImageRecord, listAllImageMetadata } from '../dovepress/imageStorage';
import type { AppState, ThemeSettings } from '../dovepress/types';

const STORAGE_KEY = 'dovepress-state';
const LOCK_MESSAGE =
  "Select 'Custom Theme' to customize fonts, line spacing, margins, ornaments, and heading images.";

// 26 preset cards make this panel slow in jsdom (3–4s per test alone, more
// under parallel load). Assertions unchanged; this only raises the harness
// wall-clock limit for this file, same as layoutHierarchy.
vi.setConfig({ testTimeout: 30_000 });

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

// AppProvider persists AppState to localStorage via async auto-save; read
// the persisted active theme so tests assert stored theme state, not just UI.
async function savedActiveTheme(): Promise<ThemeSettings> {
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as AppState;
  const theme = saved.themes?.find((t) => t.id === saved.activeThemeId);
  if (!theme) throw new Error('no active theme persisted yet');
  return theme;
}

async function resetMediaDatabase(): Promise<void> {
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase('dovepress_media');
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

function pickSceneBreakFile(fileName: string): void {
  const file = new File([new Uint8Array([1, 2, 3])], fileName, { type: 'image/png' });
  fireEvent.change(screen.getByLabelText('Scene-break image file'), { target: { files: [file] } });
}

describe('ThemesPanel scene-break image (r18 item 3)', () => {
  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  const originalToBlob = HTMLCanvasElement.prototype.toBlob;
  const originalCreateImageBitmap = globalThis.createImageBitmap;

  beforeEach(async () => {
    window.localStorage.removeItem(STORAGE_KEY);
    window.localStorage.clear();
    await resetMediaDatabase();
    // Canvas boundary stubs (verbatim from binaryMediaPipeline.test.tsx's
    // imageOptimizer describe): jsdom has no real pixel pipeline.
    HTMLCanvasElement.prototype.getContext = vi.fn(function (this: HTMLCanvasElement) {
      return {
        drawImage: vi.fn(),
        getImageData: () => {
          const pixelCount = this.width * this.height;
          const data = new Uint8ClampedArray(pixelCount * 4).fill(255);
          return { data, width: this.width, height: this.height } as unknown as ImageData;
        },
      };
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.toBlob = vi.fn(function (
      this: HTMLCanvasElement,
      callback: (blob: Blob | null) => void,
      type?: string,
    ) {
      callback(new Blob([new Uint8Array([1, 2, 3])], { type: type ?? 'image/jpeg' }));
    }) as unknown as typeof HTMLCanvasElement.prototype.toBlob;
    globalThis.createImageBitmap = vi.fn(async () => ({
      width: 3000,
      height: 2000,
      close: vi.fn(),
    })) as unknown as typeof createImageBitmap;
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    HTMLCanvasElement.prototype.toBlob = originalToBlob;
    globalThis.createImageBitmap = originalCreateImageBitmap;
  });

  it('choosing image sets sceneBreakType=image and sceneBreakImageId, keeps sceneBreakOrnament', async () => {
    renderPanel();
    await enterCustomMode();
    const ornamentInput = screen.getByDisplayValue(/^(❦|⁂|★★★|◆◆◆|—|\* \* \*)$/) as HTMLInputElement;
    const ornamentBefore = ornamentInput.value;
    fireEvent.click(screen.getByRole('button', { name: 'CUSTOM IMAGE' }));
    expect(screen.getByRole('button', { name: 'CUSTOM IMAGE' }).getAttribute('aria-pressed')).toBe('true');
    pickSceneBreakFile('sb.png');
    await waitFor(() => expect(document.querySelector('figure img')).toBeTruthy());
    const all = await listAllImageMetadata();
    expect(all).toHaveLength(1);
    expect(all[0]!.id).toMatch(/^img_/);
    // Theme state itself, not just the UI: the persisted theme carries the
    // image id + type, and the ornament glyph is untouched.
    await waitFor(async () => {
      const theme = await savedActiveTheme();
      expect(theme.sceneBreakType).toBe('image');
      expect(theme.sceneBreakImageId).toBe(all[0]!.id);
      expect(theme.sceneBreakOrnament).toBe(ornamentBefore);
    });
    // Ornament untouched: switch back to Text and the input shows the same glyph.
    fireEvent.click(screen.getByRole('button', { name: 'TEXT GLYPH' }));
    await waitFor(() => expect(screen.getByDisplayValue(ornamentBefore)).toBeTruthy());
  });

  it('image toggle without a chosen file does not change theme', async () => {
    renderPanel();
    await enterCustomMode();
    // Capture the persisted theme first: the toggle is picker UI state only,
    // so the stored theme must be identical after clicking it with no file.
    const before = await waitFor(() => savedActiveTheme());
    fireEvent.click(screen.getByRole('button', { name: 'CUSTOM IMAGE' }));
    expect(screen.getByRole('button', { name: 'CUSTOM IMAGE' }).getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('figure img')).toBeNull();
    expect(await listAllImageMetadata()).toHaveLength(0);
    const after = await savedActiveTheme();
    expect(after.sceneBreakType).toBe(before.sceneBreakType);
    expect(after.sceneBreakImageId).toBe(before.sceneBreakImageId);
    expect(after.sceneBreakOrnament).toBe(before.sceneBreakOrnament);
  });

  it('preset theme: image controls are not rendered, lock message shown', async () => {
    renderPanel();
    await screen.findByText(LOCK_MESSAGE);
    expect(screen.queryByRole('button', { name: 'CUSTOM IMAGE' })).toBeNull();
    expect(screen.queryByLabelText('Scene-break image file')).toBeNull();
  });

  it('replace deletes old record when unreferenced', async () => {
    renderPanel();
    await enterCustomMode();
    fireEvent.click(screen.getByRole('button', { name: 'CUSTOM IMAGE' }));
    pickSceneBreakFile('sb-a.png');
    await waitFor(() => expect(document.querySelector('figure img')).toBeTruthy());
    const first = await listAllImageMetadata();
    expect(first).toHaveLength(1);
    const oldId = first[0]!.id;
    pickSceneBreakFile('sb-b.png');
    await waitFor(async () => {
      const all = await listAllImageMetadata();
      expect(all).toHaveLength(1);
      expect(all[0]!.id).not.toBe(oldId);
    });
    expect(await getImageRecord(oldId)).toBeNull();
  });

  it('switch to text clears id and deletes record', async () => {
    renderPanel();
    await enterCustomMode();
    fireEvent.click(screen.getByRole('button', { name: 'CUSTOM IMAGE' }));
    pickSceneBreakFile('sb.png');
    await waitFor(() => expect(document.querySelector('figure img')).toBeTruthy());
    expect(await listAllImageMetadata()).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'TEXT GLYPH' }));
    await waitFor(async () => {
      expect(await listAllImageMetadata()).toHaveLength(0);
    });
    expect(document.querySelector('figure img')).toBeNull();
  });
});
describe('ThemesPanel preset lock on drawer controls (Opus 12)', () => {
  beforeEach(() => {
    window.localStorage.removeItem(STORAGE_KEY);
    window.localStorage.clear();
  });

  it('does not render the custom-only drawer (subheads, heading image) when a preset is active', () => {
    renderPanel();
    expect(screen.queryByText('// 03 · SUBHEADS')).toBeNull();
    expect(screen.queryByText('// 04 · HEADING IMAGE')).toBeNull();
    expect(screen.queryByRole('button', { name: 'CHOOSE HEADING IMAGE (BANNER / SPOT ART)' })).toBeNull();
  });

  it('shows the custom-only drawer controls and the justify switch when a custom theme is active', async () => {
    renderPanel();
    await enterCustomMode();
    fireEvent.click(screen.getByRole('button', { name: /Advanced Print & Geometry · Heading Image/ }));
    await waitFor(() => {
      expect(screen.queryByText('// 03 · SUBHEADS')).not.toBeNull();
    });
    expect(screen.queryByText('// 04 · HEADING IMAGE')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'CHOOSE HEADING IMAGE (BANNER / SPOT ART)' })).not.toBeNull();
    expect(screen.queryByText('JUSTIFY TEXT')).not.toBeNull();
  });
});
