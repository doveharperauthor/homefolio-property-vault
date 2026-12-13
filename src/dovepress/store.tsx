import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useReducer,
  useEffect,
  useRef,
  useState,
  ReactNode,
} from 'react';
import {
  AppState,
  BookPart,
  FrontMatter,
  Chapter,
  CoverImage,
  ThemeSettings,
  SeriesSettings,
  BookSettings,
  ViewMode,
  DeviceMode,
  ThemeId,
} from './types';
import { DEFAULT_THEMES, migrateThemeState, normalizeChapterHeadingFields } from './themes';
import { logger } from './logger';
import { TRIM_SIZES, type TrimSize } from './export';
import { loadNativeState, probeNativePlatformState, saveNativeState } from './nativeStorage';
import {
  AppError,
  ERR_IMAGE_MIGRATION_FAILED,
  ERR_NATIVE_SAVE_FAILED,
  ERR_STORAGE_QUOTA_EXCEEDED,
  ERR_STORAGE_SAVE_FAILED,
} from './errors';
import { hasLegacyCoverDataUrl, migrateLegacyCover } from './coverMigration';
import {
  HistoryContext,
  createHistoryEntry,
  pushEntry,
  setActiveHistorySnapshot,
  type HistoryEntry,
  type HistoryState,
} from './historyStore';
import {
  SaveStatusContext,
  createSaveTracking,
  deriveSaveStatus,
  sameSaveStatusValue,
  type SaveStatusValue,
  type SaveTracking,
} from './saveStatus';

// ---------------------------------------------------------------------------
// Action types
// ---------------------------------------------------------------------------

export type AppAction =
  | { type: 'SET_RAW_TEXT'; payload: string }
  | { type: 'SET_TITLE_TOOLTIP_SEEN' }
  | { type: 'SET_FRONT_MATTER'; payload: Partial<FrontMatter> }
  | { type: 'SET_CHAPTERS'; payload: Chapter[] }
  | { type: 'UPDATE_CHAPTER'; payload: Partial<Chapter> & { id: string } }
  | { type: 'ADD_CHAPTER'; payload: Chapter }
  | {
      type: 'SPLIT_CHAPTER';
      payload: { chapterId: string; beforeContent: string; newChapter: Chapter; rawText: string };
    }
  | { type: 'DELETE_CHAPTER'; payload: { id: string } }
  | { type: 'REORDER_CHAPTERS'; payload: { newOrder: string[] } }
  | { type: 'ADD_PART'; payload: { title: string; subtitle?: string } }
  | { type: 'UPDATE_PART'; payload: { id: string; patch: Partial<BookPart> } }
  | { type: 'DELETE_PART'; payload: { id: string; deleteChapters?: boolean } }
  | { type: 'REORDER_PARTS'; payload: { newOrder: string[] } }
  | { type: 'ASSIGN_CHAPTER_PART'; payload: { chapterId: string; partId: string | null } }
  | { type: 'SET_HALF_TITLE'; payload: { enabled: boolean } }
  | { type: 'SET_COVER'; payload: CoverImage }
  | { type: 'SET_COVER_IMAGE_ID'; payload: { imageId: string } }
  | { type: 'REMOVE_COVER' }
  | { type: 'SET_ACTIVE_THEME'; payload: { id: ThemeId } }
  | { type: 'UPDATE_THEME'; payload: ThemeSettings }
  | { type: 'SAVE_CUSTOM_THEME'; payload: ThemeSettings }
  | { type: 'DELETE_THEME'; payload: { id: ThemeId } }
  | { type: 'SET_VIEW_MODE'; payload: { mode: ViewMode } }
  | { type: 'SET_DEVICE_MODE'; payload: { mode: DeviceMode } }
  | { type: 'SET_TRIM_SIZE'; payload: { size: TrimSize } }
  | { type: 'SET_ACTIVE_PANEL'; payload: { panel: AppState['activePanel'] } }
  | { type: 'ADD_SERIES'; payload: SeriesSettings }
  | { type: 'UPDATE_SERIES'; payload: Partial<SeriesSettings> & { id: string } }
  | { type: 'ADD_BOOK'; payload: BookSettings }
  | { type: 'UPDATE_BOOK'; payload: Partial<BookSettings> & { id: string } }
  | { type: 'SET_SETUP_DONE'; payload: boolean }
  | { type: 'SET_DARK_MODE'; payload: boolean }
  | { type: 'SET_STORAGE_ERROR'; payload: AppError | null }
  | { type: 'LOAD_SAMPLE'; payload: Partial<AppState> }
  | { type: 'RESTORE_BACKUP'; payload: AppState }
  | { type: 'REFRESH_CUSTOM_FONTS' }
  | { type: 'HISTORY_RESTORE'; payload: AppState }
  | {
      type: 'IMPORT_MANUSCRIPT';
      payload: { rawText: string; chapters: Chapter[]; parts: BookPart[]; label: string };
    }
  | {
      type: 'REPLACE_ALL';
      payload: { chapters: Chapter[]; rawText: string; from: string; to: string; count: number };
    };

// ---------------------------------------------------------------------------
// Custom font helpers
// ---------------------------------------------------------------------------

/**
 * Deleting an imported font family must not leave themes pointing at a face
 * that no longer exists: reset the affected slots to the built-in default.
 */
export function themesWithoutCustomFont(themes: ThemeSettings[], family: string): ThemeSettings[] {
  return themes.map((theme) => {
    const body = theme.bodyFont === family;
    const heading = theme.headingFont === family;
    if (!body && !heading) return theme;
    return {
      ...theme,
      bodyFont: body ? 'Crimson Text' : theme.bodyFont,
      headingFont: heading ? 'Crimson Text' : theme.headingFont,
    };
  });
}

// ---------------------------------------------------------------------------
// Default / initial state
// ---------------------------------------------------------------------------

const DEFAULT_BOOK_ID = 'default-book';

const DEFAULT_TRIM_SIZE: TrimSize = '6x9';

/** Any stored/restored value that isn't a known trim key falls back to 6x9. */
export function normalizeTrimSize(value: unknown): TrimSize {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(TRIM_SIZES, value)
    ? (value as TrimSize)
    : DEFAULT_TRIM_SIZE;
}

const DEFAULT_STATE: AppState = {
  titleTooltipSeen: false,
  customFontsVersion: 0,
  frontMatter: {
    title: 'My Novel',
    author: '',
    penName: '',
    dedication: '',
    copyrightText: '',
    aboutAuthor: '',
    includeHalfTitle: false,
  },
  chapters: [],
  parts: [],
  cover: null,
  themes: DEFAULT_THEMES,
  activeThemeId: 'modern-minimal',
  series: [],
  books: [
    {
      id: DEFAULT_BOOK_ID,
      title: 'My Novel',
      seriesId: null,
      seriesPosition: null,
      themeOverride: null,
      dropCapsOverride: null,
      bodyFontOverride: null,
      headingFontOverride: null,
      sceneBreakOrnamentOverride: null,
    },
  ],
  activeBookId: DEFAULT_BOOK_ID,
  viewMode: 'scroll',
  deviceMode: 'print',
  activePanel: 'manuscript',
  rawText: '',
  lastSaved: 0,
  storageError: null,
  darkMode: false,
  trimSize: DEFAULT_TRIM_SIZE,
};

// ---------------------------------------------------------------------------
// Persistence helpers
// ---------------------------------------------------------------------------

const STORAGE_KEY = 'dovepress-state';

