// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import type { StoredFontRecord } from '../dovepress/customFontStorage';
import type { FontStyleVariant } from '../dovepress/parsers/fontParser';
import type { AppState, ThemeSettings } from '../dovepress/types';
import { DEFAULT_THEMES } from '../dovepress/themes';

// ---------------------------------------------------------------------------
// Browser API boundary stubs (jsdom has no FontFace and no document.fonts).
// Nothing of our own is mocked: registry, storage and reducer run for real.
// ---------------------------------------------------------------------------

interface FakeFace {
  family: string;
  status: string;
  style: string | undefined;
  weight: string | number | undefined;
  load(): Promise<FakeFace>;
}

const addedFaces: FakeFace[] = [];

class FakeFontFace implements FakeFace {
  family: string;
  status = 'loaded';
  style: string | undefined;
  weight: string | number | undefined;

  constructor(family: string, _data: ArrayBuffer, opts?: { style?: string; weight?: string | number }) {
    this.family = family;
    this.style = opts?.style;
    this.weight = opts?.weight;
  }

  async load(): Promise<FakeFace> {
    return this;
  }
}

(globalThis as { FontFace?: unknown }).FontFace = FakeFontFace;
Object.defineProperty(document, 'fonts', {
  value: {
    add(face: FakeFace) {
      addedFaces.push(face);
    },
    delete(face: FakeFace) {
      const index = addedFaces.indexOf(face);
      if (index >= 0) addedFaces.splice(index, 1);
    },
    check: () => true,
  },
  configurable: true,
});

const {
  registerCustomFontInBrowser,
  loadAllCustomFontsIntoBrowser,
  getCustomFontFamilies,
  getCustomFontDetails,
  isCustomFont,
  unregisterCustomFontFamily,
} = await import('../dovepress/customFontCatalog');
const { getAllAvailableFonts, loadFont } = await import('../dovepress/fontCatalog');
const { saveCustomFont, deleteCustomFontFamily } = await import('../dovepress/customFontStorage');
const { appReducer, themesWithoutCustomFont } = await import('../dovepress/store');

function makeRecord(family: string, style: FontStyleVariant, fileName: string): StoredFontRecord {
  const data = new Uint8Array([0, 1, 0, 0, 10, 12]).buffer;
  return {
    id: `${family}-${style}`,
    family,
    style,
    format: 'ttf',
    fileName,
    byteLength: data.byteLength,
    data,
  } as StoredFontRecord;
}

function facesOf(family: string): FakeFace[] {
  return addedFaces.filter((face) => face.family === family);
}

