import { BookPart, BookSettings, Chapter, HeadingImagePlacement, HeadingImageWidth, SeriesSettings, ThemeId, ThemeSettings } from './types';

// ---------------------------------------------------------------------------
// Base values. Literal copy of the old modern-minimal preset, minus id/name/fonts.
// ---------------------------------------------------------------------------

const PRESET_BASE: Omit<ThemeSettings, 'id' | 'name' | 'bodyFont' | 'headingFont'> = {
  bodyFontSize: 16,
  headingFontSize: 24,
  lineSpacing: 1.7,
  paragraphIndent: true,
  dropCaps: false,
  sceneBreakOrnament: '* * *',
  sceneBreakType: 'text',
  chapterHeadingStyle: 'left',
  chapterNumberFormat: 'words-title',
  gutterMargin: 0,
  rectoChapterStarts: false,
  includeVisualToc: true,
  runningHeader: true,
  runningFooter: false,
  pageNumbers: true,
  headerStyle: 'mirrored',
  pageNumberPosition: 'outside',
  firstLineSmallCaps: false,
  textColor: '#1a1a1a',
  backgroundColor: '#ffffff',
  marginTop: 72,
  marginBottom: 72,
  marginLeft: 72,
  marginRight: 72,
  justifyText: true,
};

function makePreset(
  p: Pick<
    ThemeSettings,
    | 'id'
    | 'name'
    | 'headingFont'
    | 'bodyFont'
    | 'chapterHeadingStyle'
    | 'dropCaps'
    | 'firstLineSmallCaps'
    | 'sceneBreakOrnament'
    | 'sceneBreakType'
  > &
    Partial<ThemeSettings>,
): ThemeSettings {
  return { ...PRESET_BASE, ...p };
}

