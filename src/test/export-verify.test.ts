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
import {
  buildEpub,
  buildPdf,
  buildBatchSeriesZip,
  marginsForPage,
  needsRectoBlank,
  normalizeTheme,
  visualTocPageCount,
} from '../dovepress/export';
import { appReducer } from '../dovepress/store';
import type { AppState } from '../dovepress/types';

const FONTS_DIR = join(process.cwd(), 'public', 'fonts');

// Export helpers hand back either a JSZip, a Blob or raw bytes; normalise so the
// assertions can inspect archive entries the same way in every case.
async function openZip(out: unknown): Promise<JSZip> {
  if (out instanceof JSZip) return out;
  if (out instanceof Blob) {
    // jsdom's Blob has no arrayBuffer(); read it with a FileReader instead.
    const ab = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(out);
    });
    return JSZip.loadAsync(ab);
  }
  if (out instanceof ArrayBuffer) return JSZip.loadAsync(out);
  if (ArrayBuffer.isView(out)) return JSZip.loadAsync(out as Uint8Array);
  if (typeof out === 'object' && out !== null) {
    const rec = out as Record<string, unknown>;
    if (rec['blob'] !== undefined) return openZip(rec['blob']);
    if (rec['zip'] !== undefined) return openZip(rec['zip']);
  }
  throw new Error('Unsupported export output shape');
}