function loadFromStorage(): AppState {
  const raw = localStorage.getItem(STORAGE_KEY);
  try {
    if (raw) {
      const parsed = JSON.parse(raw) as AppState;
      // Legacy migration: the built-in theme formerly saved as 'clean' is now 'modern-minimal'.
      const migrateThemeId = (id: ThemeId): ThemeId => (id === 'clean' ? 'modern-minimal' : id);
      const parsedThemes = (parsed.themes ?? []).map((t) =>
        t.id === 'clean'
          ? { ...t, id: migrateThemeId(t.id), name: t.name === 'Clean' ? 'Modern Minimal' : t.name }
          : t
      );
      // Corrupt-but-parseable saves: keep only part entries that are objects with a
      // string id and string title, then renumber at load — never persist the rest.
      const rawParts: unknown[] = Array.isArray(parsed.parts) ? parsed.parts : [];
      const normalizedParts: BookPart[] = rawParts
        .filter(
          (p): p is BookPart =>
            typeof p === 'object' &&
            p !== null &&
            typeof (p as { id?: unknown }).id === 'string' &&
            typeof (p as { title?: unknown }).title === 'string',
        )
        .map((p, idx) => ({ ...p, number: idx + 1, order: idx }));
      // Repair flags: a raw part was dropped by the malformed-part filter, or
      // a chapter's partId will be nulled as orphan below. Theme migration
      // and default-filling are NOT repair — they never set these flags.
      const repairDroppedParts = rawParts.length > 0 && normalizedParts.length < rawParts.length;
      const repairNulledOrphans = (parsed.chapters ?? []).some(
        (ch) => ch.partId != null && !normalizedParts.some((p) => p.id === ch.partId),
      );
      // A repair happened (a raw part was dropped, or a chapter's partId was
      // nulled as orphan): keep the exact raw blob under a timestamped key
      // BEFORE returning the repaired state, mirroring the parse-throw path.
      if (repairDroppedParts || repairNulledOrphans) {
        try {
          const backupKey = `DOVEPRESS_CORRUPTED_BACKUP_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
          localStorage.setItem(backupKey, raw);
        } catch {
          // Backup write failed (quota / unavailable) — ignore, keep original blob
        }
      }
      // Theme migration (built-in replacement, legacy id remap, orphan drop) is
      // NOT repair — it never sets the repair flags above.
      const migrated = migrateThemeState({
        ...DEFAULT_STATE,
        ...parsed,
        activeThemeId: migrateThemeId(parsed.activeThemeId ?? DEFAULT_STATE.activeThemeId),
        themes: parsedThemes.map((t) => ({
          ...t,
          tocIncludeParts: t.tocIncludeParts ?? true,
          tocIncludeChapters: t.tocIncludeChapters ?? true,
          tocIncludeFrontMatter: t.tocIncludeFrontMatter ?? true,
          tocIncludeBackMatter: t.tocIncludeBackMatter ?? true,
          tocIncludeSubheadings: t.tocIncludeSubheadings ?? false,
        })),
        series: (parsed.series ?? []).map((s) => ({ ...s, theme: migrateThemeId(s.theme) })),
        books: (parsed.books ?? []).map((b) => ({
          ...b,
          themeOverride:
            b.themeOverride === null || b.themeOverride === undefined
              ? null
              : migrateThemeId(b.themeOverride),
        })),
      });
      return {
        ...migrated,
        parts: normalizedParts,
        // Orphan partIds (no matching part) normalize to null at load; absent/null = standalone.
        chapters: (parsed.chapters ?? [])
          .map((ch) =>
            ch.partId != null && !normalizedParts.some((p) => p.id === ch.partId)
              ? { ...ch, partId: null }
              : ch,
          )
          .map(normalizeChapterHeadingFields),
        // Deep-merge nested frontMatter defaults; includeHalfTitle defaults to false.
        frontMatter: {
          ...DEFAULT_STATE.frontMatter,
          ...(parsed.frontMatter ?? {}),
          includeHalfTitle: parsed.frontMatter?.includeHalfTitle ?? false,
        },
        // Older saves have no darkMode field — normalize to light mode, never undefined.
        darkMode: parsed.darkMode ?? false,
        // Older saves have no titleTooltipSeen — normalize to false (show tooltip once).
        titleTooltipSeen: parsed.titleTooltipSeen ?? false,
        // Older saves have no trimSize; unknown values also fall back to 6x9.
        trimSize: normalizeTrimSize(parsed.trimSize),
      };
    }
  } catch (err) {
    if (raw !== null) {
      try {
        const backupKey = `DOVEPRESS_CORRUPTED_BACKUP_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        localStorage.setItem(backupKey, raw);
      } catch {
        // Backup write failed (quota / unavailable) — ignore, keep original blob
      }
    }
    logger.error('STORAGE', 'Saved manuscript data was corrupted and could not be parsed', {
      error: err instanceof Error ? err.message : String(err),
    });
  }
  return DEFAULT_STATE;
}

interface LocalSaveResult {
  error: AppError | null;
  /** Length of the serialized payload; 0 only if serialization itself threw. */
  payloadChars: number;
  /** The write failed because the origin's storage quota is full. */
  quotaExceeded: boolean;
}

function saveToStorage(state: AppState): LocalSaveResult {
  const { storageError: _omit, isSaving: _omitSaving, ...persisted } = state;
  void _omitSaving;
  void _omit;
  let payloadChars = 0;
  try {
    // Serialize once: the same string is measured and written.
    const json = JSON.stringify(persisted);
    payloadChars = json.length;
    localStorage.setItem(STORAGE_KEY, json);
    return { error: null, payloadChars, quotaExceeded: false };
  } catch (err) {
    const code = (err as unknown as { code?: number }).code;
    const isQuota =
      err instanceof Error &&
      (err.name === 'QuotaExceededError' || code === 22 || code === 1014);
    if (isQuota) {
      logger.error('STORAGE', 'Local storage quota exceeded while saving manuscript', {
        error: err instanceof Error ? err.message : String(err),
      });
      return { error: ERR_STORAGE_QUOTA_EXCEEDED(), payloadChars, quotaExceeded: true };
    }
    logger.error('STORAGE', 'Failed to save manuscript to local storage', {
      error: err instanceof Error ? err.message : String(err),
    });
    return {
      error: ERR_STORAGE_SAVE_FAILED(err instanceof Error ? err.message : String(err)),
      payloadChars,
      quotaExceeded: false,
    };
  }
}

/**
 * Characters (key + value) held by every localStorage key except the
 * manuscript, so the size warning accounts for corrupted-save backups and
 * anything else sharing the origin's quota. Returns 0 if storage can't be read.
 */
function measureOtherLocalKeys(): number {
  try {
    let total = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key === null || key === STORAGE_KEY) continue;
      total += key.length + (localStorage.getItem(key)?.length ?? 0);
    }
    return total;
  } catch {
    return 0;
  }
}

// ---------------------------------------------------------------------------
// Reducer
// ---------------------------------------------------------------------------