export const DEFAULT_THEMES: ThemeSettings[] = [
  makePreset({
    id: 'fantasy-high',
    name: 'High Fantasy / Elderwood',
    headingFont: 'Cinzel',
    bodyFont: 'Cormorant Garamond',
    chapterHeadingStyle: 'ornate',
    dropCaps: true,
    firstLineSmallCaps: false,
    sceneBreakOrnament: '❦',
    sceneBreakType: 'flourish',
    sceneBreakFlourishId: 'flourish-ivy',
    chapterNumberFormat: 'words-upper',
    textColor: '#1F1A14',
    backgroundColor: '#FBF7EF',
  }),
  makePreset({
    id: 'fantasy-grimdark',
    name: 'Grimdark / Obsidian',
    headingFont: 'Fraunces',
    bodyFont: 'Bitter',
    chapterHeadingStyle: 'centered',
    dropCaps: true,
    firstLineSmallCaps: false,
    sceneBreakOrnament: '◆◆◆',
    sceneBreakType: 'flourish',
    sceneBreakFlourishId: 'flourish-diamond',
    chapterNumberFormat: 'arabic',
    textColor: '#111111',
    backgroundColor: '#F4F2EF',
  }),
  makePreset({
    id: 'fantasy-mythic',
    name: 'Mythic Legend',
    headingFont: 'Philosopher',
    bodyFont: 'EB Garamond',
    chapterHeadingStyle: 'ornate',
    dropCaps: true,
    firstLineSmallCaps: false,
    sceneBreakOrnament: '❦',
    sceneBreakType: 'flourish',
    sceneBreakFlourishId: 'flourish-scroll',
    chapterNumberFormat: 'roman',
    textColor: '#1F1A14',
    backgroundColor: '#FBF7EF',
  }),
  makePreset({
    id: 'romance-regency',
    name: 'Regency Blossom',
    headingFont: 'Cormorant Garamond',
    bodyFont: 'EB Garamond',
    // Geometry kept from the old 'romance' preset (this is its migration
    // target): same pagination for existing romance books.
    bodyFontSize: 15,
    headingFontSize: 30,
    lineSpacing: 1.65,
    paragraphIndent: true,
    marginTop: 80,
    marginBottom: 80,
    marginLeft: 80,
    marginRight: 80,
    chapterHeadingStyle: 'ornate',
    dropCaps: true,
    firstLineSmallCaps: false,
    sceneBreakOrnament: '❦',
    sceneBreakType: 'flourish',
    sceneBreakFlourishId: 'flourish-fleur',
    chapterNumberFormat: 'words-title',
    textColor: '#2A1F1F',
    backgroundColor: '#FDF8F5',
  }),
  makePreset({
    id: 'romance-contemporary',
    name: 'Contemporary Velvet',
    headingFont: 'Playfair Display',
    bodyFont: 'Lato',
    chapterHeadingStyle: 'centered',
    dropCaps: true,
    firstLineSmallCaps: false,
    sceneBreakOrnament: '* * *',
    sceneBreakType: 'flourish',
    sceneBreakFlourishId: 'flourish-swirl',
    chapterNumberFormat: 'arabic',
  }),
  makePreset({
    id: 'romance-dark',
    name: 'Dark Romance / Nocturne',
    headingFont: 'DM Serif Display',
    bodyFont: 'Alegreya',
    chapterHeadingStyle: 'centered',
    dropCaps: true,
    firstLineSmallCaps: false,
    sceneBreakOrnament: '❧',
    sceneBreakType: 'text',
    chapterNumberFormat: 'words-upper',
    textColor: '#1A1416',
    backgroundColor: '#F7F4F4',
  }),
  makePreset({
    id: 'thriller-noir',
    name: 'Noir Detective',
    headingFont: 'Oswald',
    bodyFont: 'Source Serif 4',
    chapterHeadingStyle: 'left',
    dropCaps: false,
    firstLineSmallCaps: false,
    sceneBreakOrnament: '—',
    sceneBreakType: 'text',
    chapterNumberFormat: 'arabic',
    textColor: '#111111',
    backgroundColor: '#FFFFFF',
  }),
  makePreset({
    id: 'thriller-coldcase',
    name: 'Cold Case / Dossier',
    headingFont: 'IBM Plex Serif',
    bodyFont: 'IBM Plex Serif',
    chapterHeadingStyle: 'left',
    dropCaps: false,
    firstLineSmallCaps: false,
    sceneBreakOrnament: '* * *',
    sceneBreakType: 'text',
    chapterNumberFormat: 'arabic',
    textColor: '#1A1A1A',
    backgroundColor: '#F7F5F0',
  }),
  makePreset({
    id: 'thriller-shadow',
    name: 'Psychological Shadow',
    headingFont: 'Montserrat',
    bodyFont: 'Merriweather',
    chapterHeadingStyle: 'centered',
    dropCaps: false,
    firstLineSmallCaps: false,
    sceneBreakOrnament: '* * *',
    sceneBreakType: 'flourish',
    sceneBreakFlourishId: 'flourish-deco',
    chapterNumberFormat: 'words-upper',
  }),
  makePreset({
    id: 'literary-classical',
    name: 'Classical Folio',
    headingFont: 'Libre Baskerville',
    bodyFont: 'Libre Baskerville',
    // Geometry kept from the old 'serif-modern' preset (migration target).
    bodyFontSize: 15,
    headingFontSize: 26,
    lineSpacing: 1.6,
    paragraphIndent: true,
    marginTop: 80,
    marginBottom: 80,
    marginLeft: 80,
    marginRight: 80,
    chapterHeadingStyle: 'centered',
    dropCaps: true,
    firstLineSmallCaps: true,
    sceneBreakOrnament: '❦',
    sceneBreakType: 'flourish',
    sceneBreakFlourishId: 'flourish-fleur',
    chapterNumberFormat: 'words-title',
  }),
  makePreset({
    id: 'literary-victorian',
    name: 'Victorian Legacy',
    headingFont: 'Playfair Display',
    bodyFont: 'Crimson Text',
    chapterHeadingStyle: 'ornate',
    dropCaps: true,
    firstLineSmallCaps: false,
    sceneBreakOrnament: '❦',
    sceneBreakType: 'flourish',
    sceneBreakFlourishId: 'flourish-scroll',
    chapterNumberFormat: 'roman',
  }),
  makePreset({
    id: 'literary-press',
    name: 'Parisian Press',
    headingFont: 'GFS Didot',
    bodyFont: 'Gentium Book Basic',
    chapterHeadingStyle: 'centered',
    dropCaps: false,
    firstLineSmallCaps: true,
    sceneBreakOrnament: '⁂',
    sceneBreakType: 'text',
    chapterNumberFormat: 'words-upper',
  }),
  makePreset({
    id: 'scifi-stellar',
    name: 'Deep Space / Stellar',
    headingFont: 'Cabin',
    bodyFont: 'Roboto',
    chapterHeadingStyle: 'left',
    dropCaps: false,
    firstLineSmallCaps: false,
    sceneBreakOrnament: '★★★',
    sceneBreakType: 'flourish',
    sceneBreakFlourishId: 'flourish-star',
    chapterNumberFormat: 'arabic',
  }),
  makePreset({
    id: 'scifi-cyber',
    name: 'Cybertech Matrix',
    headingFont: 'Zilla Slab',
    bodyFont: 'Karla',
    chapterHeadingStyle: 'left',
    dropCaps: false,
    firstLineSmallCaps: false,
    sceneBreakOrnament: '***',
    sceneBreakType: 'text',
    chapterNumberFormat: 'arabic',
  }),
  makePreset({
    id: 'scifi-solaris',
    name: 'Solaris Odyssey',
    headingFont: 'Josefin Sans',
    bodyFont: 'Inter',
    chapterHeadingStyle: 'centered',
    dropCaps: false,
    firstLineSmallCaps: false,
    sceneBreakOrnament: '◆◆◆',
    sceneBreakType: 'text',
    lineSpacing: 1.7,
    chapterNumberFormat: 'words-upper',
  }),
  makePreset({
    id: 'nonfiction-executive',
    name: 'Executive Brief',
    headingFont: 'Inter',
    bodyFont: 'Libre Franklin',
    chapterHeadingStyle: 'left',
    dropCaps: false,
    firstLineSmallCaps: false,
    sceneBreakOrnament: '—',
    sceneBreakType: 'text',
    paragraphIndent: false,
    chapterNumberFormat: 'arabic',
    subheadStyle: 'left',
    subheadFontSize: 20,
  }),
  makePreset({
    id: 'nonfiction-memoir',
    name: 'Personal Journey',
    headingFont: 'Lora',
    bodyFont: 'Lora',
    chapterHeadingStyle: 'centered',
    dropCaps: false,
    firstLineSmallCaps: false,
    sceneBreakOrnament: '❦',
    sceneBreakType: 'text',
    lineSpacing: 1.65,
    chapterNumberFormat: 'words-title',
  }),
  makePreset({
    id: 'nonfiction-academic',
    name: 'Academic Ledger',
    headingFont: 'Source Serif 4',
    bodyFont: 'Source Serif 4',
    chapterHeadingStyle: 'centered',
    dropCaps: false,
    firstLineSmallCaps: false,
    sceneBreakOrnament: '* * *',
    sceneBreakType: 'text',
    chapterNumberFormat: 'arabic',
    subheadStyle: 'small-caps',
  }),
  makePreset({
    id: 'poetry-lyric',
    name: 'Lyric Verse',
    headingFont: 'Cormorant Garamond',
    bodyFont: 'Crimson Text',
    chapterHeadingStyle: 'centered',
    dropCaps: false,
    paragraphIndent: false,
    firstLineSmallCaps: false,
    sceneBreakOrnament: '❦',
    sceneBreakType: 'text',
    lineSpacing: 1.8,
    chapterNumberFormat: 'title-only',
  }),
  makePreset({
    id: 'poetry-anthology',
    name: 'Anthology Press',
    headingFont: 'Unna',
    bodyFont: 'Alegreya',
    chapterHeadingStyle: 'centered',
    dropCaps: false,
    paragraphIndent: false,
    firstLineSmallCaps: false,
    sceneBreakOrnament: '⁂',
    sceneBreakType: 'text',
    chapterNumberFormat: 'roman',
  }),
  makePreset({
    id: 'poetry-minimal',
    name: 'Minimal Ode',
    headingFont: 'Raleway',
    bodyFont: 'Lato',
    chapterHeadingStyle: 'centered',
    dropCaps: false,
    paragraphIndent: false,
    firstLineSmallCaps: false,
    sceneBreakOrnament: '—',
    sceneBreakType: 'text',
    chapterNumberFormat: 'title-only',
  }),
  makePreset({
    id: 'modern-minimal',
    name: 'Modern Minimal',
    headingFont: 'Inter',
    bodyFont: 'Lato',
    chapterHeadingStyle: 'left',
    dropCaps: false,
    firstLineSmallCaps: false,
    sceneBreakOrnament: '* * *',
    sceneBreakType: 'text',
  }),
  makePreset({
    id: 'minimal-swiss',
    name: 'Swiss Precision',
    headingFont: 'Inter',
    bodyFont: 'Inter',
    chapterHeadingStyle: 'left',
    dropCaps: false,
    firstLineSmallCaps: false,
    sceneBreakOrnament: '—',
    sceneBreakType: 'text',
    paragraphIndent: false,
    chapterNumberFormat: 'arabic',
  }),
  makePreset({
    id: 'minimal-nordic',
    name: 'Nordic Studio',
    headingFont: 'Poppins',
    bodyFont: 'Open Sans',
    chapterHeadingStyle: 'centered',
    dropCaps: false,
    firstLineSmallCaps: false,
    sceneBreakOrnament: '* * *',
    sceneBreakType: 'text',
    chapterNumberFormat: 'words-title',
  }),
  makePreset({
    id: 'accessible-dyslexic',
    name: 'OpenDyslexic Reader',
    headingFont: 'Atkinson Hyperlegible',
    bodyFont: 'OpenDyslexic',
    chapterHeadingStyle: 'left',
    dropCaps: false,
    firstLineSmallCaps: false,
    sceneBreakOrnament: '—',
    sceneBreakType: 'text',
    lineSpacing: 1.8,
    paragraphIndent: false,
    chapterNumberFormat: 'arabic',
    textColor: '#1A1A1A',
    backgroundColor: '#FAF8F5',
    bodyFontSize: 16,
    headingFontSize: 22,
    justifyText: false,
  }),
  makePreset({
    id: 'accessible-hyperlegible',
    name: 'Atkinson Hyperlegible',
    headingFont: 'Atkinson Hyperlegible',
    bodyFont: 'Atkinson Hyperlegible',
    chapterHeadingStyle: 'left',
    dropCaps: false,
    firstLineSmallCaps: false,
    sceneBreakOrnament: '* * *',
    sceneBreakType: 'text',
    lineSpacing: 1.75,
    paragraphIndent: false,
    chapterNumberFormat: 'arabic',
    textColor: '#000000',
    backgroundColor: '#FFFFFF',
    bodyFontSize: 16,
    headingFontSize: 24,
    justifyText: false,
  }),
];

