// End-to-end verification for the Lovable fixes:
// - chapter auto-detect on the sample manuscript
// - custom theme save -> activate -> rename -> delete (reducer)
// - EPUB + PDF export with non-Crimson/Lato fonts (Merriweather body,
//   Playfair Display headings) actually embedded in the output.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import JSZip from 'jszip';
import { detectChapters } from '../dovepress/chapterDetector';
import { SAMPLE_MANUSCRIPT, SAMPLE_FRONT_MATTER } from '../dovepress/sample';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { buildEpub, buildPdf } from '../dovepress/export';
import { appReducer } from '../dovepress/store';
import type { AppState } from '../dovepress/types';

const FONTS_DIR = join(process.cwd(), 'public', 'fonts');

function makeState(): AppState {
  const romance = DEFAULT_THEMES.find((t) => t.id === 'romance')!;
  return {
    frontMatter: SAMPLE_FRONT_MATTER,
    chapters: detectChapters(SAMPLE_MANUSCRIPT),
    cover: null,
    themes: [
      ...DEFAULT_THEMES,
      { ...romance, id: 'verify-theme', name: 'Verify', bodyFont: 'Merriweather', headingFont: 'Playfair Display' },
    ],
    activeThemeId: 'verify-theme',
    series: [],
    books: [],
    activeBookId: 'default-book',
    viewMode: 'scroll',
    deviceMode: 'print',
    activePanel: 'export',
    rawText: SAMPLE_MANUSCRIPT,
    isSaving: false,
    lastSaved: 0,
  };
}

describe('DovePress Lovable fixes', () => {
  beforeAll(() => {
    // export.ts fetches /fonts/*.ttf at runtime; serve them from disk.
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

  it('auto-detects Prologue + chapters, no spurious Dedication chapter', () => {
    const chapters = detectChapters(SAMPLE_MANUSCRIPT);
    const titles = chapters.map((c) => c.title);
    expect(titles[0]).toBe('Prologue');
    expect(titles).toContain('Chapter One');
    expect(titles).toContain('Chapter Two');
    expect(titles).not.toContain('Dedication:');
    expect(chapters.length).toBeGreaterThanOrEqual(3);
  });

  it('custom theme: save activates it, rename works, delete falls back to clean', () => {
    const base = makeState();
    const custom = { ...base.themes[0]!, id: 'custom-verify', name: 'My Theme' };
    const saved = appReducer(base, { type: 'SAVE_CUSTOM_THEME', payload: custom });
    expect(saved.themes.some((t) => t.id === 'custom-verify')).toBe(true);
    expect(saved.activeThemeId).toBe('custom-verify');

    const renamed = appReducer(saved, {
      type: 'UPDATE_THEME',
      payload: { ...custom, name: 'Renamed Theme' },
    });
    expect(renamed.themes.find((t) => t.id === 'custom-verify')?.name).toBe('Renamed Theme');

    const deleted = appReducer(renamed, { type: 'DELETE_THEME', payload: { id: 'custom-verify' } });
    expect(deleted.themes.some((t) => t.id === 'custom-verify')).toBe(false);
    expect(deleted.activeThemeId).toBe('clean');
  });

  it('chapter move: reorder changes chapter order', () => {
    const base = makeState();
    const ids = base.chapters.map((c) => c.id);
    const reversed = appReducer(base, {
      type: 'REORDER_CHAPTERS',
      payload: { newOrder: [...ids].reverse() },
    });
    expect(reversed.chapters.map((c) => c.id)).toEqual([...ids].reverse());
    expect(reversed.chapters[0]!.order).toBe(0);
  });

  it('all three default themes export EPUB with their own fonts', async () => {
    for (const themeId of ['clean', 'serif-modern', 'romance'] as const) {
      const state = makeState();
      state.activeThemeId = themeId;
      const blob = await buildEpub(state);
      const zip = await JSZip.loadAsync(blob);
      const css = await zip.file('OEBPS/style.css')!.async('text');
      const theme = DEFAULT_THEMES.find((t) => t.id === themeId)!;
      expect(css).toContain(theme.bodyFont);
      expect(css).toContain(theme.headingFont);
    }
  });

  it('built-in themes cannot be deleted', () => {
    const base = makeState();
    const after = appReducer(base, { type: 'DELETE_THEME', payload: { id: 'clean' } });
    expect(after.themes.some((t) => t.id === 'clean')).toBe(true);
  });

  it('EPUB embeds the chosen Merriweather + Playfair Display fonts', async () => {
    const blob = await buildEpub(makeState());
    const zip = await JSZip.loadAsync(blob);
    const names = Object.keys(zip.files);
    expect(names).toContain('OEBPS/fonts/merriweather-normal.ttf');
    expect(names).toContain('OEBPS/fonts/merriweather-bold.ttf');
    expect(names).toContain('OEBPS/fonts/playfair-display-normal.ttf');
    expect(names).toContain('OEBPS/fonts/playfair-display-bold.ttf');
    const css = await zip.file('OEBPS/style.css')!.async('text');
    expect(css).toContain('Merriweather');
    expect(css).toContain('Playfair Display');
    expect(css).toContain('@font-face');
    const opf = await zip.file('OEBPS/content.opf')!.async('text');
    expect(opf).toContain('font/ttf');
    expect(opf).toContain('merriweather-normal');
    const nav = await zip.file('OEBPS/nav.xhtml')!.async('text');
    expect(nav).toContain('Prologue');
    expect(names[0]).toBe('mimetype');
  });

  it('PDF embeds the chosen Merriweather + Playfair Display fonts', async () => {
    const result = await buildPdf(makeState(), '6x9');
    expect(result.pageCount).toBeGreaterThan(3);
    // jsdom's Blob has no arrayBuffer(); read it with a FileReader instead.
    const ab = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(result.blob);
    });
    const buf = Buffer.from(ab);
    const text = buf.toString('latin1');
    expect(text).toContain('Merriweather');
    // jsPDF writes the space in a font name as #20 in PDF name objects.
    expect(text).toContain('Playfair#20Display');
    expect(text).toContain('FontFile2');
    expect(result.fontsEmbedded).toContain('Merriweather');
    expect(result.fontsEmbedded).toContain('Playfair Display');
  });
});