export function appReducer(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case 'SET_RAW_TEXT':
      return { ...state, rawText: action.payload };

    case 'SET_TITLE_TOOLTIP_SEEN':
      return { ...state, titleTooltipSeen: true };

    case 'SET_FRONT_MATTER':
      return { ...state, frontMatter: { ...state.frontMatter, ...action.payload } };

    case 'SET_CHAPTERS':
      return { ...state, chapters: action.payload };

    case 'IMPORT_MANUSCRIPT':
      return {
        ...state,
        rawText: action.payload.rawText,
        chapters: action.payload.chapters,
        parts: action.payload.parts.map((part, i) => ({ ...part, number: i + 1, order: i })),
      };

    case 'REPLACE_ALL':
      return { ...state, chapters: action.payload.chapters, rawText: action.payload.rawText };

    case 'UPDATE_CHAPTER':
      return {
        ...state,
        chapters: state.chapters.map((ch) =>
          ch.id === action.payload.id ? { ...ch, ...action.payload } : ch,
        ),
      };

    case 'ADD_CHAPTER':
      return { ...state, chapters: [...state.chapters, action.payload] };

    case 'SPLIT_CHAPTER': {
      const { chapterId, beforeContent, newChapter, rawText } = action.payload;
      return {
        ...state,
        rawText,
        chapters: [
          ...state.chapters.map((ch) =>
            ch.id === chapterId ? { ...ch, content: beforeContent } : ch,
          ),
          newChapter,
        ],
      };
    }

    case 'DELETE_CHAPTER':
      return {
        ...state,
        chapters: state.chapters.filter((ch) => ch.id !== action.payload.id),
      };

    case 'REORDER_CHAPTERS': {
      const orderMap = new Map(action.payload.newOrder.map((id, idx) => [id, idx]));
      const reordered = [...state.chapters].sort(
        (a, b) => (orderMap.get(a.id) ?? 0) - (orderMap.get(b.id) ?? 0),
      );
      return {
        ...state,
        chapters: reordered.map((ch, idx) => ({ ...ch, order: idx })),
      };
    }

    case 'ADD_PART': {
      const parts = state.parts ?? [];
      const newPart: BookPart = {
        id: crypto.randomUUID(),
        title: action.payload.title,
        number: parts.length + 1,
        order: parts.length,
        ...(action.payload.subtitle !== undefined ? { subtitle: action.payload.subtitle } : {}),
      };
      return {
        ...state,
        // #15: renumber after add so number === order + 1 for every part in array order.
        parts: [...parts, newPart].map((p, idx) => ({ ...p, number: idx + 1, order: idx })),
      };
    }

    case 'UPDATE_PART': {
      const parts = state.parts ?? [];
      const { id, patch } = action.payload;
      if (!parts.some((p) => p.id === id)) return state;
      const updated = parts.map((p) =>
        p.id === id
          ? {
              ...p,
              title: patch.title ?? p.title,
              ...(patch.subtitle !== undefined ? { subtitle: patch.subtitle } : {}),
            }
          : p,
      );
      return {
        ...state,
        // number/order are derived — ignore any patched values and renumber.
        parts: updated.map((p, idx) => ({ ...p, number: idx + 1, order: idx })),
      };
    }

    case 'DELETE_PART': {
      const parts = state.parts ?? [];
      const id = action.payload.id;
      if (!parts.some((p) => p.id === id)) return state;
      const remaining = parts
        .filter((p) => p.id !== id)
        .map((p, idx) => ({ ...p, number: idx + 1, order: idx }));
      // deleteChapters === true removes the assigned chapters; otherwise they are
      // unassigned (partId set to exactly null).
      const nextChapters =
        action.payload.deleteChapters === true
          ? state.chapters.filter((ch) => ch.partId !== id)
          : state.chapters.map((ch) => (ch.partId === id ? { ...ch, partId: null } : ch));
      return {
        ...state,
        parts: remaining,
        chapters: nextChapters,
      };
    }

    case 'REORDER_PARTS': {
      const parts = state.parts ?? [];
      const newOrder = action.payload.newOrder;
      const currentIds = parts.map((p) => p.id);
      const validOrder =
        newOrder.length === parts.length &&
        new Set(newOrder).size === newOrder.length &&
        newOrder.every((id) => currentIds.includes(id));
      if (!validOrder) return state;
      const orderMap = new Map(newOrder.map((id, idx) => [id, idx]));
      const reordered = [...parts]
        .sort((a, b) => (orderMap.get(a.id) ?? 0) - (orderMap.get(b.id) ?? 0))
        .map((p, idx) => ({ ...p, number: idx + 1, order: idx }));
      return {
        ...state,
        parts: reordered,
      };
    }

    case 'ASSIGN_CHAPTER_PART': {
      const { chapterId, partId } = action.payload;
      const parts = state.parts ?? [];
      if (!state.chapters.some((ch) => ch.id === chapterId)) return state;
      if (partId !== null && !parts.some((p) => p.id === partId)) return state;
      return {
        ...state,
        chapters: state.chapters.map((ch) => (ch.id === chapterId ? { ...ch, partId } : ch)),
      };
    }

    case 'SET_HALF_TITLE':
      return {
        ...state,
        frontMatter: {
          ...state.frontMatter,
          includeHalfTitle: action.payload.enabled,
        },
      };

    case 'SET_COVER':
      return { ...state, cover: action.payload };

    case 'SET_COVER_IMAGE_ID': {
      // Migration only: point the cover at its stored binary and drop the
      // legacy inline dataUrl key entirely (exactOptionalPropertyTypes forbids
      // an explicit `dataUrl: undefined`). No-op when there is no cover.
      if (!state.cover) return state;
      const { dataUrl: _legacy, ...coverRest } = state.cover;
      void _legacy;
      return { ...state, cover: { ...coverRest, imageId: action.payload.imageId } };
    }

    case 'REMOVE_COVER':
      return { ...state, cover: null };

    case 'SET_ACTIVE_THEME':
      return { ...state, activeThemeId: action.payload.id };

    case 'UPDATE_THEME': {
      const exists = state.themes.some((t) => t.id === action.payload.id);
      return {
        ...state,
        themes: exists
          ? state.themes.map((t) => (t.id === action.payload.id ? action.payload : t))
          : [...state.themes, action.payload],
      };
    }

    case 'SAVE_CUSTOM_THEME':
      return { ...state, themes: [...state.themes, action.payload], activeThemeId: action.payload.id };

    case 'DELETE_THEME': {
      if (DEFAULT_THEMES.some((theme) => theme.id === action.payload.id)) return state;
      return {
        ...state,
        themes: state.themes.filter((theme) => theme.id !== action.payload.id),
        activeThemeId: state.activeThemeId === action.payload.id ? 'modern-minimal' : state.activeThemeId,
        series: state.series.map((series) => series.theme === action.payload.id ? { ...series, theme: 'modern-minimal' } : series),
        books: state.books.map((book) => book.themeOverride === action.payload.id ? { ...book, themeOverride: null } : book),
      };
    }

    case 'REFRESH_CUSTOM_FONTS':
      return { ...state, customFontsVersion: (state.customFontsVersion ?? 0) + 1 };

    case 'SET_VIEW_MODE':
      return { ...state, viewMode: action.payload.mode };

    case 'SET_DEVICE_MODE':
      return { ...state, deviceMode: action.payload.mode };

    case 'SET_TRIM_SIZE':
      return { ...state, trimSize: action.payload.size };

    case 'SET_ACTIVE_PANEL':
      return { ...state, activePanel: action.payload.panel };

    case 'ADD_SERIES':
      return { ...state, series: [...state.series, action.payload] };

    case 'UPDATE_SERIES':
      return {
        ...state,
        series: state.series.map((s) =>
          s.id === action.payload.id ? { ...s, ...action.payload } : s,
        ),
      };

    case 'ADD_BOOK':
      return { ...state, books: [...state.books, action.payload] };

    case 'UPDATE_BOOK':
      return {
        ...state,
        books: state.books.map((b) =>
          b.id === action.payload.id ? { ...b, ...action.payload } : b,
        ),
      };

    case 'SET_SETUP_DONE':
      return { ...state, setupDone: action.payload };

    case 'SET_STORAGE_ERROR':
      return { ...state, storageError: action.payload };

    case 'SET_DARK_MODE':
      return { ...state, darkMode: action.payload };

    case 'LOAD_SAMPLE':
      return { ...state, ...action.payload };

    case 'RESTORE_BACKUP': {
      // Same load-time normalization, inlined for the restore path: validate/renumber
      // parts and clear orphan partIds on chapters before handing the state back.
      // Legacy backups carry no `parts` key at all — in that case restore exactly as
      // before (consumers treat `state.parts ?? []` as "no parts").
      const hasParts = Array.isArray(action.payload.parts);
      const rawParts: unknown[] = hasParts ? (action.payload.parts as unknown[]) : [];
      const normalizedParts: BookPart[] = rawParts
        .filter(
          (p): p is BookPart =>
            typeof p === 'object' &&
            p !== null &&
            typeof (p as { id?: unknown }).id === 'string' &&
            typeof (p as { title?: unknown }).title === 'string',
        )
        .map((p, idx) => ({ ...p, number: idx + 1, order: idx }));
      const migratedPayload = migrateThemeState(action.payload);
      return {
        ...migratedPayload,
        ...(hasParts
          ? {
              parts: normalizedParts,
              chapters: (migratedPayload.chapters ?? [])
                .map((ch) =>
                  ch.partId != null && !normalizedParts.some((p) => p.id === ch.partId)
                    ? { ...ch, partId: null }
                    : ch,
                )
                .map(normalizeChapterHeadingFields),
            }
          : { chapters: (migratedPayload.chapters ?? []).map(normalizeChapterHeadingFields) }),
        setupDone: true,
        lastSaved: Date.now(),
        // Legacy backups predate dark mode — restore them in light mode.
        darkMode: action.payload.darkMode ?? false,
      };
    }

    case 'HISTORY_RESTORE':
      // Plain state replacement. Never RESTORE_BACKUP: undo must not rewrite
      // lastSaved. But if we are already in the workspace, undo/redo must
      // never eject the user back to setup, so force setupDone true in that
      // case only. When current state is still in setup, restore as-is.
      return {
        ...action.payload,
        setupDone: state.setupDone ? true : (action.payload.setupDone ?? false),
        // A snapshot carries whatever storageError was live when it was taken;
        // undo/redo must neither resurrect an old error nor clear the current one.
        storageError: state.storageError ?? null,
      };

    default:
      return state;
  }
}