export const PRESET_GROUPS: ReadonlyArray<{ code: string; label: string; ids: ReadonlyArray<ThemeId> }> = [
  { code: '01', label: 'FANTASY', ids: ['fantasy-high', 'fantasy-grimdark', 'fantasy-mythic'] },
  { code: '02', label: 'ROMANCE', ids: ['romance-regency', 'romance-contemporary', 'romance-dark'] },
  { code: '03', label: 'THRILLER', ids: ['thriller-noir', 'thriller-coldcase', 'thriller-shadow'] },
  { code: '04', label: 'LITERARY', ids: ['literary-classical', 'literary-victorian', 'literary-press'] },
  { code: '05', label: 'SCI-FI', ids: ['scifi-stellar', 'scifi-cyber', 'scifi-solaris'] },
  { code: '06', label: 'NON-FICTION', ids: ['nonfiction-executive', 'nonfiction-memoir', 'nonfiction-academic'] },
  { code: '07', label: 'POETRY', ids: ['poetry-lyric', 'poetry-anthology', 'poetry-minimal'] },
  { code: '08', label: 'MINIMALIST', ids: ['modern-minimal', 'minimal-swiss', 'minimal-nordic'] },
  { code: '09', label: 'ACCESSIBLE & DYSLEXIA', ids: ['accessible-dyslexic', 'accessible-hyperlegible'] },
];

