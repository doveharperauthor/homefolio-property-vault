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
import { loadNativeState, saveNativeState } from './nativeStorage';
import { AppError, ERR_STORAGE_QUOTA_EXCEEDED } from './errors';
import {
  HISTORY_MAX,
  HistoryContext,
  createHistoryEntry,
  pushEntry,
  setActiveHistorySnapshot,
  type HistoryEntry,
  type HistoryState,
} from './historyStore';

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
  | { type: 'REFRESH_CUSTOM_FONTS' }
  | { type: 'HISTORY_RESTORE'; payload: AppState };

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

    case 'HISTORY_RESTORE':
      // Plain state replacement. Never RESTORE_BACKUP: undo must not force
      // setupDone or rewrite lastSaved.
      return { ...action.payload };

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

/**
 * A slider drag / stepper burst rewrites only the trailing value of its label
 * ("Changed line spacing to 1.7" → "… 1.8"), so the label FAMILY is what
 * identifies one continuous gesture for coalescing.
 */
function labelFamily(label: string): string {
  const idx = label.lastIndexOf(' to ');
  return idx === -1 ? label : label.slice(0, idx);
}

/** Human-readable description of an action. `null` means "do not record". */
export function labelForAction(action: AppAction, state: AppState): string | null {
  switch (action.type) {
    case 'SET_RAW_TEXT':
      return 'Edited manuscript';

    case 'SET_FRONT_MATTER':
      return 'Edited book details';

    case 'SET_CHAPTERS':
      return 'Edited chapters';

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

    case 'DELETE_CHAPTER':
      return 'Deleted chapter';

    case 'REORDER_CHAPTERS':
      return 'Reordered chapters';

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
    commitHistory((h) => ({
      past: pushEntry(
        h.past,
        createHistoryEntry(pending.hadText ? 'Edited manuscript' : 'Edited chapters', pending.baseState),
      ),
      future: [],
    }));
  }, [clearTextTimer, commitHistory]);

  /**
   * Every panel dispatch flows through here, so the whole app is undoable with
   * zero panel changes. `rawDispatch` stays internal (undo/redo and the
   * auto-save error plumbing must never record themselves).
   */
  const dispatch = useCallback(
    (action: AppAction) => {
      // Whole-library swaps start a fresh history.
      if (action.type === 'LOAD_SAMPLE' || action.type === 'RESTORE_BACKUP') {
        clearTextTimer();
        pendingTextRef.current = null;
        commitHistory(() => ({ past: [], future: [] }));
        rawDispatch(action);
        return;
      }

      const label = labelForAction(action, stateRef.current);

      // Text: debounced 1000ms typing-pause grouping. SET_RAW_TEXT and
      // SET_CHAPTERS fire together per keystroke and fold into one entry.
      if (label !== null && isTextAction(action)) {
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
            return { past: [...h.past.slice(0, -1), { ...top, label }], future: [] };
          }
          return { past: pushEntry(h.past, createHistoryEntry(label, snapshot)), future: [] };
        });
        rawDispatch(action);
        return;
      }

      rawDispatch(action);
    },
    [clearTextTimer, commitHistory, flushPendingText],
  );

  const undo = useCallback(() => {
    flushPendingText();
    const top = historyRef.current.past[historyRef.current.past.length - 1];
    if (!top) return;
    const current = stateRef.current;
    commitHistory((h) => ({
      past: h.past.slice(0, -1),
      // The future entry carries the CURRENT state so redo returns to it.
      future: pushEntry(h.future, createHistoryEntry(top.label, current)),
    }));
    rawDispatch({ type: 'HISTORY_RESTORE', payload: top.state });
  }, [commitHistory, flushPendingText]);

  const redo = useCallback(() => {
    const top = historyRef.current.future[historyRef.current.future.length - 1];
    if (!top) return;
    const current = stateRef.current;
    commitHistory((h) => ({
      past: pushEntry(h.past, createHistoryEntry(top.label, current)),
      future: h.future.slice(0, -1),
    }));
    rawDispatch({ type: 'HISTORY_RESTORE', payload: top.state });
  }, [commitHistory]);

  const restoreHistory = useCallback(
    (entries: HistoryEntry[]) => {
      commitHistory(() => ({ past: entries.slice(-HISTORY_MAX), future: [] }));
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
    }),
    [history, undo, redo, restoreHistory],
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
            void saveNativeState(stateRef.current);
            return;
          }
          const edited = docKey(state) !== liveKey;
          const localSavedAt = bootRef.current?.localSavedAt ?? 0;
          const nativeSavedAt = typeof nativeState.lastSaved === 'number' ? nativeState.lastSaved : 0;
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
        } else {
          // First native launch: seed native storage from localStorage if present.
          // `loadFromStorage()` returns DEFAULT_STATE when nothing is stored, so
          // gate on the raw key (captured at mount — see the merge policy above)
          // to avoid pointlessly seeding the default.
          if (seeded) {
            const currentLocal = loadFromStorage();
            void saveNativeState(currentLocal);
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

  // Auto-save on every state change (RAW dispatch: plumbing is never recorded).
  // F-2: the snapshot is stamped ONCE and the SAME stamped snapshot goes to
  // both writers, so `lastSaved` means "when this document version was saved"
  // identically in the local and the native copy and the boot-time recency
  // comparison is sound. Calling Date.now() twice (one per writer) would give
  // the two copies different stamps and silently degrade the comparison again.
  useEffect(() => {
    const stamped = { ...state, lastSaved: Date.now() };
    const error = saveToStorage(stamped);
    if (error && state.storageError?.code !== error.code) {
      rawDispatch({ type: 'SET_STORAGE_ERROR', payload: error });
    } else if (!error && state.storageError) {
      rawDispatch({ type: 'SET_STORAGE_ERROR', payload: null });
    }
    void saveNativeState(stamped);
  }, [state]);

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
          {children}
        </AppDispatchContext.Provider>
      </AppContext.Provider>
    </HistoryContext.Provider>
  );
}
