// fake-indexeddb FIRST, per repo precedent.
import 'fake-indexeddb/auto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import JSZip from 'jszip';
import { jsPDF } from 'jspdf';

import {
  buildEpub,
  buildPdf,
  extractSubheadings,
  renderStyledParagraphs,
} from '../dovepress/export';
import type { StyledParagraphOptions } from '../dovepress/export';
import { FLOURISH_CATALOG, getFlourishSvg, renderFlourishToDataUrl } from '../dovepress/flourishes';
import type { FlourishId } from '../dovepress/flourishes';
import { parseContentBlocks } from '../dovepress/narrativeBlocks';
import type { NarrativeBlock } from '../dovepress/narrativeBlocks';
import { parseSubheadLine } from '../dovepress/markdownInline';
import {
  DEFAULT_THEMES,
  PRESET_GROUPS,
  migrateThemeState,
  normalizeChapterHeadingFields,
  resolveHeadingImage,
} from '../dovepress/themes';
import { FONT_FILES } from '../dovepress/fontCatalog';
import {
  TITLE_FONT_RECOMMENDATIONS,
  BODY_FONT_RECOMMENDATIONS,
} from '../dovepress/themes';
import { saveImageRecord } from '../dovepress/imageStorage';
import type { AppState, Chapter, ThemeSettings } from '../dovepress/types';

if (!Blob.prototype.arrayBuffer) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (Blob.prototype as any).arrayBuffer = function arrayBuffer(this: Blob) {
    return new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(this);
    });
  };
}

const ONE_PX_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const FIXTURE_A = [
  'Intro para.',
  '',
  '## Section One',
  '',
  'Body.',
  '',
  '### Detail',
  '',
  'More.',
  '',
  '```verse',
  '## not a head',
  '```',
  '',
  '> ## quoted',
  '',
  '```js',
  '## code',
  '',
  '## still code',
  '```',
].join('\n');