// ---------------------------------------------------------------------------
// Legacy id migration
// ---------------------------------------------------------------------------

export const LEGACY_THEME_ID_MAP: Readonly<Record<string, ThemeId>> = {
  'serif-modern': 'literary-classical',
  romance: 'romance-regency',
};

export function resolveThemeId(id: ThemeId): ThemeId {
  return LEGACY_THEME_ID_MAP[id] ?? id;
}

export function migrateThemeState<
  S extends {
    themes: ThemeSettings[];
    activeThemeId: ThemeId;
    books: BookSettings[];
    series: SeriesSettings[];
  },
>(s: S): S {
  const builtInIds = new Set(DEFAULT_THEMES.map((t) => t.id));
  const stored = new Map((s.themes ?? []).map((t) => [t.id, t]));
  // Legacy ids (serif-modern, romance) are dropped below, but a user on an
  // old theme may have changed behaviour-only settings (recto starts, TOC,
  // page numbers) that no preset defines as look. Carry those onto the
  // fresh preset the legacy id maps to. Fonts, sizes, spacing, margins,
  // colors, ornaments, and flourish ids are NOT carried: the new preset's
  // look is the point of the migration.
  const LEGACY_BEHAVIOUR_KEYS = ['rectoChapterStarts', 'includeVisualToc', 'pageNumbers', 'pageNumberPosition'] as const;
  const legacyCarry = new Map<ThemeId, Partial<ThemeSettings>>();
  for (const t of s.themes ?? []) {
    const mapped = LEGACY_THEME_ID_MAP[t.id];
    if (mapped) {
      const carry: Partial<ThemeSettings> = {};
      for (const k of LEGACY_BEHAVIOUR_KEYS) {
        if (Object.prototype.hasOwnProperty.call(t, k)) {
          (carry as Record<string, unknown>)[k] = (t as unknown as Record<string, unknown>)[k];
        }
      }
      legacyCarry.set(mapped, carry);
    }
  }
  // Push 4 fix round 2 (David: reset unedited presets): a stored built-in
  // is UNEDITED when it matches the fresh preset on every field except
  // paragraphIndent (the fix-1 flip: false -> true) and the behaviour keys
  // below. Such a copy is the pre-fix definition, not a user choice, so its
  // look is replaced with the fresh preset while any behaviour keys the
  // stored copy has are carried over. Any other look-field difference means
  // the user edited it — keep stored as-is.
  const isUneditedStoredPreset = (storedTheme: ThemeSettings, fresh: ThemeSettings): boolean => {
    const keys = new Set([...Object.keys(storedTheme), ...Object.keys(fresh)]);
    for (const k of keys) {
      if (k === 'paragraphIndent') continue;
      if ((LEGACY_BEHAVIOUR_KEYS as readonly string[]).includes(k)) continue;
      if ((storedTheme as unknown as Record<string, unknown>)[k] !== (fresh as unknown as Record<string, unknown>)[k]) return false;
    }
    return true;
  };
  const storedBehaviour = (storedTheme: ThemeSettings): Partial<ThemeSettings> => {
    const carry: Partial<ThemeSettings> = {};
    for (const k of LEGACY_BEHAVIOUR_KEYS) {
      if (Object.prototype.hasOwnProperty.call(storedTheme, k)) {
        (carry as Record<string, unknown>)[k] = (storedTheme as unknown as Record<string, unknown>)[k];
      }
    }
    return carry;
  };
  // Stored non-legacy built-ins are kept as-is, NOT replaced with fresh
  // clones, UNLESS they are unedited pre-fix copies (see above): UPDATE_THEME
  // has no built-in guard, and OutputPanel (recto, TOC flags) and FontManager
  // (deleted-font fallback) write real user choices onto the active theme
  // object even when it is a built-in preset. Replacing edited ones on load
  // would silently reset those choices every launch. New Phase 4 fields are
  // all optional with ?? fallbacks, so stored old objects keep working
  // without them. Legacy ids are dropped (their references remap below);
  // missing built-ins are added fresh.
  const themes = [
    ...DEFAULT_THEMES.map((t) => {
      const storedTheme = stored.get(t.id);
      if (storedTheme && isUneditedStoredPreset(storedTheme, t)) {
        return { ...t, ...storedBehaviour(storedTheme) };
      }
      if (storedTheme) return { ...storedTheme };
      if (legacyCarry.has(t.id)) return { ...t, ...legacyCarry.get(t.id)! };
      return { ...t };
    }),
    ...(s.themes ?? []).filter(
      (t) => !builtInIds.has(t.id) && !Object.prototype.hasOwnProperty.call(LEGACY_THEME_ID_MAP, t.id),
    ),
  ];
  const activeThemeId0 = resolveThemeId(s.activeThemeId);
  const books = (s.books ?? []).map((b) => ({
    ...b,
    themeOverride:
      b.themeOverride === null || b.themeOverride === undefined
        ? b.themeOverride
        : resolveThemeId(b.themeOverride),
  }));
  const series = (s.series ?? []).map((sr) => ({ ...sr, theme: resolveThemeId(sr.theme) }));
  const activeThemeId = themes.some((t) => t.id === activeThemeId0) ? activeThemeId0 : 'modern-minimal';
  return { ...s, themes, activeThemeId, books, series };
}