function setVerifyTheme(state: AppState, fields: Record<string, unknown>): AppState {
  const theme = state.themes.find((t) => t.id === 'verify-theme');
  if (!theme) throw new Error('verify-theme missing from makeState()');
  Object.assign(theme, fields);
  return state;
}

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

  it('marginsForPage mirrors the gutter on recto/verso and collapses at gutter 0', () => {
    const pageW = 432;
    const odd = marginsForPage(1, pageW, 54, 18);
    expect(odd.left).toBe(72);
    expect(odd.right).toBe(54);
    expect(odd.textWidth).toBe(pageW - 126);

    const even = marginsForPage(2, pageW, 54, 18);
    expect(even.left).toBe(54);
    expect(even.right).toBe(72);
    expect(even.textWidth).toBe(pageW - 126);

    const flatOdd = marginsForPage(1, pageW, 54, 0);
    expect(flatOdd.left).toBe(54);
    expect(flatOdd.right).toBe(54);
    const flatEven = marginsForPage(2, pageW, 54, 0);
    expect(flatEven.left).toBe(54);
    expect(flatEven.right).toBe(54);
  });

  it('needsRectoBlank only pads even pages when recto starts are enabled', () => {
    expect(needsRectoBlank(2, true)).toBe(true);
    expect(needsRectoBlank(3, true)).toBe(false);
    expect(needsRectoBlank(2, false)).toBe(false);
    expect(needsRectoBlank(1, true)).toBe(false);
  });

  it('visualTocPageCount matches the TOC render geometry (6x9, margin 54)', () => {
    // First entry at margin + 60, 20pt per entry, last usable y = pageH - margin:
    // 24 entries fit on one 6x9 page, the 25th flows to a second page.
    expect(visualTocPageCount(10, 648, 54)).toBe(1);
    expect(visualTocPageCount(24, 648, 54)).toBe(1);
    expect(visualTocPageCount(25, 648, 54)).toBe(2);
    expect(visualTocPageCount(0, 648, 54)).toBe(1);
  });

  it('normalizeTheme backfills new fields and keeps explicit ones', () => {
    const base = DEFAULT_THEMES[0]!;
    const legacy: Record<string, unknown> = { ...base };
    delete legacy['gutterMargin'];
    delete legacy['rectoChapterStarts'];
    delete legacy['includeVisualToc'];
    delete legacy['chapterNumberFormat'];

    const filled = normalizeTheme(legacy as unknown as Parameters<typeof normalizeTheme>[0]);
    expect(filled.gutterMargin).toBe(0);
    expect(filled.rectoChapterStarts).toBe(false);
    expect(filled.includeVisualToc).toBe(true);
    expect(filled.chapterNumberFormat).toBe('words-title');

    const explicit = {
      ...base,
      gutterMargin: 12,
      rectoChapterStarts: true,
      includeVisualToc: false,
      chapterNumberFormat: 'roman' as const,
    };
    const kept = normalizeTheme(explicit);
    expect(kept.gutterMargin).toBe(12);
    expect(kept.rectoChapterStarts).toBe(true);
    expect(kept.includeVisualToc).toBe(false);
    expect(kept.chapterNumberFormat).toBe('roman');
  });

  it('PDF recto chapter starts never shrink the page count', async () => {
    const rectoOn = setVerifyTheme(makeState(), { gutterMargin: 18, rectoChapterStarts: true });
    const rectoOff = setVerifyTheme(makeState(), { gutterMargin: 18, rectoChapterStarts: false });
    const onPdf = await buildPdf(rectoOn, '6x9');
    const offPdf = await buildPdf(rectoOff, '6x9');
    expect(onPdf.pageCount).toBeGreaterThanOrEqual(offPdf.pageCount);
  }, 120000);

  it('PDF visual TOC adds exactly one Contents page', async () => {
    const tocOn = setVerifyTheme(makeState(), { includeVisualToc: true });
    const tocOff = setVerifyTheme(makeState(), { includeVisualToc: false });
    const onPdf = await buildPdf(tocOn, '6x9');
    const offPdf = await buildPdf(tocOff, '6x9');
    expect(onPdf.pageCount).toBe(offPdf.pageCount + 1);
  }, 120000);

  it('EPUB visual TOC writes OEBPS/toc.xhtml only when enabled', async () => {
    const tocOn = setVerifyTheme(makeState(), { includeVisualToc: true });
    const tocOff = setVerifyTheme(makeState(), { includeVisualToc: false });

    const onZip = await openZip(await buildEpub(tocOn));
    const tocEntry = onZip.file('OEBPS/toc.xhtml');
    expect(tocEntry).not.toBeNull();
    const tocXhtml = await tocEntry!.async('string');
    expect(tocXhtml).toContain('<a href="chapter-1.xhtml">');
    expect(tocXhtml).toContain('<a href="title.xhtml">');

    const offZip = await openZip(await buildEpub(tocOff));
    expect(offZip.file('OEBPS/toc.xhtml')).toBeNull();
  }, 120000);

  it('batch series ZIP nests per-book folders with matching EPUB metadata', async () => {
    const state = makeState();
    state.books = [
      {
        id: 'b1',
        title: 'Blood Nectar',
        seriesId: 's1',
        seriesPosition: 1,
        themeOverride: null,
        dropCapsOverride: null,
        bodyFontOverride: null,
        headingFontOverride: null,
        sceneBreakOrnamentOverride: null,
      },
      {
        id: 'b2',
        title: 'Blood Nectar Two',
        seriesId: 's1',
        seriesPosition: 2,
        themeOverride: null,
        dropCapsOverride: null,
        bodyFontOverride: null,
        headingFontOverride: null,
        sceneBreakOrnamentOverride: null,
      },
    ];
    state.series = [
      {
        id: 's1',
        name: 'Blood Nectar',
        theme: 'clean',
        dropCaps: false,
        bodyFont: 'Lato',
        headingFont: 'Inter',
        sceneBreakOrnament: '***',
        runningHeader: true,
        runningFooter: false,
        includeSeriesPage: false,
      },
    ];
    state.activeBookId = 'b1';

    const zip = await openZip(await buildBatchSeriesZip(state));
    const paths = [
      'Blood Nectar/Book-01-blood-nectar/blood-nectar.epub',
      'Blood Nectar/Book-01-blood-nectar/blood-nectar-6x9.pdf',
      'Blood Nectar/Book-02-blood-nectar-two/blood-nectar-two.epub',
      'Blood Nectar/Book-02-blood-nectar-two/blood-nectar-two-6x9.pdf',
    ];
    for (const path of paths) {
      expect(zip.file(path), path).not.toBeNull();
    }

    const epubOne = await JSZip.loadAsync(await zip.file(paths[0]!)!.async('uint8array'));
    const opfOne = epubOne.file('OEBPS/content.opf');
    expect(opfOne).not.toBeNull();
    expect(await opfOne!.async('string')).toContain('Blood Nectar');

    const epubTwo = await JSZip.loadAsync(await zip.file(paths[2]!)!.async('uint8array'));
    const opfTwo = epubTwo.file('OEBPS/content.opf');
    expect(opfTwo).not.toBeNull();
    expect(await opfTwo!.async('string')).toContain('Blood Nectar Two');
  }, 180000);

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