/** Deletes the real fake-indexeddb database between tests so records don't leak across tests. */
async function resetMediaDatabase(): Promise<void> {
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase('dovepress_media');
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

function presetTheme(id: string): Record<string, unknown> {
  const preset = DEFAULT_THEMES.find((t) => t.id === id);
  if (!preset) throw new Error('unknown preset ' + id);
  return { ...preset };
}

function makeEpubState(
  chapters: Array<Partial<Chapter> & { id: string; title: string; content: string; order: number }>,
  themePatch: Record<string, unknown> = {},
): AppState {
  const theme = { ...presetTheme('modern-minimal'), ...themePatch };
  return {
    chapters: chapters.map((c) => ({ includeInToc: true, ...c })),
    parts: [],
    cover: null,
    frontMatter: {
      title: 'T',
      author: 'A',
      subtitle: '',
      series: '',
      volume: '',
      copyrightYear: '',
      dedication: '',
      epigraph: '',
      language: 'en',
      customFields: [],
    },
    themes: [theme],
    activeThemeId: (theme as unknown as { id: string }).id,
    series: [],
    books: [],
    activeBookId: 'default-book',
    viewMode: 'scroll',
    deviceMode: 'print',
    activePanel: 'export',
    rawText: '',
    isSaving: false,
    lastSaved: 0,
    storageError: null,
    darkMode: false,
  } as unknown as AppState;
}

interface BuiltEpub {
  xhtml: string;
  names: string[];
  zip: JSZip;
}

async function buildAndReadZip(
  chapters: Array<Partial<Chapter> & { id: string; title: string; content: string; order: number }>,
  themePatch: Record<string, unknown> = {},
): Promise<BuiltEpub> {
  const state = makeEpubState(chapters, themePatch);
  const blob = await buildEpub(state);
  expect(blob.size).toBeGreaterThan(0);
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const names = Object.keys(zip.files);
  const xhtmlNames = names.filter((n) => n.endsWith('.xhtml') || n.endsWith('.html'));
  const docs: string[] = [];
  for (const name of xhtmlNames) {
    docs.push(await zip.file(name)!.async('string'));
  }
  return { xhtml: docs.join('\n'), names, zip };
}

describe('heading, ornament, and theme behavior', () => {
  const FONTS_DIR = join(process.cwd(), 'public', 'fonts');

  beforeAll(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const file = String(url).replace('/fonts/', '');
        const buf = readFileSync(join(FONTS_DIR, file));
        return new Response(buf as unknown as BodyInit, { status: 200 });
      }),
    );
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  beforeEach(async () => {
    await resetMediaDatabase();
  });

  // ---------- Fonts ----------

  it('1. FONT_FILES maps OpenDyslexic and Atkinson Hyperlegible to exact filenames', () => {
    expect(FONT_FILES['OpenDyslexic']).toEqual({
      normal: 'opendyslexic-regular.ttf',
      bold: 'opendyslexic-bold.ttf',
      italic: 'opendyslexic-italic.ttf',
    });
    expect(FONT_FILES['Atkinson Hyperlegible']).toEqual({
      normal: 'atkinson-hyperlegible-regular.ttf',
      bold: 'atkinson-hyperlegible-bold.ttf',
      italic: 'atkinson-hyperlegible-italic.ttf',
    });
  });

  it('2. OpenDyslexic and Atkinson Hyperlegible are in both font recommendation lists', () => {
    expect(TITLE_FONT_RECOMMENDATIONS).toContain('OpenDyslexic');
    expect(TITLE_FONT_RECOMMENDATIONS).toContain('Atkinson Hyperlegible');
    expect(BODY_FONT_RECOMMENDATIONS).toContain('OpenDyslexic');
    expect(BODY_FONT_RECOMMENDATIONS).toContain('Atkinson Hyperlegible');
  });

  it('3. buildEpub with accessible-dyslexic active emits OpenDyslexic @font-face and left-align override', async () => {
    const { zip } = await buildAndReadZip(
      [{ id: 'c1', title: 'One', content: 'Body.', order: 0 }],
      presetTheme('accessible-dyslexic'),
    );
    const css = await zip.file('OEBPS/style.css')!.async('string');
    expect(css).toContain('font-family: "OpenDyslexic"; src: url("fonts/opendyslexic-regular.ttf")');
    expect(css).toContain('body, p { text-align: left !important; }');
  });

  it('4. buildEpub with modern-minimal does not force left-align', async () => {
    const { zip } = await buildAndReadZip(
      [{ id: 'c1', title: 'One', content: 'Body.', order: 0 }],
      presetTheme('modern-minimal'),
    );
    const css = await zip.file('OEBPS/style.css')!.async('string');
    expect(css).not.toContain('text-align: left !important;');
  });

  it('5. buildPdf with custom GFS Didot / Cinzel theme and an epigraph resolves', async () => {
    const state = makeEpubState(
      [{ id: 'c1', title: 'One', content: 'Body.', order: 0, epigraph: 'An epigraph.' }],
      { headingFont: 'GFS Didot', bodyFont: 'Cinzel' },
    );
    const result = await buildPdf(state, '6x9');
    expect(result.pageCount).toBeGreaterThan(0);
  });

  // ---------- Subheads ----------

  it('6. parseSubheadLine parses level 2/3 and rejects malformed lines', () => {
    expect(parseSubheadLine('## A')).toEqual({ level: 2, text: 'A' });
    expect(parseSubheadLine('### B')).toEqual({ level: 3, text: 'B' });
    expect(parseSubheadLine('#### C')).toBeNull();
    expect(parseSubheadLine('##A')).toBeNull();
    expect(parseSubheadLine('##  ')).toBeNull();
  });

  it('7. parseContentBlocks on Fixture A finds exactly 2 subheads and leaves fenced/quoted ## alone', () => {
    const blocks = parseContentBlocks(FIXTURE_A);
    const subheadBlocks = blocks.filter(
      (b): b is Extract<NarrativeBlock, { kind: 'paragraph' }> =>
        b.kind === 'paragraph' && b.subhead !== undefined && b.subhead !== null,
    );
    expect(subheadBlocks).toHaveLength(2);
    expect(subheadBlocks[0]!.subhead).toMatchObject({ level: 2, text: 'Section One' });
    expect(subheadBlocks[1]!.subhead).toMatchObject({ level: 3, text: 'Detail' });

    const verseBlock = blocks.find((b) => b.kind === 'verse');
    expect(verseBlock).toBeDefined();
    const verseText = JSON.stringify(verseBlock);
    expect(verseText).toContain('## not a head');

    const quoteBlock = blocks.find((b) => b.kind === 'blockquote');
    expect(quoteBlock).toBeDefined();

    const fencePromoted = blocks.some(
      (b) => b.kind === 'paragraph' && b.subhead?.text === 'still code',
    );
    expect(fencePromoted).toBe(false);
  });

  it('8. a subhead line followed by a body line on the next line yields a subhead block then a paragraph block', () => {
    const blocks = parseContentBlocks('## Head\nbody line');
    const headIdx = blocks.findIndex((b) => b.kind === 'paragraph' && b.subhead?.text === 'Head');
    expect(headIdx).toBeGreaterThanOrEqual(0);
    const bodyBlock = blocks[headIdx + 1];
    expect(bodyBlock?.kind).toBe('paragraph');
    expect(JSON.stringify(bodyBlock)).toContain('body line');
  });

  it('9. extractSubheadings on Fixture A returns only the real level-2 subhead', () => {
    expect(extractSubheadings(FIXTURE_A, 0)).toEqual([{ text: 'Section One', anchor: 'ch1-h1' }]);
  });

  it('10. EPUB chapter XHTML for Fixture A has correct h2/h3, 6 body paragraphs and the js fence as code', async () => {
    const { zip } = await buildAndReadZip([{ id: 'c1', title: 'One', content: FIXTURE_A, order: 0 }]);
    const chapterXhtml = await zip.file('OEBPS/chapter-1.xhtml')!.async('string');
    expect(chapterXhtml).toContain('<h2 class="subhead" id="ch1-h1">');
    expect(chapterXhtml).toContain('<h3 class="subhead-3" id="ch1-h3-1">');
    // Body paragraphs only: total <p minus the chapter-number paragraph
    // (title 'One' with words-upper gives a 2-line heading). The ```js fence
    // renders as <pre class="code"> (Round 28), not a paragraph.
    const hasChapterNumber = chapterXhtml.includes('class="chapter-number"');
    expect(hasChapterNumber).toBe(true);
    const pCount = (chapterXhtml.match(/<p/g) ?? []).length;
    expect(pCount - (hasChapterNumber ? 1 : 0)).toBe(6);
    expect(chapterXhtml).toContain('<pre class="code">## code\n\n## still code</pre>');
  });

  it('11. EPUB CSS applies headingFontSize ratio to h2.subhead and h3.subhead-3 when subheadFontSize is unset', async () => {
    const { zip } = await buildAndReadZip(
      [{ id: 'c1', title: 'One', content: 'Body.', order: 0 }],
      { headingFontSize: 30, subheadFontSize: undefined },
    );
    const css = await zip.file('OEBPS/style.css')!.async('string');
    expect(css).toContain('h2.subhead');
    expect(css).toMatch(/h2\.subhead[^}]*font-size:\s*1\.3125em/);
    expect(css).toMatch(/h3\.subhead-3[^}]*font-size:\s*1\.05em/);
    expect(css).toMatch(/h3\.subhead-3[^}]*font-style:\s*italic/);
  });

  it('12. PDF orphan prevention breaks the page when a subhead is too close to the bottom', () => {
    const doc = new jsPDF();
    const finishPage = vi.fn();
    const newPage = vi.fn();
    const baseOpts: StyledParagraphOptions = {
      x: 54,
      y: 600 - 54 - 39,
      maxWidth: 400,
      lineHeight: 14,
      pageH: 600,
      margin: 54,
      bodyFont: 'helvetica',
      bodySize: 11,
      dropCaps: false,
      firstLineSmallCaps: false,
      paragraphIndent: false,
      sceneBreakOrnament: '* * *',
      finishPage,
      newPage,
    };
    renderStyledParagraphs(doc, '## Section\n\nBody text here.', baseOpts);
    expect(newPage).toHaveBeenCalledTimes(1);

    const finishPage2 = vi.fn();
    const newPage2 = vi.fn();
    renderStyledParagraphs(doc, '## Section\n\nBody text here.', {
      ...baseOpts,
      y: 100,
      finishPage: finishPage2,
      newPage: newPage2,
    });
    expect(newPage2).not.toHaveBeenCalled();
  });

  // ---------- Flourishes ----------

  it('13. FLOURISH_CATALOG ids match spec and each flourish SVG is valid', () => {
    const expectedIds: FlourishId[] = [
      'flourish-fleur',
      'flourish-ivy',
      'flourish-diamond',
      'flourish-scroll',
      'flourish-laurel',
      'flourish-deco',
      'flourish-star',
      'flourish-swirl',
    ];
    expect(FLOURISH_CATALOG.map((f) => f.id)).toEqual(expectedIds);

    for (const id of expectedIds) {
      const svg = getFlourishSvg(id);
      expect(svg).toBeTruthy();
      const doc = new DOMParser().parseFromString(svg!, 'image/svg+xml');
      expect(doc.querySelector('parsererror')).toBeNull();
      const root = doc.documentElement;
      expect(root.getAttribute('viewBox')).toBe('0 0 160 24');
      expect(svg).toContain('currentColor');
      expect(svg).not.toContain('<script');
    }
  });

  it('14. getFlourishSvg returns null for an unknown id', () => {
    expect(getFlourishSvg('nope')).toBeNull();
  });

  it('15. renderFlourishToDataUrl resolves to null in jsdom quickly', async () => {
    const start = Date.now();
    const result = await renderFlourishToDataUrl('flourish-fleur', '#000');
    expect(result).toBeNull();
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('16. buildPdf with fantasy-high and a scene break resolves via text fallback', async () => {
    const state = makeEpubState(
      [{ id: 'c1', title: 'One', content: 'a\n\n* * *\n\nb', order: 0 }],
      presetTheme('fantasy-high'),
    );
    const result = await buildPdf(state, '6x9');
    expect(result.pageCount).toBeGreaterThan(0);
  });

  it('17. renderStyledParagraphs draws the scene break flourish image at 120x18', () => {
    const doc = new jsPDF();
    const addImage = vi.spyOn(doc, 'addImage');
    const opts: StyledParagraphOptions = {
      x: 54,
      y: 200,
      maxWidth: 400,
      lineHeight: 14,
      pageH: 600,
      margin: 54,
      bodyFont: 'helvetica',
      bodySize: 11,
      dropCaps: false,
      firstLineSmallCaps: false,
      paragraphIndent: false,
      sceneBreakOrnament: '* * *',
      finishPage: vi.fn(),
      newPage: vi.fn(),
      sceneBreakFlourish: { dataUrl: ONE_PX_PNG },
    };
    renderStyledParagraphs(doc, 'a\n\n* * *\n\nb', opts);
    expect(addImage).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      120,
      18,
    );
  });

  it('18. buildEpub with fantasy-high and a scene break embeds the flourish SVG and figure', async () => {
    const { zip, names, xhtml } = await buildAndReadZip(
      [{ id: 'c1', title: 'One', content: 'a\n\n* * *\n\nb', order: 0 }],
      presetTheme('fantasy-high'),
    );
    expect(names).toContain('OEBPS/images/flourish.svg');
    const opf = await zip.file(Object.keys(zip.files).find((n) => n.endsWith('.opf'))!)!.async('string');
    expect(opf).toContain('img-flourish');
    expect(xhtml).toContain('fig-scene');
  });

  // ---------- Heading images ----------

  it('19. resolveHeadingImage resolves id/placement/width precedence', () => {
    const theme = {
      ...DEFAULT_THEMES[0]!,
      chapterHeadingImageId: 'theme-img',
      chapterHeadingImagePlacement: 'below-title',
      chapterHeadingImageWidth: 'full',
    } as ThemeSettings;

    expect(resolveHeadingImage({}, theme)).toEqual({
      imageId: 'theme-img',
      placement: 'below-title',
      width: 'full',
    });

    expect(resolveHeadingImage({ headingImageId: 'chapter-img' }, theme)).toEqual({
      imageId: 'chapter-img',
      placement: 'below-title',
      width: 'full',
    });

    expect(resolveHeadingImage({ headingImageId: '' }, theme)).toEqual({
      imageId: 'theme-img',
      placement: 'below-title',
      width: 'full',
    });

    expect(
      resolveHeadingImage({ headingImageId: 'chapter-img', headingImagePlacement: 'above-number' }, theme),
    ).toEqual({ imageId: 'chapter-img', placement: 'above-number', width: 'full' });

    const themeNoImg = { ...DEFAULT_THEMES[0]!, chapterHeadingImageId: undefined } as ThemeSettings;
    expect(resolveHeadingImage({}, themeNoImg)).toBeNull();
  });

  it('20. normalizeChapterHeadingFields strips invalid values and is JSON-stable', () => {
    const base = { id: 'c1', title: 'T', content: '', order: 0, includeInToc: true } as unknown as Chapter;

    const r1 = normalizeChapterHeadingFields({ ...base, headingImageId: null as unknown as string });
    expect(r1).not.toHaveProperty('headingImageId');

    const r2 = normalizeChapterHeadingFields({ ...base, headingImageId: '' });
    expect(r2).not.toHaveProperty('headingImageId');

    const r3 = normalizeChapterHeadingFields({ ...base, headingImageId: 'img1' });
    expect(r3.headingImageId).toBe('img1');

    const r4 = normalizeChapterHeadingFields({
      ...base,
      headingImagePlacement: 'sideways' as unknown as Chapter['headingImagePlacement'],
    });
    expect(r4).not.toHaveProperty('headingImagePlacement');

    expect(JSON.parse(JSON.stringify(r3))).toEqual(r3);
  });

  it('21. an invalid headingImageId is ignored by both exporters', async () => {
    const { zip } = await buildAndReadZip([
      { id: 'c1', title: 'One', content: 'Body.', order: 0, headingImageId: 'missing-id' },
    ]);
    const chapterXhtml = await zip.file('OEBPS/chapter-1.xhtml')!.async('string');
    expect(chapterXhtml).not.toContain('chapter-banner');

    const state = makeEpubState([
      { id: 'c1', title: 'One', content: 'Body.', order: 0, headingImageId: 'missing-id' },
    ]);
    const result = await buildPdf(state, '6x9');
    expect(result.pageCount).toBeGreaterThan(0);
  });

  it('22. a valid heading image is placed correctly for above / between / below', async () => {
    const pngBytes = Buffer.from(ONE_PX_PNG.split(',')[1]!, 'base64');
    await saveImageRecord({
      id: 'img-1',
      fileName: 'banner.png',
      mimeType: 'image/png',
      width: 1,
      height: 1,
      byteLength: pngBytes.length,
      aspectRatio: 1,
      addedAt: Date.now(),
      data: Uint8Array.from(pngBytes).buffer,
    });

    const above = await buildAndReadZip([
      {
        id: 'c1',
        title: 'One',
        content: 'Body.',
        order: 0,
        headingImageId: 'img-1',
        headingImagePlacement: 'above-number',
      },
    ]);
    const aboveXhtml = await above.zip.file('OEBPS/chapter-1.xhtml')!.async('string');
    const aboveBanner = aboveXhtml.indexOf('chapter-banner');
    const aboveNumber = aboveXhtml.indexOf('class="chapter-number"');
    expect(aboveBanner).toBeGreaterThanOrEqual(0);
    expect(aboveNumber).toBeGreaterThanOrEqual(0);
    expect(aboveBanner).toBeLessThan(aboveNumber);

    const between = await buildAndReadZip([
      {
        id: 'c1',
        title: 'One',
        content: 'Body.',
        order: 0,
        headingImageId: 'img-1',
        headingImagePlacement: 'between-number-and-title',
      },
    ]);
    const betweenXhtml = await between.zip.file('OEBPS/chapter-1.xhtml')!.async('string');
    const betweenNumber = betweenXhtml.indexOf('class="chapter-number"');
    const betweenBanner = betweenXhtml.indexOf('chapter-banner');
    const betweenH1 = betweenXhtml.indexOf('<h1');
    expect(betweenNumber).toBeGreaterThanOrEqual(0);
    expect(betweenBanner).toBeGreaterThan(betweenNumber);
    expect(betweenBanner).toBeLessThan(betweenH1);

    const below = await buildAndReadZip([
      {
        id: 'c1',
        title: 'One',
        content: 'Body.',
        order: 0,
        headingImageId: 'img-1',
        headingImagePlacement: 'below-title',
      },
    ]);
    const belowXhtml = await below.zip.file('OEBPS/chapter-1.xhtml')!.async('string');
    const belowH1Close = belowXhtml.indexOf('</h1>');
    const belowBanner = belowXhtml.indexOf('chapter-banner');
    expect(belowH1Close).toBeGreaterThanOrEqual(0);
    expect(belowBanner).toBeGreaterThan(belowH1Close);
  });

  // ---------- Presets and migration ----------

  it('23. DEFAULT_THEMES has 26 unique ids in table order', () => {
    expect(DEFAULT_THEMES.length).toBe(26);
    const ids = DEFAULT_THEMES.map((t) => t.id);
    expect(new Set(ids).size).toBe(26);
    expect(ids).toEqual(PRESET_GROUPS.flatMap((g) => [...g.ids]));
  });

  it('24. every preset font (body/heading/subhead) is a key of FONT_FILES', () => {
    for (const theme of DEFAULT_THEMES) {
      expect(Object.keys(FONT_FILES)).toContain(theme.bodyFont);
      expect(Object.keys(FONT_FILES)).toContain(theme.headingFont);
      if (theme.subheadFont) {
        expect(Object.keys(FONT_FILES)).toContain(theme.subheadFont);
      }
    }
  });

  it('25. every flourish-type preset has a valid flourish id and a non-empty ornament fallback', () => {
    const flourishIds = new Set<string>(FLOURISH_CATALOG.map((f) => f.id));
    for (const theme of DEFAULT_THEMES) {
      if (theme.sceneBreakType === 'flourish') {
        expect(theme.sceneBreakFlourishId).toBeTruthy();
        expect(flourishIds.has(theme.sceneBreakFlourishId!)).toBe(true);
        expect(theme.sceneBreakOrnament).toBeTruthy();
        expect(theme.sceneBreakOrnament.length).toBeGreaterThan(0);
      }
    }
  });

  it('26. DEFAULT_THEMES serializes under 30000 characters', () => {
    expect(JSON.stringify(DEFAULT_THEMES).length).toBeLessThan(30000);
  });

  it('27. migrateThemeState remaps legacy ids for active/override/series and keeps custom themes after built-ins', () => {
    const legacySerifModern = { ...DEFAULT_THEMES[0]!, id: 'serif-modern' };
    const legacyRomance = { ...DEFAULT_THEMES[0]!, id: 'romance' };
    const customTheme = { ...DEFAULT_THEMES[0]!, id: 'my-custom-theme', bodyFont: DEFAULT_THEMES[0]!.bodyFont };

    const input = {
      themes: [legacySerifModern, legacyRomance, customTheme],
      activeThemeId: 'serif-modern' as unknown as ThemeSettings['id'],
      books: [{ id: 'b1', themeOverride: 'romance' } as unknown as AppState['books'][number]],
      series: [{ id: 's1', theme: 'serif-modern' } as unknown as AppState['series'][number]],
    };

    const result = migrateThemeState(input);

    expect(result.activeThemeId).toBe('literary-classical');
    expect(result.books[0]!.themeOverride).toBe('romance-regency');
    expect(result.series[0]!.theme).toBe('literary-classical');

    const ids = result.themes.map((t) => t.id);
    expect(ids).not.toContain('serif-modern');
    expect(ids).not.toContain('romance');

    expect(ids.slice(0, 26)).toEqual(DEFAULT_THEMES.map((t) => t.id));
    expect(ids.slice(26)).toEqual(['my-custom-theme']);
  });

  it('28. migrateThemeState falls back to modern-minimal for an unknown activeThemeId', () => {
    const input = {
      themes: [...DEFAULT_THEMES],
      activeThemeId: 'ghost' as unknown as ThemeSettings['id'],
      books: [],
      series: [],
    };
    const result = migrateThemeState(input);
    expect(result.activeThemeId).toBe('modern-minimal');
  });

  it('29. migrateThemeState carries behaviour keys but not look fields through the legacy serif-modern mapping', () => {
    const legacySerifModern = {
      ...DEFAULT_THEMES[0]!,
      id: 'serif-modern',
      rectoChapterStarts: true,
      headingFontSize: 999,
    };
    const input = {
      themes: [legacySerifModern],
      activeThemeId: 'modern-minimal' as unknown as ThemeSettings['id'],
      books: [],
      series: [],
    };
    const result = migrateThemeState(input);
    const mapped = result.themes.find((t) => t.id === 'literary-classical')!;
    const fresh = DEFAULT_THEMES.find((t) => t.id === 'literary-classical')!;
    expect(mapped.rectoChapterStarts).toBe(true);
    expect(mapped.headingFontSize).toBe(fresh.headingFontSize);
    expect(mapped.headingFontSize).not.toBe(999);
  });

  it('30. migrateThemeState resets an unedited pre-fix stored preset but keeps a user-edited one', () => {
    const modernMinimal = DEFAULT_THEMES.find((t) => t.id === 'modern-minimal')!;
    const storedUnedited = { ...modernMinimal, paragraphIndent: false, rectoChapterStarts: true };
    const fantasyHigh = DEFAULT_THEMES.find((t) => t.id === 'fantasy-high')!;
    const storedEdited = { ...fantasyHigh, bodyFontSize: 99, paragraphIndent: false };
    const input = {
      themes: [storedUnedited, storedEdited],
      activeThemeId: 'modern-minimal' as unknown as ThemeSettings['id'],
      books: [],
      series: [],
    };
    const result = migrateThemeState(input);
    const reset = result.themes.find((t) => t.id === 'modern-minimal')!;
    expect(reset.paragraphIndent).toBe(true);
    expect(reset.rectoChapterStarts).toBe(true);
    const kept = result.themes.find((t) => t.id === 'fantasy-high')!;
    expect(kept.bodyFontSize).toBe(99);
    expect(kept.paragraphIndent).toBe(false);
  });

  it('14a. PDF subhead branch uses h2Size for level 2 and h2Size*0.8 for level 3', () => {
    // setFontSize is also called for body text (11pt via widthOf), so each
    // render gets its own capture and asserts by presence/absence, not index.
    const subheadOpts = (finishPage: () => void, newPage: () => void): StyledParagraphOptions => ({
      x: 54,
      y: 100,
      maxWidth: 400,
      lineHeight: 14,
      pageH: 600,
      margin: 54,
      bodyFont: 'helvetica',
      bodySize: 11,
      dropCaps: false,
      firstLineSmallCaps: false,
      paragraphIndent: false,
      sceneBreakOrnament: '* * *',
      finishPage,
      newPage,
      subhead: { font: 'helvetica', h2Size: 25, align: 'left', smallCaps: false },
    });
    const doc2 = new jsPDF();
    const sizes2: number[] = [];
    const spy2 = vi.spyOn(doc2, 'setFontSize').mockImplementation(((n: number) => {
      sizes2.push(n);
      return doc2;
    }) as typeof doc2.setFontSize);
    renderStyledParagraphs(doc2, '## Head', subheadOpts(vi.fn(), vi.fn()));
    spy2.mockRestore();
    expect(sizes2).toContain(25);
    expect(sizes2).not.toContain(20);

    const doc3 = new jsPDF();
    const sizes3: number[] = [];
    const spy3 = vi.spyOn(doc3, 'setFontSize').mockImplementation(((n: number) => {
      sizes3.push(n);
      return doc3;
    }) as typeof doc3.setFontSize);
    renderStyledParagraphs(doc3, '### Detail', subheadOpts(vi.fn(), vi.fn()));
    spy3.mockRestore();
    expect(sizes3).toContain(20);
    expect(sizes3).not.toContain(25);
  });

  it('14b. theme-wide chapterHeadingImageId produces a banner in EPUB and PDF', async () => {
    const pngBytes = Buffer.from(ONE_PX_PNG.split(',')[1]!, 'base64');
    await saveImageRecord({
      id: 'img-1',
      fileName: 'banner.png',
      mimeType: 'image/png',
      width: 1,
      height: 1,
      byteLength: pngBytes.length,
      aspectRatio: 1,
      addedAt: Date.now(),
      data: Uint8Array.from(pngBytes).buffer,
    });
    const { zip } = await buildAndReadZip(
      [{ id: 'c1', title: 'One', content: 'Body.', order: 0 }],
      { chapterHeadingImageId: 'img-1' },
    );
    const chapterXhtml = await zip.file('OEBPS/chapter-1.xhtml')!.async('string');
    expect(chapterXhtml).toContain('chapter-banner');

    const state = makeEpubState(
      [{ id: 'c1', title: 'One', content: 'Body.', order: 0 }],
      { chapterHeadingImageId: 'img-1' },
    );
    const result = await buildPdf(state, '6x9');
    expect(result.pageCount).toBeGreaterThan(0);
    expect(result.warnings.some((w) => w.includes('img-1'))).toBe(false);
  });

  it('14d. shipped PDF (not just pass 1) draws the chapter heading banner', async () => {
    const pngBytes = Buffer.from(ONE_PX_PNG.split(',')[1]!, 'base64');
    await saveImageRecord({
      id: 'img-1',
      fileName: 'banner.png',
      mimeType: 'image/png',
      width: 1,
      height: 1,
      byteLength: pngBytes.length,
      aspectRatio: 1,
      addedAt: Date.now(),
      data: Uint8Array.from(pngBytes).buffer,
    });
    const state = makeEpubState(
      [{ id: 'c1', title: 'One', content: 'Body.', order: 0 }],
      { chapterHeadingImageId: 'img-1' },
    );
    const addImageSpy = vi.spyOn(
      jsPDF.API as unknown as { addImage: (...args: unknown[]) => unknown },
      'addImage',
    );
    await buildPdf(state, '6x9');
    const bannerCalls = addImageSpy.mock.calls.filter(
      (c) => (c[0] as unknown as string) === ONE_PX_PNG,
    );
    addImageSpy.mockRestore();
    expect(bannerCalls.length).toBe(2);
  });

  it('14e. all three banner placements draw in the shipped PDF, not just pass 1', async () => {
    const ids = ['img-above', 'img-between', 'img-below'];
    for (const id of ids) {
      const pngBytes = Buffer.from(ONE_PX_PNG.split(',')[1]!, 'base64');
      await saveImageRecord({
        id,
        fileName: id + '.png',
        mimeType: 'image/png',
        width: 1,
        height: 1,
        byteLength: pngBytes.length,
        aspectRatio: 1,
        addedAt: Date.now(),
        data: Uint8Array.from(pngBytes).buffer,
      });
    }
    const state = makeEpubState(
      [
        { id: 'c1', title: 'One', content: 'Body.', order: 0, headingImageId: 'img-above', headingImagePlacement: 'above-number' },
        { id: 'c2', title: 'Two', content: 'Body.', order: 1, headingImageId: 'img-between', headingImagePlacement: 'between-number-and-title' },
        { id: 'c3', title: 'Three', content: 'Body.', order: 2, headingImageId: 'img-below', headingImagePlacement: 'below-title' },
      ],
      {},
    );
    const addImageSpy = vi.spyOn(
      jsPDF.API as unknown as { addImage: (...args: unknown[]) => unknown },
      'addImage',
    );
    await buildPdf(state, '6x9');
    const bannerCalls = addImageSpy.mock.calls.filter(
      (c) => typeof (c[0] as unknown) === 'string' && (c[0] as unknown as string).startsWith('data:image/png;base64,'),
    );
    addImageSpy.mockRestore();
    expect(bannerCalls.length).toBe(6);
  });

  it('14c. buildPdf with accessible-dyslexic preset resolves with pageCount > 0', async () => {
    const state = makeEpubState(
      [{ id: 'c1', title: 'One', content: 'Body.', order: 0 }],
      presetTheme('accessible-dyslexic'),
    );
    const result = await buildPdf(state, '6x9');
    expect(result.pageCount).toBeGreaterThan(0);
  });
});
