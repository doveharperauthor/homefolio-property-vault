// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react';

/* -------------------------------------------------------------------------- */
/* External browser-API boundary only: FontFace / document.fonts / blob URLs. */
/* Nothing from the app (store, storage, registry, parser) is mocked.         */
/* -------------------------------------------------------------------------- */

class FakeFontFace {
  family: string;
  source: unknown;
  status = 'unloaded';
  constructor(family: string, source: unknown) {
    this.family = family;
    this.source = source;
  }
  async load(): Promise<FakeFontFace> {
    this.status = 'loaded';
    return this;
  }
}

const addedFaces: FakeFontFace[] = [];

const fakeFontFaceSet = {
  add(face: FakeFontFace) {
    addedFaces.push(face);
    return fakeFontFaceSet;
  },
  delete(face: FakeFontFace) {
    const index = addedFaces.indexOf(face);
    if (index >= 0) addedFaces.splice(index, 1);
    return index >= 0;
  },
  has(face: FakeFontFace) {
    return addedFaces.includes(face);
  },
  check() {
    return false;
  },
  async load() {
    return [] as FakeFontFace[];
  },
  forEach(cb: (face: FakeFontFace) => void) {
    addedFaces.forEach(cb);
  },
  ready: Promise.resolve(),
};

Object.defineProperty(globalThis, 'FontFace', {
  value: FakeFontFace,
  writable: true,
  configurable: true,
});
Object.defineProperty(document, 'fonts', {
  value: fakeFontFaceSet,
  writable: true,
  configurable: true,
});
if (typeof URL.createObjectURL !== 'function') {
  Object.defineProperty(URL, 'createObjectURL', {
    value: () => 'blob:dovepress-test',
    writable: true,
    configurable: true,
  });
}
if (typeof URL.revokeObjectURL !== 'function') {
  Object.defineProperty(URL, 'revokeObjectURL', {
    value: () => undefined,
    writable: true,
    configurable: true,
  });
}

/* -------------------------------------------------------------------------- */
/* App modules are imported AFTER the boundary stubs exist.                   */
/* -------------------------------------------------------------------------- */

type StoreModule = typeof import('../dovepress/store');
type StorageModule = typeof import('../dovepress/customFontStorage');
type CatalogModule = typeof import('../dovepress/customFontCatalog');
type PickerModule = typeof import('../dovepress/components/FontPicker');
type ManagerModule = typeof import('../dovepress/components/FontManager');

let store!: StoreModule;
let storage!: StorageModule;
let catalog!: CatalogModule;
let FontPicker!: PickerModule['FontPicker'];
let FontManager!: ManagerModule['FontManager'];

const FONT_PATH = resolve(process.cwd(), 'public/fonts/CrimsonText-Regular.ttf');

function realFontBytes(): Uint8Array {
  return new Uint8Array(readFileSync(FONT_PATH));
}

function realFontBuffer(): ArrayBuffer {
  return realFontBytes().buffer as ArrayBuffer;
}

async function seedRealCrimson(): Promise<void> {
  const bytes = realFontBytes();
  const saved = await storage.saveCustomFont({
    family: 'Crimson Text',
    style: 'normal',
    format: 'ttf',
    fileName: 'CrimsonText-Regular.ttf',
    data: realFontBuffer(),
    byteLength: bytes.byteLength,
  });
  await catalog.registerCustomFontInBrowser(saved);
}

async function seedSyntheticZebra(): Promise<void> {
  const data = new ArrayBuffer(2048);
  const saved = await storage.saveCustomFont({
    family: 'Zebra Serif',
    style: 'bold',
    format: 'ttf',
    fileName: 'ZebraSerif-Bold.ttf',
    data,
    byteLength: data.byteLength,
  });
  await catalog.registerCustomFontInBrowser(saved);
}

function renderBodyPicker(value: string, onChange: (font: string) => void) {
  return render(
    React.createElement(
      store.AppProvider,
      null,
      React.createElement(FontPicker, { value, onChange, label: 'Body font', type: 'body' }),
    ),
  );
}

