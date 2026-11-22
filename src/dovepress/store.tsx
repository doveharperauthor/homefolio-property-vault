import React, {
  createContext,
  useContext,
  useReducer,
  useEffect,
  ReactNode,
} from 'react';
import {
  AppState,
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
import { DEFAULT_THEMES } from './themes';
import { logger } from './logger';
import { AppError, ERR_STORAGE_QUOTA_EXCEEDED } from './errors';

// ---------------------------------------------------------------------------
// Action types
// ---------------------------------------------------------------------------

export type AppAction =
  | { type: 'SET_RAW_TEXT'; payload: string }
  | { type: 'SET_FRONT_MATTER'; payload: Partial<FrontMatter> }
  | { type: 'SET_CHAPTERS'; payload: Chapter[] }
  | { type: 'UPDATE_CHAPTER'; payload: Partial<Chapter> & { id: string } }
  | { type: 'ADD_CHAPTER'; payload: Chapter }
  | { type: 'DELETE_CHAPTER'; payload: { id: string } }
  | { type: 'REORDER_CHAPTERS'; payload: { newOrder: string[] } }
  | { type: 'SET_COVER'; payload: CoverImage }
  | { type: 'REMOVE_COVER' }
  | { type: 'SET_ACTIVE_THEME'; payload: { id: ThemeId } }
  | { type: 'UPDATE_THEME'; payload: ThemeSettings }
  | { type: 'SAVE_CUSTOM_THEME'; payload: ThemeSettings }
  | { type: 'DELETE_THEME'; payload: { id: ThemeId } }
  | { type: 'SET_VIEW_MODE'; payload: { mode: ViewMode } }
  | { type: 'SET_DEVICE_MODE'; payload: { mode: DeviceMode } }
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
  | { type: 'REFRESH_CUSTOM_FONTS' };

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

const DEFAULT_STATE: AppState = {
  customFontsVersion: 0,
  frontMatter: {
    title: 'My Novel',
    author: '',
    penName: '',
    dedication: '',
    copyrightText: '',
    aboutAuthor: '',
  },
  chapters: [],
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
  isSaving: false,
  lastSaved: 0,
  storageError: null,
  darkMode: false,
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
      // Ensure DEFAULT_THEMES are always present (merge in any missing built-ins)
      const builtInIds = new Set(DEFAULT_THEMES.map((t) => t.id));
      const storedIds = new Set(parsedThemes.map((t) => t.id));
      const missingBuiltIns = DEFAULT_THEMES.filter((t) => !storedIds.has(t.id));
      return {
        ...DEFAULT_STATE,
        ...parsed,
        activeThemeId: migrateThemeId(parsed.activeThemeId ?? DEFAULT_STATE.activeThemeId),
        series: (parsed.series ?? []).map((s) => ({ ...s, theme: migrateThemeId(s.theme) })),
        books: (parsed.books ?? []).map((b) => ({
          ...b,
          themeOverride:
            b.themeOverride === null || b.themeOverride === undefined
              ? null
              : migrateThemeId(b.themeOverride),
        })),
        themes: [...missingBuiltIns, ...parsedThemes.filter((t) => !builtInIds.has(t.id) || storedIds.has(t.id))],
        // Older saves have no darkMode field — normalize to light mode, never undefined.
        darkMode: parsed.darkMode ?? false,
      };
    }
  } catch (err) {
    if (raw !== null) {
      try {
        localStorage.setItem(`DOVEPRESS_CORRUPTED_BACKUP_${Date.now()}`, raw);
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

function saveToStorage(state: AppState): AppError | null {
  const { storageError: _omit, ...persisted } = state;
  void _omit;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(persisted));
    return null;
  } catch (err) {
    const code = (err as unknown as { code?: number }).code;
    const isQuota =
      err instanceof Error &&
      (err.name === 'QuotaExceededError' || code === 22 || code === 1014);
    if (isQuota) {
      logger.error('STORAGE', 'Local storage quota exceeded while saving manuscript', {
        error: err instanceof Error ? err.message : String(err),
      });
      return ERR_STORAGE_QUOTA_EXCEEDED();
    }
    logger.error('STORAGE', 'Failed to save manuscript to local storage', {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

// ---------------------------------------------------------------------------
// Reducer
// ---------------------------------------------------------------------------

export function appReducer(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case 'SET_RAW_TEXT':
      return { ...state, rawText: action.payload };

    case 'SET_FRONT_MATTER':
      return { ...state, frontMatter: { ...state.frontMatter, ...action.payload } };

    case 'SET_CHAPTERS':
      return { ...state, chapters: action.payload };

    case 'UPDATE_CHAPTER':
      return {
        ...state,
        chapters: state.chapters.map((ch) =>
          ch.id === action.payload.id ? { ...ch, ...action.payload } : ch,
        ),
      };

    case 'ADD_CHAPTER':
      return { ...state, chapters: [...state.chapters, action.payload] };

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

    case 'SET_COVER':
      return { ...state, cover: action.payload };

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

    case 'RESTORE_BACKUP':
      return {
        ...action.payload,
        setupDone: true,
        lastSaved: Date.now(),
        // Legacy backups predate dark mode — restore them in light mode.
        darkMode: action.payload.darkMode ?? false,
      };

    default:
      return state;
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
  const [state, dispatch] = useReducer(appReducer, undefined, loadFromStorage);

  // Sync dark mode to the document root. This drives app-interface styling only;
  // the book interior keeps the author's theme.backgroundColor / theme.textColor.
  useEffect(() => {
    document.documentElement.classList.toggle('dark', state.darkMode === true);
    document.documentElement.style.colorScheme = state.darkMode ? 'dark' : 'light';
  }, [state.darkMode]);

  // Auto-save on every state change
  useEffect(() => {
    const error = saveToStorage({ ...state, lastSaved: Date.now() });
    if (error && state.storageError?.code !== error.code) {
      dispatch({ type: 'SET_STORAGE_ERROR', payload: error });
    } else if (!error && state.storageError) {
      dispatch({ type: 'SET_STORAGE_ERROR', payload: null });
    }
  }, [state]);

  return (
    <AppContext.Provider value={state}>
      <AppDispatchContext.Provider value={dispatch}>
        {children}
      </AppDispatchContext.Provider>
    </AppContext.Provider>
  );
}