export function normalizeChapterHeadingFields(ch: Chapter): Chapter {
  const copy: Chapter = { ...ch };
  if (typeof copy.headingImageId !== 'string' || copy.headingImageId === '') {
    delete copy.headingImageId;
  }
  if (
    copy.headingImagePlacement !== 'above-number' &&
    copy.headingImagePlacement !== 'between-number-and-title' &&
    copy.headingImagePlacement !== 'below-title'
  ) {
    delete copy.headingImagePlacement;
  }
  return copy;
}

export const TITLE_FONT_RECOMMENDATIONS: string[] = [
  'Playfair Display',
  'Cormorant Garamond',
  'EB Garamond',
  'Libre Baskerville',
  'Merriweather',
  'Lora',
  'Cinzel',
  'Josefin Sans',
  'Raleway',
  'Crimson Text',
  'Atkinson Hyperlegible',
  'OpenDyslexic',
];

export const BODY_FONT_RECOMMENDATIONS: string[] = [
  'Libre Baskerville',
  'Merriweather',
  'EB Garamond',
  'Lora',
  'Crimson Text',
  'Source Serif 4',
  'Cormorant Garamond',
  'Lato',
  'Inter',
  'Noto Serif',
  'Atkinson Hyperlegible',
  'OpenDyslexic',
];

export function resolveSubheadStyle(theme: ThemeSettings, level: 2 | 3):
  { fontFamily: string; sizePx: number; align: 'left' | 'center'; smallCaps: boolean } {
  const h2 = theme.subheadFontSize ?? theme.headingFontSize * 0.7;
  const size = level === 2 ? h2 : h2 * 0.8;
  return {
    fontFamily: theme.subheadFont || theme.headingFont,
    sizePx: Math.round(size * 100) / 100,
    align: theme.subheadStyle === 'centered' ? 'center' : 'left',
    smallCaps: theme.subheadStyle === 'small-caps',
  };
}

export function resolveHeadingImage(
  chapter: Pick<Chapter, 'headingImageId' | 'headingImagePlacement'>,
  theme: ThemeSettings,
): { imageId: string; placement: HeadingImagePlacement; width: HeadingImageWidth } | null {
  const imageId = chapter.headingImageId || theme.chapterHeadingImageId;
  if (!imageId) return null;
  return {
    imageId,
    placement: chapter.headingImagePlacement ?? theme.chapterHeadingImagePlacement ?? 'above-number',
    width: theme.chapterHeadingImageWidth ?? 'spot',
  };
}