describe('customFontCatalog', () => {
  it('tracks families, variants and byte sizes registered from real ArrayBuffer data', async () => {
    await registerCustomFontInBrowser(makeRecord('Alpha Custom', 'normal', 'alpha-normal.ttf'));
    await registerCustomFontInBrowser(makeRecord('Alpha Custom', 'bold', 'alpha-bold.ttf'));
    await registerCustomFontInBrowser(makeRecord('Zeta Custom', 'italic', 'zeta-italic.ttf'));

    expect(isCustomFont('Alpha Custom')).toBe(true);
    expect(isCustomFont('Never Imported')).toBe(false);

    const families = getCustomFontFamilies();
    expect(families).toContain('Alpha Custom');
    expect(families).toContain('Zeta Custom');
    expect(families.indexOf('Alpha Custom')).toBeLessThan(families.indexOf('Zeta Custom'));

    const details = getCustomFontDetails('Alpha Custom');
    expect(details?.family).toBe('Alpha Custom');
    expect(details?.variants.normal?.fileName).toBe('alpha-normal.ttf');
    expect(details?.variants.normal?.byteLength).toBe(6);
    expect(details?.variants.bold?.fileName).toBe('alpha-bold.ttf');
    expect(details?.variants.italic).toBeUndefined();
    expect(getCustomFontDetails('Zeta Custom')?.variants.italic?.fileName).toBe('zeta-italic.ttf');
    expect(getCustomFontDetails('Never Imported')).toBeUndefined();

    const alphaFaces = facesOf('Alpha Custom');
    expect(alphaFaces).toHaveLength(2);
    expect(alphaFaces.map((face) => String(face.weight)).sort()).toEqual(['400', '700']);
    expect(facesOf('Zeta Custom').map((face) => face.style)).toEqual(['italic']);
  });

  it('hands out copies so callers cannot mutate the registry', async () => {
    await registerCustomFontInBrowser(makeRecord('Copy Guard', 'normal', 'copy-normal.ttf'));

    const copy = getCustomFontDetails('Copy Guard');
    expect(copy?.variants.normal?.fileName).toBe('copy-normal.ttf');
    if (copy) {
      copy.family = 'Tampered';
      delete copy.variants.normal;
    }

    const fresh = getCustomFontDetails('Copy Guard');
    expect(fresh?.family).toBe('Copy Guard');
    expect(fresh?.variants.normal?.fileName).toBe('copy-normal.ttf');
    expect(fresh?.variants.normal?.byteLength).toBe(6);
  });

  it('combines custom and built-in fonts with a shadowing custom family listed once, first', async () => {
    await registerCustomFontInBrowser(makeRecord('Crimson Text', 'normal', 'my-crimson.ttf'));

    const all = getAllAvailableFonts();
    expect(all.filter((font) => font === 'Crimson Text')).toHaveLength(1);
    expect(all).toContain('Inter');
    expect(all).toContain('Crimson Text');
    expect(new Set(all).size).toBe(all.length);
    // Every custom family precedes every built-in font (custom-first order,
    // with custom families sorted alphabetically among themselves).
    const firstBuiltInAt = all.indexOf('Inter');
    for (const family of getCustomFontFamilies()) {
      expect(all.indexOf(family)).toBeLessThan(firstBuiltInAt);
    }
  });

  it('loads fonts saved through the real storage into the registry, and is safe to run twice', async () => {
    await saveCustomFont(makeRecord('Saved Sans', 'normal', 'saved-normal.ttf'));
    await saveCustomFont(makeRecord('Saved Sans', 'bolditalic', 'saved-bolditalic.ttf'));

    await loadAllCustomFontsIntoBrowser();

    expect(getCustomFontFamilies()).toContain('Saved Sans');
    const details = getCustomFontDetails('Saved Sans');
    expect(details?.variants.normal?.fileName).toBe('saved-normal.ttf');
    expect(details?.variants.bolditalic?.fileName).toBe('saved-bolditalic.ttf');
    expect(facesOf('Saved Sans')).toHaveLength(2);

    await loadAllCustomFontsIntoBrowser();
    expect(facesOf('Saved Sans')).toHaveLength(2);
    expect(getCustomFontDetails('Saved Sans')?.variants.bolditalic?.fileName).toBe('saved-bolditalic.ttf');
  });

  it('loadFont registers the stored variants of a custom family that is not registered yet', async () => {
    await saveCustomFont(makeRecord('Lazy Serif', 'normal', 'lazy-normal.ttf'));
    await saveCustomFont(makeRecord('Lazy Serif', 'italic', 'lazy-italic.ttf'));
    unregisterCustomFontFamily('Lazy Serif');
    expect(facesOf('Lazy Serif')).toHaveLength(0);

    await loadFont('Lazy Serif');

    expect(facesOf('Lazy Serif')).toHaveLength(2);
    expect(getCustomFontDetails('Lazy Serif')?.variants.normal?.fileName).toBe('lazy-normal.ttf');
    expect(getCustomFontDetails('Lazy Serif')?.variants.italic?.fileName).toBe('lazy-italic.ttf');
  });

  it('deleting a family clears the registry and removes its faces from document.fonts', async () => {
    await saveCustomFont(makeRecord('Doomed Serif', 'normal', 'doomed-normal.ttf'));
    await saveCustomFont(makeRecord('Doomed Serif', 'bold', 'doomed-bold.ttf'));
    await loadAllCustomFontsIntoBrowser();
    expect(facesOf('Doomed Serif')).toHaveLength(2);

    await deleteCustomFontFamily('Doomed Serif');
    unregisterCustomFontFamily('Doomed Serif');

    expect(getCustomFontFamilies()).not.toContain('Doomed Serif');
    expect(isCustomFont('Doomed Serif')).toBe(false);
    expect(getCustomFontDetails('Doomed Serif')).toBeUndefined();
    expect(facesOf('Doomed Serif')).toHaveLength(0);
    expect(getAllAvailableFonts()).not.toContain('Doomed Serif');
    // Other imported families keep their faces.
    expect(facesOf('Saved Sans')).toHaveLength(2);
  });
});

describe('custom font state integration', () => {
  // Partial fixture: only the slices the reducer/helper under test read.
  const baseState = {
    themes: DEFAULT_THEMES,
    chapters: [],
    series: [],
    books: [],
    customFontsVersion: 0,
  } as unknown as AppState;

  it('REFRESH_CUSTOM_FONTS increments customFontsVersion by exactly 1', () => {
    const state: AppState = { ...baseState, customFontsVersion: 4 };
    const next = appReducer(state, { type: 'REFRESH_CUSTOM_FONTS' });
    expect(next.customFontsVersion).toBe(5);
    expect(state.customFontsVersion).toBe(4);
    expect(appReducer(next, { type: 'REFRESH_CUSTOM_FONTS' }).customFontsVersion).toBe(6);
  });

  it('themesWithoutCustomFont resets body and heading slots of the deleted family only', () => {
    const base = DEFAULT_THEMES[0]!;
    const both: ThemeSettings = { ...base, id: 'both', bodyFont: 'Doomed Serif', headingFont: 'Doomed Serif' };
    const headingOnly: ThemeSettings = { ...base, id: 'heading', bodyFont: 'Inter', headingFont: 'Doomed Serif' };
    const untouched: ThemeSettings = { ...base, id: 'untouched', bodyFont: 'Inter', headingFont: 'Lato' };

    const result = themesWithoutCustomFont([both, headingOnly, untouched], 'Doomed Serif');

    expect(result).toHaveLength(3);
    expect(result[0]!.bodyFont).toBe('Crimson Text');
    expect(result[0]!.headingFont).toBe('Crimson Text');
    expect(result[1]!.bodyFont).toBe('Inter');
    expect(result[1]!.headingFont).toBe('Crimson Text');
    expect(result[2]).toEqual(untouched);
    // Inputs are not mutated.
    expect(both.bodyFont).toBe('Doomed Serif');
    expect(headingOnly.headingFont).toBe('Doomed Serif');
  });
});