// ---------------------------------------------------------------------------
// History labels
// ---------------------------------------------------------------------------

/** Actions grouped by a 1000ms typing pause instead of one entry per dispatch. */
export function isTextAction(action: AppAction): boolean {
  return (
    action.type === 'SET_RAW_TEXT' ||
    action.type === 'SET_FRONT_MATTER' ||
    action.type === 'SET_CHAPTERS'
  );
}

/** SET_CHAPTERS counts as unchanged when only fresh ids differ (a re-derived list). */
function sameChapterContent(a: AppState['chapters'], b: AppState['chapters']): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  return a.every((chapter, i) => {
    const mine = chapter as unknown as Record<string, unknown>;
    const other = b[i] as unknown as Record<string, unknown>;
    for (const key of [...Object.keys(mine), ...Object.keys(other)]) {
      if (key !== 'id' && mine[key] !== other[key]) return false;
    }
    return true;
  });
}

/**
 * True when a text action would write what the state already holds. Such an
 * action must not open a typing burst: the burst snapshot would be the
 * current book, and undo() flushes the burst before popping, so the first
 * Undo would restore the current book and look like it did nothing (the
 * Round 28 undo-after-import bug).
 */
function isNoOpTextAction(action: AppAction, state: AppState): boolean {
  if (action.type === 'SET_RAW_TEXT') return action.payload === state.rawText;
  if (action.type === 'SET_CHAPTERS') return sameChapterContent(action.payload, state.chapters);
  if (action.type === 'SET_FRONT_MATTER') {
    return Object.entries(action.payload).every(
      ([key, value]) => (state.frontMatter as unknown as Record<string, unknown>)[key] === value,
    );
  }
  return false;
}

/**
 * A slider drag / stepper burst rewrites only the trailing value of its label
 * ("Changed line spacing to 1.7" → "… 1.8"), so the label FAMILY is what
 * identifies one continuous gesture for coalescing.
 */
function labelFamily(label: string): string {
  const withoutCount = label.replace(/ \(\d+\)$/, '');
  const idx = withoutCount.lastIndexOf(' to ');
  return idx === -1 ? withoutCount : withoutCount.slice(0, idx);
}