function renderPickerWithManager(value: string, onChange: (font: string) => void) {
  return render(
    React.createElement(
      store.AppProvider,
      null,
      React.createElement(FontManager, null),
      React.createElement(FontPicker, { value, onChange, label: 'Body font', type: 'body' }),
    ),
  );
}

function customGroup(): HTMLElement {
  const heading = screen.getByText('Custom / Imported Fonts');
  const group = heading.parentElement;
  if (!group) throw new Error('Custom font group heading has no group container');
  return group;
}

beforeAll(async () => {
  store = await import('../dovepress/store');
  storage = await import('../dovepress/customFontStorage');
  catalog = await import('../dovepress/customFontCatalog');
  ({ FontPicker } = await import('../dovepress/components/FontPicker'));
  ({ FontManager } = await import('../dovepress/components/FontManager'));
});

afterEach(async () => {
  cleanup();
  // The picker's open effect fires fire-and-forget `void loadFont(...)`
  // calls; a loadFont IndexedDB read issued before this cleanup can
  // resolve after it and re-register a family from storage. Let those
  // settle, then unregister whatever is left, until the registry is empty.
  for (let attempt = 0; attempt < 5; attempt++) {
    for (const family of catalog.getCustomFontFamilies()) {
      catalog.unregisterCustomFontFamily(family);
      await storage.deleteCustomFontFamily(family);
    }
    await storage.clearAllCustomFonts();
    if (catalog.getCustomFontFamilies().length === 0) break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  addedFaces.length = 0;
});

describe('FontPicker with real imported fonts', () => {
  it('lists imported families first, filters them together with built-ins, and selects in its own typeface', async () => {
    await seedRealCrimson();
    await seedSyntheticZebra();

    const onChange = vi.fn();
    renderBodyPicker('Crimson Text', onChange);

    fireEvent.click(screen.getByRole('combobox'));

    const customHeading = await screen.findByText('Custom / Imported Fonts');
    const recommendedHeading = screen.getByText('Recommended fonts');
    expect(
      customHeading.compareDocumentPosition(recommendedHeading) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    const group = customGroup();
    expect(within(group).getByRole('option', { name: /Zebra Serif/ })).toBeTruthy();
    expect(within(group).getByRole('option', { name: /Crimson Text/ })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Inter' })).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Search body fonts'), { target: { value: 'zebra' } });

    const zebra = screen.getByRole('option', { name: 'Zebra Serif' });
    expect(zebra.style.fontFamily).toContain('Zebra Serif');
    expect(screen.queryByRole('option', { name: 'Inter' })).toBeNull();
    expect(screen.queryByText('Recommended fonts')).toBeNull();

    fireEvent.click(zebra);

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('Zebra Serif');
  });

  it('imports a real font file through the Font Manager, keeps the popover open and persists the font', async () => {
    await seedSyntheticZebra();

    const onChange = vi.fn();
    renderPickerWithManager('Inter', onChange);

    fireEvent.click(screen.getByRole('combobox'));
    await screen.findByText('Custom / Imported Fonts');
    expect(within(customGroup()).queryByRole('option', { name: /Crimson Text/ })).toBeNull();

    // Phase 2.4: the picker no longer has its own import button — import
    // goes through the Font Manager's "Choose font files" input.
    const input = screen.getByLabelText('Choose font files') as HTMLInputElement;
    const file = new File([realFontBuffer()], 'CrimsonText-Regular.ttf', { type: 'font/ttf' });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(within(customGroup()).getByRole('option', { name: /Crimson Text/ })).toBeTruthy();
    });

    // Importing must not select a font or dismiss the popover.
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('listbox')).toBeTruthy();

    const stored = await storage.loadCustomFontsByFamily('Crimson Text');
    expect(stored).toHaveLength(1);
    expect(stored[0]?.family).toBe('Crimson Text');
    expect(stored[0]?.style).toBe('normal');
    expect(catalog.isCustomFont('Crimson Text')).toBe(true);
  });
});