/** Human-readable description of an action. `null` means "do not record". */
export function labelForAction(action: AppAction, state: AppState): string | null {
  // Setup-screen edits never record into the in-book undo stack.
  if (!state.setupDone) return null;
  switch (action.type) {
    case 'SET_RAW_TEXT':
      return 'Edited manuscript';

    case 'SET_FRONT_MATTER':
      return 'Edited book details';

    case 'SET_CHAPTERS':
      return 'Edited chapters';

    case 'REPLACE_ALL':
      return `Replaced '${action.payload.from}' with '${action.payload.to}' (${action.payload.count})`;

    case 'UPDATE_CHAPTER': {
      const current = state.chapters.find((ch) => ch.id === action.payload.id);
      const keys = Object.keys(action.payload).filter((key) => key !== 'id');
      if (
        current &&
        keys.length === 1 &&
        keys[0] === 'title' &&
        action.payload.title !== current.title
      ) {
        return 'Renamed chapter';
      }
      return 'Edited chapter';
    }

    case 'ADD_CHAPTER':
      return 'Added chapter';

    case 'SPLIT_CHAPTER':
      return 'Split chapter';

    case 'DELETE_CHAPTER':
      return 'Deleted chapter';

    case 'REORDER_CHAPTERS':
      return 'Reordered chapters';

    case 'ADD_PART':
      return 'Added part';

    case 'UPDATE_PART':
      return 'Edited part';

    case 'DELETE_PART':
      return action.payload.deleteChapters
        ? 'Deleted part and its chapters'
        : 'Deleted part (chapters kept)';

    case 'REORDER_PARTS':
      return 'Reordered parts';

    case 'ASSIGN_CHAPTER_PART':
      return action.payload.partId === null
        ? 'Removed chapter from part'
        : 'Assigned chapter to part';

    case 'SET_HALF_TITLE':
      return action.payload.enabled ? 'Enabled half-title page' : 'Disabled half-title page';

    case 'SET_COVER':
      return 'Changed cover';

    case 'REMOVE_COVER':
      return 'Removed cover';

    case 'SET_ACTIVE_THEME': {
      const name = state.themes.find((t) => t.id === action.payload.id)?.name ?? action.payload.id;
      return `Switched theme to ${name}`;
    }

    case 'UPDATE_THEME': {
      const current = state.themes.find((t) => t.id === action.payload.id);
      if (current && current.lineSpacing !== action.payload.lineSpacing) {
        return `Changed line spacing to ${action.payload.lineSpacing}`;
      }
      return 'Changed theme';
    }

    case 'SAVE_CUSTOM_THEME':
      return 'Saved custom theme';

    case 'DELETE_THEME':
      return 'Deleted theme';

    case 'ADD_SERIES':
    case 'UPDATE_SERIES':
      return 'Edited series';

    case 'ADD_BOOK':
    case 'UPDATE_BOOK':
      return 'Edited book';

    case 'SET_DARK_MODE':
      return 'Toggled dark mode';

    // IMPORT_MANUSCRIPT is recorded by its own branch in dispatch, which takes the
    // label from the payload, so it returns null here.
    // SET_SETUP_DONE, SET_VIEW_MODE, SET_DEVICE_MODE, SET_ACTIVE_PANEL,
    // SET_STORAGE_ERROR, LOAD_SAMPLE, RESTORE_BACKUP, REFRESH_CUSTOM_FONTS and
    // HISTORY_RESTORE are navigation / plumbing: never recorded.
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Contexts
// ---------------------------------------------------------------------------

const AppContext = createContext<AppState | undefined>(undefined);
const AppDispatchContext = createContext<React.Dispatch<AppAction> | undefined>(undefined);

// ---------------------------------------------------------------------------
// Hooks
// ---------------------------------------------------------------------------

export function useAppState(): AppState {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useAppState must be used within AppProvider');
  return ctx;
}

export function useAppDispatch(): React.Dispatch<AppAction> {
  const ctx = useContext(AppDispatchContext);
  if (!ctx) throw new Error('useAppDispatch must be used within AppProvider');
  return ctx;
}

// ---------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------

interface AppProviderProps {
  children: ReactNode;
}

export function AppProvider({ children }: AppProviderProps) {
  const [state, rawDispatch] = useReducer(appReducer, undefined, loadFromStorage);

  // -------------------------------------------------------------------------
  // Global history. It lives OUTSIDE AppState (an entry snapshot must never
  // contain the history itself) and in memory only — the auto-save below keeps
  // persisting AppState alone; history travels with .dovepress backups.
  // -------------------------------------------------------------------------
  const historyRef = useRef<HistoryState>({ past: [], future: [] });
  const [history, setHistory] = useState<HistoryState>(historyRef.current);

  // The wrapped dispatch is a stable callback, so it reads live state via a ref.
  const stateRef = useRef<AppState>(state);
  stateRef.current = state;

  const pendingTextRef = useRef<{ baseState: AppState; hadText: boolean } | null>(null);
  const textTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // historyRef is the synchronous source of truth: several actions dispatched
  // in one tick must compose rather than overwrite each other. The functional
  // setter then hands React exactly that composed value.
  const commitHistory = useCallback((updater: (current: HistoryState) => HistoryState) => {
    const next = updater(historyRef.current);
    historyRef.current = next;
    setHistory(() => next);
  }, []);

  const clearTextTimer = useCallback(() => {
    if (textTimerRef.current !== null) {
      clearTimeout(textTimerRef.current);
      textTimerRef.current = null;
    }
  }, []);

  /** Close the current typing burst: ONE entry, snapshotted before the burst. */
  const flushPendingText = useCallback(() => {
    clearTextTimer();
    const pending = pendingTextRef.current;
    if (!pending) return;
    pendingTextRef.current = null;
    commitHistory((h) => {
      // Same "Before going back" guard as the discrete path: a typing burst
      // that lands after a jump-back must not wipe Redo for free.
      // Redo tip = pre-jump state. pending.baseState is post-jump.
      const tip = h.future[0];
      const base = tip ? pushEntry(h.past, createHistoryEntry('Before going back', tip.state, tip.state.activePanel)) : h.past;
      return {
        past: pushEntry(
          base,
          createHistoryEntry(pending.hadText ? 'Edited manuscript' : 'Edited chapters', pending.baseState, pending.baseState.activePanel),
        ),
        future: [],
      };
    });
  }, [clearTextTimer, commitHistory]);

  /**
   * Every panel dispatch flows through here, so the whole app is undoable with
   * zero panel changes. `rawDispatch` stays internal (undo/redo and the
   * auto-save error plumbing must never record themselves).
   */
  const dispatch = useCallback(
    (action: AppAction) => {
      // Whole-library swaps start a fresh history, but the state they
      // overwrite is seeded back in as a single Undo row so it isn't
      // silently lost — the swap itself is never directly undoable.
      if (action.type === 'LOAD_SAMPLE' || action.type === 'RESTORE_BACKUP') {
        flushPendingText();
        const preSwap = stateRef.current;
        const label = action.type === 'RESTORE_BACKUP' ? 'Before restoring backup' : 'Before loading sample book';
        commitHistory(() => ({ past: [createHistoryEntry(label, preSwap, preSwap.activePanel)], future: [] }));
        rawDispatch(action);
        return;
      }

      // Entering the workspace starts a fresh history too: nothing from
      // setup should be undoable once inside the book.
      if (action.type === 'SET_SETUP_DONE' && action.payload === true) {
        clearTextTimer();
        pendingTextRef.current = null;
        commitHistory(() => ({ past: [], future: [] }));
        rawDispatch(action);
        return;
      }

      // An import swaps the whole manuscript in one step. It gets its own labelled
      // entry and never coalesces with typing or with another import.
      if (action.type === 'IMPORT_MANUSCRIPT') {
        flushPendingText();
        const beforeImport = stateRef.current;
        const importLabel = action.payload.label;
        commitHistory((h) => {
          const tip = h.future[0];
          const base = tip
            ? pushEntry(h.past, createHistoryEntry('Before going back', tip.state, tip.state.activePanel))
            : h.past;
          return {
            past: pushEntry(base, createHistoryEntry(importLabel, beforeImport, beforeImport.activePanel)),
            future: [],
          };
        });
        rawDispatch(action);
        return;
      }

      const label = labelForAction(action, stateRef.current);

      // Text: debounced 1000ms typing-pause grouping. SET_RAW_TEXT and
      // SET_CHAPTERS fire together per keystroke and fold into one entry.
      if (label !== null && isTextAction(action)) {
        // A write of what the state already holds opens no burst: its
        // snapshot would be the current book, and undo() flushes bursts
        // before popping. The action still applies; only recording skips.
        if (!pendingTextRef.current && isNoOpTextAction(action, stateRef.current)) {
          rawDispatch(action);
          return;
        }
        if (!pendingTextRef.current) {
          pendingTextRef.current = {
            baseState: stateRef.current,
            hadText: action.type !== 'SET_CHAPTERS',
          };
        } else if (action.type !== 'SET_CHAPTERS') {
          pendingTextRef.current.hadText = true;
        }
        clearTextTimer();
        textTimerRef.current = setTimeout(() => {
          textTimerRef.current = null;
          flushPendingText();
        }, 1000);
        rawDispatch(action); // UI stays live while typing
        return;
      }

      // Discrete: snapshot the state BEFORE the action, coalescing bursts.
      if (label !== null) {
        flushPendingText();
        const snapshot = stateRef.current;
        const now = Date.now();
        commitHistory((h) => {
          const top = h.past[h.past.length - 1];
          if (top && labelFamily(top.label) === labelFamily(label) && now - top.timestamp < 2000) {
            // Keep the original snapshot + timestamp: one entry per gesture.
            // Never merge across a jump-back: fall through so the guard below
            // saves the redo tip before Redo is wiped.
            if (h.future.length === 0) {
              return { past: [...h.past.slice(0, -1), { ...top, label }], future: [] };
            }
          }
          // A fresh action after a jump-back would otherwise wipe Redo with
          // no way to get the pre-jump state back. Preserve it as one Undo row.
          // Save the redo tip (newest state reached, i.e. pre-jump), not
          // `snapshot`, which is the post-jump state this action starts from.
          const tip = h.future[0];
          const base = tip ? pushEntry(h.past, createHistoryEntry('Before going back', tip.state, tip.state.activePanel)) : h.past;
          return { past: pushEntry(base, createHistoryEntry(label, snapshot, snapshot.activePanel)), future: [] };
        });
        rawDispatch(action);
        return;
      }

      rawDispatch(action);
    },
    [clearTextTimer, commitHistory, flushPendingText],
  );

  /** Every HISTORY_RESTORE path keeps the tab the user is currently on. */
  const restoreKeepingTab = useCallback((snapshot: AppState) => {
    const activePanel = stateRef.current.activePanel;
    rawDispatch({ type: 'HISTORY_RESTORE', payload: { ...snapshot, activePanel } });
  }, []);

  const undo = useCallback(() => {
    flushPendingText();
    const top = historyRef.current.past[historyRef.current.past.length - 1];
    if (!top) return;
    const current = stateRef.current;
    commitHistory((h) => ({
      past: h.past.slice(0, -1),
      // The future entry carries the CURRENT state so redo returns to it.
      future: pushEntry(h.future, createHistoryEntry(top.label, current, top.originPanel ?? top.state.activePanel)),
    }));
    restoreKeepingTab(top.state);
  }, [commitHistory, flushPendingText, restoreKeepingTab]);

  const redo = useCallback(() => {
    // Typing after an undo is a new action: commit it (guarded) first so
    // the restore below can't overwrite unsaved text.
    flushPendingText();
    const top = historyRef.current.future[historyRef.current.future.length - 1];
    if (!top) return;
    const current = stateRef.current;
    commitHistory((h) => ({
      past: pushEntry(h.past, createHistoryEntry(top.label, current, top.originPanel ?? top.state.activePanel)),
      future: h.future.slice(0, -1),
    }));
    restoreKeepingTab(top.state);
  }, [commitHistory, flushPendingText, restoreKeepingTab]);

  /**
   * Tapping a history row undoes it AND everything newer: that entry plus
   * every entry after it (all of which are newer, since past is oldest-first)
   * move to future, in order, so redo walks forward one step at a time.
   */
  const jumpToEntry = useCallback(
    (entryId: string) => {
      flushPendingText();
      const idx = historyRef.current.past.findIndex((e) => e.id === entryId);
      if (idx === -1) return;
      const target = historyRef.current.past[idx];
      if (!target) return;
      const current = stateRef.current;
      commitHistory((h) => {
        const keep = h.past.slice(0, idx);
        const moved = h.past.slice(idx); // target ... newest, oldest first
        // Same result as pressing Undo moved.length times: walk newest to
        // oldest. Each entry's redo-state is the state AFTER its action: the
        // next-newer entry's pre-state, or the live state for the newest.
        let future = h.future;
        for (let j = moved.length - 1; j >= 0; j--) {
          const entry = moved[j];
          if (!entry) continue;
          const next = moved[j + 1];
          future = pushEntry(future, createHistoryEntry(entry.label, next ? next.state : current, entry.originPanel ?? entry.state.activePanel));
        }
        return { past: keep, future };
      });
      restoreKeepingTab(target.state);
    },
    [commitHistory, flushPendingText, restoreKeepingTab],
  );

  const jumpToFutureEntry = useCallback(
    (entryId: string) => {
      // Mirror of jumpToEntry, for the Redo side: redo is applied from the
      // nearest (end of future) down to the target, each step pushing the
      // live state to past with that entry's label — the same result as
      // pressing Redo repeatedly until the target is reached.
      flushPendingText();
      const idx = historyRef.current.future.findIndex((e) => e.id === entryId);
      if (idx === -1) return;
      const target = historyRef.current.future[idx];
      if (!target) return;
      const current = stateRef.current;
      commitHistory((h) => {
        let past = h.past;
        let live = current;
        for (let j = h.future.length - 1; j >= idx; j--) {
          const entry = h.future[j];
          if (!entry) continue;
          past = pushEntry(past, createHistoryEntry(entry.label, live, entry.originPanel ?? entry.state.activePanel));
          live = entry.state;
        }
        return { past, future: h.future.slice(0, idx) };
      });
      restoreKeepingTab(target.state);
    },
    [commitHistory, flushPendingText, restoreKeepingTab],
  );

  const restoreHistory = useCallback(
    (entries: HistoryEntry[]) => {
      commitHistory(() => ({
        past: entries.reduce<HistoryEntry[]>((acc, e) => pushEntry(acc, e), []),
        future: [],
      }));
    },
    [commitHistory],
  );

  const historyValue = useMemo(
    () => ({
      past: history.past,
      future: history.future,
      canUndo: history.past.length > 0,
      canRedo: history.future.length > 0,
      undo,
      redo,
      restoreHistory,
      jumpToEntry,
      jumpToFutureEntry,
      flushHistory: flushPendingText,
    }),
    [history, undo, redo, restoreHistory, jumpToEntry, jumpToFutureEntry, flushPendingText],
  );

  // Sync dark mode to the document root. This drives app-interface styling only;
  // the book interior keeps the author's theme.backgroundColor / theme.textColor.
  useEffect(() => {
    document.documentElement.classList.toggle('dark', state.darkMode === true);
    document.documentElement.style.colorScheme = state.darkMode ? 'dark' : 'light';
  }, [state.darkMode]);

  // Native iOS: Documents storage is the source of truth — localStorage is
  // purged by the OS under storage pressure. Seed native storage from
  // localStorage on first native launch.
  //
  // MERGE POLICY (edit-before-load race): the read is async, so the user can
  // edit before it lands. The case is decided at MOUNT time by whether
  // `dovepress-state` exists (the persistence effect below rewrites that key on
  // every state change, so a check at resolve time always passes and would seed
  // junk):
  //  * key ABSENT at mount (localStorage purged → initial state is the
  //    default): native is the only truth; a pre-load edit sits on empty
  //    defaults and must NOT overwrite the genuine backup (guards loss B) —
  //    the held pre-load snapshot is replaced by the restored state and
  //    RESTORE_BACKUP wins;
  //  * key PRESENT at mount (initial state is a real local document): the
  //    winner is decided by the RECENCY SIGNAL, not by key presence (the old
  //    "written in lockstep" premise is gone — it was false whenever
  //    saveToStorage threw (quota) while saveNativeState succeeded, and the
  //    stamping was asymmetric). Both writers now stamp the SAME snapshot with
  //    ONE `lastSaved` (see the persistence effect), so `lastSaved` means
  //    "when this document version was saved" identically in both copies:
  //      - native STRICTLY NEWER than the mount-time local stamp
  //        (`nativeState.lastSaved > localSavedAt`) is the dropped-local-write
  //        signature (quota failure) — RESTORE_BACKUP wins even over a
  //        pre-load edit, and the decision is logged;
  //      - native at-or-behind the local stamp (EXACT TIES included: same
  //        version, so local wins; LEGACY native files with stale/zero stamps
  //        always lose — a genuinely newer legacy document loses too,
  //        accepted and logged rather than silent) means the pre-load edit
  //        SURVIVES and the restore is skipped, and that discard is logged
  //        too (F-3: never a silent data drop).
  //    After a restore, RESTORE_BACKUP stamps `lastSaved` and the next
  //    persistence effect re-stamps BOTH copies with one shared stamp, so the
  //    two copies stay equal (tie → local) and cannot flip the winner back
  //    and forth on later boots;
  //  * no pre-load edit at all: unchanged behavior, RESTORE_BACKUP wins.
  const bootRef = useRef<{ seeded: boolean; localSavedAt: number } | null>(null);
  if (bootRef.current === null) {
    bootRef.current = {
      seeded: localStorage.getItem('dovepress-state') !== null,
      // F-2 recency signal: the stamp the stored local copy carries. The
      // initial state is loadFromStorage()'s spread of that payload, so its
      // `lastSaved` IS the mount-time local stamp (0 for legacy payloads).
      localSavedAt: state.lastSaved,
    };
  }
  useEffect(() => {
    // The native read is async: if the provider unmounts before it resolves
    // (StrictMode remount, fast navigation), the stale continuation must not
    // dispatch a restore or seed native storage after unmount — and the write
    // hold must drop the queued pre-load snapshot instead of flushing it after
    // teardown (the same `cancelled` flag is handed to loadNativeState).
    let cancelled = false;
    const seeded = bootRef.current?.seeded === true;
    // Native file is the only store on native: drop the leftover mirror key.
    // ONLY 'dovepress-state' (never corrupted-backup keys); never throws.
    const removeLocalMirror = (): void => {
      try {
        localStorage.removeItem('dovepress-state');
      } catch (err) {
        logger.warn('STORAGE', 'Could not delete leftover localStorage mirror', {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    };
    const removeMirrorAfterConfirmedWrite = (result: { ok: boolean; skipped?: true }): void => {
      if (result.ok && !result.skipped) removeLocalMirror();
    };
    // An "edit" is any real document change since mount (storageError and
    // lastSaved excluded — plumbing is never recorded).
    const docKey = (s: typeof state): string => {
      const { storageError: _err, lastSaved: _saved, ...doc } = s;
      return JSON.stringify(doc);
    };
    // F-1 late-restore guard: when the load hold times out, snapshot the live
    // document key AT THAT MOMENT (the hold invokes this together with its
    // timeout diagnostic). A read that settles after the timeout must not
    // clobber edits made after it; if the document is unchanged since the
    // timeout, the normal merge policy below applies.
    let timedOutDocKey: string | null = null;
    void loadNativeState(
      () => cancelled,
      () => {
        timedOutDocKey = docKey(stateRef.current);
      },
    )
      .then((nativeState) => {
        if (cancelled) return;
        if (nativeState) {
          // Every comparison runs against LIVE state here, at dispatch time —
          // never the closure snapshot — so an edit racing this continuation
          // cannot be clobbered.
          const liveKey = docKey(stateRef.current);
          if (timedOutDocKey !== null && liveKey !== timedOutDocKey) {
            // The read settled after the timeout AND the user kept editing
            // past it: those edits are the freshest data and survive. Skip the
            // restore and save the live state natively so the freshest version
            // is the one on disk (F-1).
            logger.warn('STORAGE', 'Late native restore skipped (post-timeout edits kept)', {
              nativeSavedAt: typeof nativeState.lastSaved === 'number' ? nativeState.lastSaved : 0,
            });
            void saveNativeState(stateRef.current, removeMirrorAfterConfirmedWrite);
            return;
          }
          const edited = docKey(state) !== liveKey;
          const localSavedAt = bootRef.current?.localSavedAt ?? 0;
          const nativeSavedAt = typeof nativeState.lastSaved === 'number' ? nativeState.lastSaved : 0;
          if (seeded && nativeSavedAt > 0 && nativeSavedAt < localSavedAt) {
            // Local STRICTLY newer than native (dropped-native-write signature):
            // local wins. Keep live state, seed native from it, and delete the
            // local key only after the seed write confirms.
            logger.warn('STORAGE', 'Local copy newer than native file; seeding native from local', {
              nativeSavedAt,
              localSavedAt,
            });
            void saveNativeState(stateRef.current, removeMirrorAfterConfirmedWrite);
            return;
          }
          if (seeded && edited) {
            if (nativeSavedAt > localSavedAt) {
              // F-2: strictly newer native (the dropped-local-write signature)
              // wins even over the pre-load edit; the decision is logged (F-3).
              logger.warn('STORAGE', 'Newer native snapshot restored over pre-load edit', {
                nativeSavedAt,
                localSavedAt,
              });
            } else {
              // Case B: the pre-load edit survives and the native snapshot is
              // discarded — never silently (F-3): stale/legacy native stamps
              // lose here and are logged too.
              logger.warn('STORAGE', 'Pre-load edit kept; native snapshot discarded', {
                nativeSavedAt,
                localSavedAt,
              });
              return;
            }
          } else if (edited) {
            // Case A: pre-load edits made on top of purged-localStorage
            // defaults are superseded by the native backup — log it so the
            // loss is visible in diagnostics instead of silent.
            logger.warn('STORAGE', 'Pre-load edits superseded by native restore');
          }
          // Restore wins: replace the held pre-load snapshot with the restored
          // state BEFORE dispatching, so a parked flush can never write the
          // superseded snapshot over the backup it came from.
          void saveNativeState(nativeState);
          dispatch({ type: 'RESTORE_BACKUP', payload: nativeState });
          // Native file won. Delete the leftover mirror only when a real
          // native stamp proves it is at least as new as the local copy;
          // legacy zero-stamp ambiguity keeps the local copy (mirror writes
          // are stopped on native, so keeping it cannot throw quota).
          if (nativeSavedAt > 0 && nativeSavedAt >= localSavedAt) {
            removeLocalMirror();
          }
        } else {
          // First native launch: seed native storage from localStorage if present.
          // `loadFromStorage()` returns DEFAULT_STATE when nothing is stored, so
          // gate on the raw key (captured at mount — see the merge policy above)
          // to avoid pointlessly seeding the default.
          if (seeded) {
            // Seed from LIVE state, not loadFromStorage(): with the mirror
            // gone, the local copy no longer contains pre-load edits, and
            // seeding from it would overwrite the edit queued behind the
            // load hold. Live state is the local document plus any edits.
            void saveNativeState(stateRef.current, removeMirrorAfterConfirmedWrite);
          } else {
            // Fresh install: a pre-probe mirror attempt may have written the
            // key. Delete it once a native write confirms.
            void saveNativeState(stateRef.current, removeMirrorAfterConfirmedWrite);
          }
        }
      })
      .catch(() => {
        // Load rejection: keep the current state (no restore, no seed); the
        // write hold is released by loadNativeState()'s settle path.
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // -------------------------------------------------------------------------
  // Save status. trackingRef holds the latest result of each writer for each
  // persistence revision; deriveSaveStatus() turns that into what the UI
  // shows. setSaveStatus runs only when the derived value changes.
  // -------------------------------------------------------------------------
  const [initialSaveTracking] = useState<SaveTracking>(() =>
    createSaveTracking(
      // Measured after loadFromStorage(), which may have written a backup key.
      measureOtherLocalKeys(),
      typeof state.lastSaved === 'number' && state.lastSaved > 0 ? state.lastSaved : null,
    ),
  );
  const trackingRef = useRef<SaveTracking>(initialSaveTracking);
  const [saveStatus, setSaveStatus] = useState<SaveStatusValue>(() =>
    deriveSaveStatus(initialSaveTracking),
  );
  const publishedSaveStatusRef = useRef<SaveStatusValue>(saveStatus);
  // Bumped when the cover-migration hold releases while a revision is held,
  // so the persistence effect runs again even if settling dispatched nothing.
  const [saveNudge, setSaveNudge] = useState(0);

  // Platform probe (native/web/unknown), run at mount and cached. A tick
  // re-runs the persistence effect once the answer lands.
  const platformRef = useRef<'native' | 'web' | 'unknown'>('unknown');
  const probeFailedRef = useRef(false);
  // A local write failure held unpublished while the probe was pending.
  const heldLocalFailureRef = useRef(false);
  const probeInFlightRef = useRef(false);
  const [platformTick, setPlatformTick] = useState(0);
  const startPlatformProbe = useCallback(() => {
    if (probeInFlightRef.current || platformRef.current !== 'unknown') return;
    probeInFlightRef.current = true;
    // Backstop: a probe that never resolves must not stall web saves forever.
    // After the timeout we fall back to web behaviour; a late resolution
    // still applies (and stops mirror writes if it turns out native).
    const timeoutId = setTimeout(() => {
      if (platformRef.current === 'unknown' && !probeFailedRef.current) {
        probeFailedRef.current = true;
        setPlatformTick((n) => n + 1);
      }
    }, 2000);
    void probeNativePlatformState()
      .catch(() => 'unknown' as const)
      .then((result) => {
        clearTimeout(timeoutId);
        probeInFlightRef.current = false;
        if (result === 'unknown') {
          // Fall back to web behaviour; nudge once so the pending revision is written.
          if (!probeFailedRef.current) {
            probeFailedRef.current = true;
            setPlatformTick((n) => n + 1);
          }
          return;
        }
        platformRef.current = result;
        // Re-run persistence only when it changes the outcome: native (mark
        // local not-applicable) or a held failure to publish on web. A plain
        // web resolution needs no extra revision/write.
        if (result === 'native' || heldLocalFailureRef.current) {
          heldLocalFailureRef.current = false;
          setPlatformTick((n) => n + 1);
        }
      });
  }, []);
  useEffect(() => {
    startPlatformProbe();
  }, [startPlatformProbe]);

  const recordAndDerive = useCallback((update: (current: SaveTracking) => SaveTracking) => {
    const updated = update(trackingRef.current);
    const derived = deriveSaveStatus(updated);
    trackingRef.current = { ...updated, lastSavedAt: derived.lastSavedAt };
    if (!sameSaveStatusValue(publishedSaveStatusRef.current, derived)) {
      publishedSaveStatusRef.current = derived;
      setSaveStatus(derived);
    }
  }, []);

  // Cover migration hold: when the INITIAL state has a legacy (dataUrl-only)
  // cover, autosave must not persist anything until the one-time migration
  // effect below has resolved the cover (or determined there's nothing to
  // migrate / given up and kept the fallback) — otherwise a save racing the
  // migration could write a half-migrated cover shape to disk.
  const migrationHoldRef = useRef(hasLegacyCoverDataUrl(state.cover));
  // Legacy covers already attempted (keyed by dataUrl), so a cover that
  // arrives later via loadNativeState -> RESTORE_BACKUP gets re-checked
  // exactly once, and StrictMode's dev double-invoke still only runs the
  // migration once per cover.
  const attemptedCoverDataUrlsRef = useRef<Set<string>>(new Set());

  // Some Safari versions have been observed to hang IndexedDB requests
  // indefinitely; without a timeout a stuck migration would block autosave
  // forever and silently eat the user's edits.
  const MIGRATION_TIMEOUT_MS = 30000;

  useEffect(() => {
    const coverAtStart = state.cover;
    if (!hasLegacyCoverDataUrl(coverAtStart)) return;
    const dataUrlAtStart = coverAtStart?.dataUrl ?? null;
    if (dataUrlAtStart === null) return;
    if (attemptedCoverDataUrlsRef.current.has(dataUrlAtStart)) {
      // Already attempted (or in flight) for this exact cover.
      return;
    }
    attemptedCoverDataUrlsRef.current.add(dataUrlAtStart);
    migrationHoldRef.current = true;

    let cancelled = false;
    let timedOut = false;
    let settled = false;

    const timeoutId = setTimeout(() => {
      if (cancelled || timedOut) return;
      timedOut = true;
      migrationHoldRef.current = false;
      if (trackingRef.current.held) setSaveNudge((n) => n + 1);
      logger.warn('MEDIA', 'Cover migration timed out; keeping cover as fallback', {
        fileName: coverAtStart?.fileName ?? 'cover image',
      });
      dispatch({
        type: 'SET_STORAGE_ERROR',
        payload: ERR_IMAGE_MIGRATION_FAILED(
          coverAtStart?.fileName ?? 'cover image',
          'the migration timed out',
        ),
      });
    }, MIGRATION_TIMEOUT_MS);

    void migrateLegacyCover(coverAtStart, dataUrlAtStart)
      .then((result) => {
        // Set before any dispatch: a dispatch that re-runs this effect must
        // not see an unsettled run and un-mark the cover as attempted.
        settled = true;
        if (cancelled || timedOut) return;
        const liveCover = stateRef.current.cover;
        const sameCoverStillPresent = (liveCover?.dataUrl ?? null) === dataUrlAtStart;
        if (result.status === 'migrated' && result.imageId && sameCoverStillPresent) {
          dispatch({ type: 'SET_COVER_IMAGE_ID', payload: { imageId: result.imageId } });
        } else if (result.status === 'failed-keeping-fallback') {
          dispatch({
            type: 'SET_STORAGE_ERROR',
            payload: ERR_IMAGE_MIGRATION_FAILED(
              coverAtStart?.fileName ?? 'cover image',
              result.reason ?? 'the cover image could not be saved to storage',
            ),
          });
        }
      })
      .catch((err) => {
        settled = true;
        if (cancelled || timedOut) return;
        logger.error('MEDIA', 'Unexpected failure during cover migration', {
          error: err instanceof Error ? err.message : String(err),
        });
        dispatch({
          type: 'SET_STORAGE_ERROR',
          payload: ERR_IMAGE_MIGRATION_FAILED(
            coverAtStart?.fileName ?? 'cover image',
            'an unexpected error occurred',
          ),
        });
      })
      .finally(() => {
        clearTimeout(timeoutId);
        // A cancelled run's hold was already released by the cleanup, and a
        // newer run for a replaced cover may own it now. Releasing it here
        // would let that cover be persisted mid-migration. No revision is
        // stranded: the cleanup runs before the persistence effect in the
        // same commit, so that pass sees no hold and writes.
        if (cancelled || timedOut) return;
        migrationHoldRef.current = false;
        // Settling may dispatch nothing (nothing to migrate, or the cover was
        // replaced meanwhile), and a dispatch from .then can render while the
        // hold is still set. Either way a held revision would never be
        // written, so nudge the persistence effect.
        if (trackingRef.current.held) setSaveNudge((n) => n + 1);
      });

    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
      // Unmounting while the migration is in flight must still release the
      // hold so a remounted provider (or, if the app is simply torn down,
      // nothing) isn't left permanently unable to save.
      migrationHoldRef.current = false;
      // An unsettled run was discarded (unmount, cover change, StrictMode
      // dev double-mount): un-mark the cover so it retries if it returns via
      // undo or RESTORE_BACKUP, or on the second StrictMode mount. A settled
      // run (migrated or failed-keeping-fallback) stays marked: no retry loop.
      if (!settled) attemptedCoverDataUrlsRef.current.delete(dataUrlAtStart);
    };
  }, [state.cover]);

  // Auto-save on every state change. Each pass is one revision in trackingRef;
  // results go to the save status, never into AppState.
  // F-2: the snapshot is stamped ONCE and the SAME stamped snapshot goes to
  // both writers, so `lastSaved` means "when this document version was saved"
  // identically in the local and the native copy and the boot-time recency
  // comparison is sound. Calling Date.now() twice (one per writer) would give
  // the two copies different stamps and silently degrade the comparison again.
  useEffect(() => {
    const revision = trackingRef.current.revision + 1;
    if (migrationHoldRef.current) {
      // Cover migration hasn't settled yet: never persist a half-migrated
      // cover shape. The revision is marked held; releasing the hold bumps
      // saveNudge so this effect runs again and writes it.
      recordAndDerive((t) => ({ ...t, revision, held: true }));
      return;
    }
    const stamp = Date.now();
    const stamped = { ...state, lastSaved: stamp };
    const platform = platformRef.current;
    if (platform === 'unknown' && probeFailedRef.current) startPlatformProbe();
    if (platform === 'native') {
      // Native file is the only store: never write the localStorage mirror.
      recordAndDerive((t) => ({
        ...t,
        revision,
        held: false,
        local: 'not-applicable',
        payloadChars: 0,
      }));
    } else {
      // Web, or platform not yet known: write localStorage synchronously as
      // always (web persistence must not wait on the probe). While the probe
      // is still pending, a local failure is HELD unpublished: if this turns
      // out to be native, the mirror failure is discarded (local becomes
      // not-applicable); if web, the probe-resolution tick re-runs this
      // effect and the failure is recorded then. saveToStorage catches the
      // quota throw internally, so no FATAL can escape on native.
      const { error, payloadChars, quotaExceeded } = saveToStorage(stamped);
      const holdFailure = error !== null && platform === 'unknown' && !probeFailedRef.current;
      heldLocalFailureRef.current = holdFailure;
      recordAndDerive((t) => ({
        ...t,
        revision,
        held: false,
        local: holdFailure
          ? null
          : error
            ? { revision, ok: false, error, stamp }
            : { revision, ok: true, error: null, stamp },
        payloadChars,
        // A full quota means the cached size of the other keys is likely stale.
        otherKeysChars: quotaExceeded ? measureOtherLocalKeys() : t.otherKeysChars,
      }));
    }
    void saveNativeState(stamped, (result) => {
      // A confirmed (non-skipped) native write proves we are on native even
      // when the probe failed or timed out: stop mirror writes and retract
      // any published/held local failure (prevents a false FATAL on native).
      if (result.ok && !result.skipped && platformRef.current !== 'native') {
        platformRef.current = 'native';
        heldLocalFailureRef.current = false;
        setPlatformTick((n) => n + 1);
      }
      recordAndDerive((t) => {
        if (result.ok && result.skipped) return { ...t, native: 'not-applicable' };
        // Coalesced writes can settle out of order: never let an older
        // revision's result replace a newer one.
        if (t.native !== null && t.native !== 'not-applicable' && revision < t.native.revision) {
          return t;
        }
        return {
          ...t,
          native: result.ok
            ? { revision, ok: true, error: null, stamp: Date.now() }
            : { revision, ok: false, error: ERR_NATIVE_SAVE_FAILED(result.message), stamp: Date.now() },
        };
      });
    });
  }, [state, saveNudge, platformTick, startPlatformProbe, recordAndDerive]);

  // While the latest change has failed to save, ask the browser to confirm
  // leaving. Registered only while failed, so a normal close never prompts.
  const saveFailed = saveStatus.status.kind === 'failed';
  useEffect(() => {
    if (!saveFailed) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // Chrome before 119 and older Safari show the prompt only when returnValue is set.
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [saveFailed]);

  // Publish the live stack for backup call sites that cannot reach the hook.
  useEffect(() => {
    setActiveHistorySnapshot(history.past);
  }, [history.past]);

  // A pending typing burst must never fire after the provider is gone.
  useEffect(() => () => clearTextTimer(), [clearTextTimer]);

  return (
    <HistoryContext.Provider value={historyValue}>
      <AppContext.Provider value={state}>
        <AppDispatchContext.Provider value={dispatch}>
          <SaveStatusContext.Provider value={saveStatus}>
            {children}
          </SaveStatusContext.Provider>
        </AppDispatchContext.Provider>
      </AppContext.Provider>
    </HistoryContext.Provider>
  );
}
