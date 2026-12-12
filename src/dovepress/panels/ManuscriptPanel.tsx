import React, { useRef, useCallback, useState, useEffect } from 'react';
import { insertAtCursor, chapterIndexAtCursor, chapterSpanAtCursor } from '../narrativeInsert';
import { InsertNarrativeModal } from '../components/InsertNarrativeModal';
import { UndoStrip } from './ChaptersPanel';
import { useAppState, useAppDispatch } from '../store';
import { useHistory } from '../historyStore';
import { detectChapters, detectChaptersWithFallback, dropEmptyChapters, emptyChaptersWarning, parseManuscriptFile, decodeBuffer } from '../chapterDetector';
import { serializeChaptersToMarkdown } from '../chapterFormat';
import { countTextWords, countBookWords } from '../bookWords';
import { splitEpigraph, joinEpigraph } from '../narrativeInsert';
import { findUnclosedFences, unclosedFenceWarning } from '../narrativeInsert';
import { parseContentBlocks } from '../narrativeBlocks';
import { ERR_IMPORT_NO_CONTENT, ERR_IMPORT_ZERO_CHAPTERS, toAppError, type AppError } from '../errors';
import { ErrorAlert } from '../components/ErrorDialog';
import { SAMPLE_MANUSCRIPT, SAMPLE_FRONT_MATTER } from '../sample';
import { toast } from 'sonner';
import { cleanTypographicText } from '../typographyCleaner';
import FindReplaceModal from '../components/FindReplaceModal';
import {
  computeSplitPoint,
  isOutsideChapterSpan,
  OUTSIDE_SPLIT_POINT,
  splitBlockedMessage,
} from '../splitPoint';
import { splitChapter } from '../chapterOps';
import { contentToRawOffset, getChapterRawMap, pointRawOffset, rawToContentOffset } from '../splitOffset';
import { splitPreview, type SplitMode } from '../splitMode';
import { SplitTitleDialog } from '../SplitTitleDialog';
import { mergeDerivedChapterMetadata } from '../chapterMerge';
import {
  buildScrivenerProjection,
  commitScrivenerProjection,
  type ScrivenerProject,
  type ScrivenerProjection,
} from '../parsers/scrivenerParser';
import { ScrivenerImportModal } from '../components/ScrivenerImportModal';
import { ReplaceManuscriptModal } from '../components/ReplaceManuscriptModal';
import {
  ImportDetailsModal,
  type ImportDetailsSummary,
  type ImportDetailsValues,
} from '../components/ImportDetailsModal';
import { countImportDetails } from '../components/importCounts';
import { deleteImageRecord } from '../imageStorage';
import type { BookPart } from '../types';

type ChapterList = ReturnType<typeof detectChapters>;

const DETAIL_KEYS: (keyof ImportDetailsValues)[] = [
  'title',
  'author',
  'penName',
  'dedication',
  'copyrightText',
  'aboutAuthor',
];

// Looser than the import-side pattern on purpose: a false "still used" only
// keeps a record, a false "unused" deletes live data.
const IMAGE_REF = /image:([A-Za-z0-9_-]+)/g;

function addImageIds(text: unknown, into: Set<string>): void {
  if (typeof text !== 'string' || !text.includes('image:')) return;
  for (const m of text.matchAll(IMAGE_REF)) if (m[1]) into.add(m[1]);
}

// Scans every string value of a plain object (frontMatter, cover).
function addValueImageIds(obj: unknown, into: Set<string>): void {
  if (obj && typeof obj === 'object') for (const v of Object.values(obj)) addImageIds(v, into);
}

// Collects image ids from a state-like object: rawText, every string field of
// every chapter, frontMatter and cover values, and (one level deep) every book.
function addStateImageIds(source: unknown, into: Set<string>, nested = false): void {
  if (!source || typeof source !== 'object') return;
  const s = source as {
    rawText?: unknown;
    chapters?: unknown;
    books?: unknown;
    frontMatter?: unknown;
    cover?: unknown;
  };
  addImageIds(s.rawText, into);
  addValueImageIds(s.frontMatter, into);
  addValueImageIds(s.cover, into);
  if (Array.isArray(s.chapters)) {
    for (const ch of s.chapters) {
      if (ch && typeof ch === 'object') for (const v of Object.values(ch)) addImageIds(v, into);
    }
  }
  if (!nested && Array.isArray(s.books)) for (const b of s.books) addStateImageIds(b, into, true);
}

interface PendingImport {
  markdown: string;
  format: string;
  fileName: string;
  warnings: string[];
  chapters: ChapterList;
  parts: BookPart[];
  /** True when this import re-reads the file already imported (encoding re-decode). */
  isRerun?: boolean;
}

// Scrivener and Kindle Create files are binary containers, so there is no text
// encoding to choose and re-decoding does not apply.
function isBinaryImportFormat(format: string | null | undefined): boolean {
  return format === 'Scrivener' || format === 'Kindle Create' || format === 'KindleCreate';
}

interface ImportSummary {
  format: string;
  chapterCount: number;
  words: number;
  warnings: string[];
}

const ENCODINGS = ['auto', 'utf-8', 'windows-1252', 'iso-8859-1', 'utf-16le', 'utf-16be'];

const ENCODING_LABELS: Record<string, string> = {
  auto: 'Auto',
  'utf-8': 'UTF-8',
  'windows-1252': 'Windows-1252',
  'iso-8859-1': 'ISO-8859-1',
  'utf-16le': 'UTF-16LE',
  'utf-16be': 'UTF-16BE',
};

function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function wordCount(text: string): number {
  if (!text.trim()) return 0;
  return countTextWords(text);
}

function formatWordCount(n: number): string {
  return n.toLocaleString() + ' words';
}

// Occurrence number of list[i]'s title among chapters sharing that title.
// Chapter ids are regenerated on every parse, so title + occurrence is the
// stable key for matching a live-derived chapter to a state chapter.
function titleOccurrence(list: { title?: string }[], i: number): number {
  const t = list[i]?.title?.trim() ?? '';
  let n = 0;
  for (let k = 0; k < i; k++) {
    if ((list[k]?.title?.trim() ?? '') === t) n++;
  }
  return n;
}

// State chapter whose title (and occurrence among same-title chapters) matches.
function findByTitleOccurrence<T extends { title?: string }>(
  list: T[],
  title: string,
  occurrence: number,
): { index: number; chapter: T } | null {
  let n = 0;
  for (let i = 0; i < list.length; i++) {
    if ((list[i]?.title?.trim() ?? '') !== title) continue;
    if (n === occurrence) return { index: i, chapter: list[i] as T };
    n++;
  }
  return null;
}

// Title of the chapter containing `cursor`, or the fallback chapter's title
// for a manuscript with no headings. Detects chapters on the full text.
function chapterTitleAtCursor(text: string, cursor: number): string {
  const chapters = detectChapters(text);
  const idx = chapterIndexAtCursor(text, cursor);
  if (idx < 0) return chapters[0]?.title?.trim() || 'Manuscript';
  return chapters[idx]?.title?.trim() || 'Manuscript';
}

// Human label for a built narrative snippet.
function snippetKind(snippet: string): string {
  const s = snippet.trimStart();
  if (s.startsWith('```verse')) return 'Poem';
  if (s.startsWith('```letter')) return 'Letter';
  if (s.startsWith('```chat')) return 'Chat';
  if (/^>\s/m.test(s)) return 'Quote';
  return 'Scene break';
}

interface ManuscriptPanelProps {
  splitMode?: SplitMode | null;
  onSplitModeChange?: (mode: SplitMode | null) => void;
}

const ManuscriptPanel: React.FC<ManuscriptPanelProps> = ({
  splitMode = null,
  onSplitModeChange = () => {},
}) => {
  const state = useAppState();
  const dispatch = useAppDispatch();
  const history = useHistory();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastBufferRef = useRef<ArrayBuffer | null>(null);
  const lastFormatRef = useRef<string>('TXT');
  const lastFileNameRef = useRef<string>('');
  const lastWarningsRef = useRef<string[]>([]);
  const snapshotRef = useRef<{
    rawText: string;
    chapters: ChapterList;
    parts: BookPart[];
    frontMatter: typeof state.frontMatter;
    bookTitle: string | undefined;
  } | null>(null);
  // Latest state chapters, read when typing, inserting or undoing an insert
  // re-derives chapters from text and must carry their metadata over.
  const chaptersRef = useRef(state.chapters);
  chaptersRef.current = state.chapters;
  // Latest state and history for async paths (Cancel, Undo, Scrivener commit).
  const latestRef = useRef({ state, history });
  latestRef.current = { state, history };

  const [loading, setLoading] = useState<string | null>(null);
  const [importError, setImportErrorState] = useState<AppError | null>(null);
  const [importFormat, setImportFormat] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingImport | null>(null);
  const [scrivenerProject, setScrivenerProject] = useState<ScrivenerProject | null>(null);

  // D2: opening-quote (epigraph) line for the chapter the cursor sits in.
  const [epigraphEditId, setEpigraphEditId] = useState<string | null>(null);
  const [epigraphQuote, setEpigraphQuote] = useState('');
  const [epigraphAuthor, setEpigraphAuthor] = useState('');
  const [epigraphSaved, setEpigraphSaved] = useState(false);
  const epigraphSavedTimer = useRef<number | null>(null);

  // Chapters in document order — the store is the source of truth for epigraphs.
  function orderedChapters() {
    return [...state.chapters].sort((a, b) => a.order - b.order);
  }

  // Stable identity of the chapter whose epigraph editor is open. Chapter
  // ids are regenerated on every parse, so the editor tracks the chapter by
  // title + occurrence — counted separately on each side, because the live
  // list is in text order and the state list is in user-reordered order and
  // the two orders only agree when nothing was reordered. The live index
  // and live count let the editor tell a rename (same count, chapter still
  // at the recorded index) from a delete (count changed or index gone), and
  // the live title count catches a same-title heading added above the target
  // after open, which would otherwise shift the recorded occurrence.
  const epigraphEditTargetRef = useRef<{
    title: string;
    liveOccurrence: number;
    stateOccurrence: number;
    liveIndex: number;
    liveCount: number;
    liveTitleCount: number;
  } | null>(null);

  // Resolve the editor's target chapter in a fresh live parse. Returns the
  // live chapter's current title, occurrence and index, or null when the
  // chapter is gone. A rename is tolerated: when the title no longer
  // resolves but the chapter count is unchanged and a chapter still sits at
  // the recorded live index, that chapter is the renamed target. A delete
  // changes the count (or removes the chapter), so it resolves to null.
  function resolveEditTarget(live: ChapterList): {
    title: string;
    occurrence: number;
    liveIndex: number;
  } | null {
    const target = epigraphEditTargetRef.current;
    if (!target) return null;
    const byTitle = findByTitleOccurrence(live, target.title, target.liveOccurrence);
    if (byTitle) {
      return { title: target.title, occurrence: target.liveOccurrence, liveIndex: byTitle.index };
    }
    const atIndex = live[target.liveIndex];
    if (atIndex && live.length === target.liveCount) {
      const title = atIndex.title?.trim() ?? '';
      return { title, occurrence: titleOccurrence(live, target.liveIndex), liveIndex: target.liveIndex };
    }
    return null;
  }

  // The chapter the cursor is in, or null when there is none.
  // A cursor before the first heading (including position 0, i.e. before any
  // click) belongs to chapter one, so the line is visible on first render.
  // Resolved from LIVE TEXT ONLY and matched to the state chapter by title +
  // occurrence: indexing the user-reorderable state list with a text-order
  // index would write the epigraph to the wrong chapter after a reorder.
  function epigraphChapterAtCursor() {
    const chapters = orderedChapters();
    const live = detectChapters(rawText);
    const idx = chapterIndexAtCursor(rawText, cursorPos);
    // The fallback chapter is the TEXT-first chapter, not the first chapter
    // in user-reordered state order: a cursor before the first heading
    // belongs to chapter one as it appears in the text. With no headings
    // the live parse holds the single fallback chapter; with no text at
    // all there is no live chapter and the state fallback is all that's left.
    const liveTarget = live[idx] ?? live[0];
    if (!liveTarget) return chapters[0] ?? null;
    const hit = findByTitleOccurrence(
      [...state.chapters],
      liveTarget.title?.trim() ?? '',
      titleOccurrence(live, live.indexOf(liveTarget)),
    );
    return hit ? hit.chapter : null;
  }

  function openEpigraphEditor(id: string) {
    const chapter = state.chapters.find((c) => c.id === id);
    if (!chapter) return;
    const { quote, attribution } = splitEpigraph(chapter.epigraph ?? '');
    if (epigraphSavedTimer.current !== null) {
      window.clearTimeout(epigraphSavedTimer.current);
      epigraphSavedTimer.current = null;
    }
    const sIdx = state.chapters.findIndex((c) => c.id === id);
    // The editor opens for the chapter the cursor is in, so its live
    // position comes from the cursor, not from the state id: ids are
    // regenerated on every parse. Occurrence is counted separately on each
    // side — live order for the live lookup, state order for the state
    // lookup — because a reorder makes the two orders differ, and one
    // shared occurrence can point at different chapters on each side.
    const live = detectChapters(rawText);
    const rawIdx = chapterIndexAtCursor(rawText, cursorPos);
    const liveIdx = rawIdx < 0 ? 0 : rawIdx;
    const refTitle = chapter.title?.trim() ?? '';
    epigraphEditTargetRef.current = {
      title: refTitle,
      liveOccurrence: live[liveIdx] ? titleOccurrence(live, liveIdx) : 0,
      stateOccurrence: sIdx >= 0 ? titleOccurrence([...state.chapters], sIdx) : 0,
      liveIndex: liveIdx,
      liveCount: live.length,
      liveTitleCount: live.filter((c) => (c.title?.trim() ?? '') === refTitle).length,
    };
    setEpigraphEditId(id);
    setEpigraphQuote(quote);
    setEpigraphAuthor(attribution);
    setEpigraphSaved(false);
  }

  function closeEpigraphEditor() {
    setEpigraphEditId(null);
    setEpigraphQuote('');
    setEpigraphAuthor('');
    epigraphEditTargetRef.current = null;
  }

  function handleEpigraphSave() {
    const id = epigraphEditId;
    if (id === null) return;
    const target = epigraphEditTargetRef.current;
    if (!target) {
      closeEpigraphEditor();
      return;
    }
    const liveText = liveRawTextRef.current;
    const liveChapters = detectChapters(liveText);
    // Resolve the target in the live list (tolerating a rename), then match
    // it on each side with the occurrence counted over THAT side's list: the
    // live list is in text order and the state list in user-reordered order,
    // so one shared occurrence can point at different chapters after a
    // reorder. A bare index would do the same.
    const resolved = resolveEditTarget(liveChapters);
    const liveChapter = resolved ? liveChapters[resolved.liveIndex] : undefined;
    const stateHit = resolved
      ? findByTitleOccurrence([...state.chapters], resolved.title, target.stateOccurrence)
      : null;
    // A same-title heading typed above the target shifts the occurrence on
    // one side only until the lists are re-parsed together: the two sides
    // must agree about how many chapters share the resolved title, or the
    // match could silently land on the wrong chapter. The same check against
    // the count recorded at open catches a retry after the lists sync, when
    // the counts agree with each other but the recorded occurrence has
    // shifted under a new same-title heading.
    const titleCount = (list: { title?: string }[], title: string) =>
      list.filter((c) => (c.title?.trim() ?? '') === title).length;
    const liveTitleCount = resolved ? titleCount(liveChapters, resolved.title) : 0;
    const stateTitleCount = resolved ? titleCount(state.chapters, resolved.title) : 0;
    if (
      !resolved ||
      !liveChapter ||
      !stateHit ||
      liveTitleCount !== stateTitleCount ||
      liveTitleCount !== target.liveTitleCount
    ) {
      // The chapter changed under the editor — abort without dispatching
      // anything, so no text is lost or misplaced. The editor stays open
      // with the typed quote intact: the user can fix the heading and retry
      // without retyping. Refresh the target from the current state chapter
      // (by id) so a retry resolves against the lists as they are now; when
      // the id no longer resolves (a re-parse regenerated it) the recorded
      // target is left alone and the auto-close effect handles a truly gone
      // chapter.
      const current = state.chapters.find((c) => c.id === id);
      if (current) {
        const sIdx = state.chapters.findIndex((c) => c.id === id);
        epigraphEditTargetRef.current = {
          ...target,
          title: current.title?.trim() ?? '',
          stateOccurrence: sIdx >= 0 ? titleOccurrence([...state.chapters], sIdx) : 0,
        };
      }
      showMarkerMsg("Couldn't save that quote — the chapter changed. Fix the heading and try again.");
      return;
    }
    const value = joinEpigraph(epigraphQuote, epigraphAuthor);
    const liveUpdated = liveChapters.map((c, i) =>
      i === resolved.liveIndex ? { ...c, epigraph: value } : c,
    );
    dispatch({ type: 'UPDATE_CHAPTER', payload: { id: stateHit.chapter.id, epigraph: value } });
    dispatch({ type: 'SET_RAW_TEXT', payload: serializeChaptersToMarkdown(liveUpdated) });
    closeEpigraphEditor();
    setEpigraphSaved(true);
    if (epigraphSavedTimer.current !== null) window.clearTimeout(epigraphSavedTimer.current);
    epigraphSavedTimer.current = window.setTimeout(() => setEpigraphSaved(false), 2000);
  }
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [encoding, setEncoding] = useState<string>('auto');
  const [autoCleanTypography, setAutoCleanTypography] = useState<boolean>(true);
  const [previousManuscriptState, setPreviousManuscriptState] = useState<
    { rawText: string; chapters: ChapterList } | null
  >(null);
  const [showFindReplace, setShowFindReplace] = useState(false);

  // Every import failure is normalised to a structured AppError (subsystem 'IMPORT').
  const setImportError = useCallback((err: unknown) => {
    setImportErrorState(err === null ? null : toAppError(err, 'IMPORT'));
  }, []);

  const rawText: string = state.rawText ?? '';

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const hasFocusedRef = useRef(false);
  const insertCursorRef = useRef(0);
  const insertChapterTitleRef = useRef('Manuscript');
  const pendingSelectionRef = useRef<{ start: number; end: number } | null>(null);
  const liveRawTextRef = useRef(rawText);
  // Written in a layout effect so the ref only ever holds committed text —
  // a render-time write could leave it holding a discarded render's value.
  React.useLayoutEffect(() => {
    liveRawTextRef.current = rawText;
  });

  // Close the epigraph editor when its chapter stops resolving in the live
  // text (heading deleted or renamed while the editor was open). Never
  // setState during render. The target is matched by title + occurrence,
  // because ids are regenerated on every parse. When there are no chapters
  // at all (manuscript cleared) there is nothing to resolve against, so the
  // editor stays open and the typed quote isn't lost.
  useEffect(() => {
    if (epigraphEditId === null) return;
    const target = epigraphEditTargetRef.current;
    if (!target) return;
    const live = detectChapters(rawText);
    if (live.length === 0) return;
    const resolved = resolveEditTarget(live);
    if (!resolved) {
      closeEpigraphEditor();
      return;
    }
    // The chapter moved or was renamed under the editor: refresh the
    // recorded target so the editor (and a later save) track it. The total
    // count is part of the change check: a chapter added or removed
    // elsewhere leaves the target unchanged but the recorded liveCount
    // stale, and a later rename would then fail resolveEditTarget's
    // count-unchanged check (false close) or let the rename branch fire
    // on the wrong chapter at the recorded index. liveTitleCount is
    // deliberately NOT refreshed here: it is the open-time baseline the
    // save guard compares against, and refreshing it would let a shifted
    // occurrence slip through (a same-title heading added above the target
    // must still abort on retry). A stale title count can only abort,
    // never misplace.
    if (
      resolved.title !== target.title ||
      resolved.occurrence !== target.liveOccurrence ||
      resolved.liveIndex !== target.liveIndex ||
      live.length !== target.liveCount
    ) {
      epigraphEditTargetRef.current = {
        ...target,
        title: resolved.title,
        liveOccurrence: resolved.occurrence,
        liveIndex: resolved.liveIndex,
        liveCount: live.length,
      };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [epigraphEditId, rawText]);
  const [showInsert, setShowInsert] = useState(false);
  const insertSnapshotRef = useRef<{ preText: string; postText: string; label: string } | null>(null);
  const [undoStripLabel, setUndoStripLabel] = useState<string | null>(null);
  // Declared up here: the insert/split handlers below close over it.
  const [cursorPos, setCursorPos] = useState(0);

  // Split mode (Step 8). The lock is derived only from splitMode != null.
  // Declared up here because the insert/split handlers below close over it.
  const [hasCaret, setHasCaret] = useState(false);
  const [showSplitTitle, setShowSplitTitle] = useState(false);
  const [shakeBanner, setShakeBanner] = useState(false);
  const [markerTop, setMarkerTop] = useState<number | null>(null);
  const markerBaseTopRef = useRef<number | null>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const shakeTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (shakeTimerRef.current !== null) window.clearTimeout(shakeTimerRef.current);
  }, []);

  useEffect(() => () => {
    if (epigraphSavedTimer.current !== null) window.clearTimeout(epigraphSavedTimer.current);
  }, []);

  // Apply the caret/selection after React has committed the new textarea value.
  useEffect(() => {
    const sel = pendingSelectionRef.current;
    if (sel === null) return;
    pendingSelectionRef.current = null;
    const ta = textareaRef.current;
    if (!ta) return;
    // If the caret cannot be set, the text stays inserted as-is; we just don't move the caret.
    try {
      ta.focus({ preventScroll: true });
      const start = Math.min(sel.start, ta.value.length);
      const end = Math.min(sel.end, ta.value.length);
      ta.setSelectionRange(start, end);
    } catch {
      /* caret not settable: text remains inserted */
    }
  }, [rawText]);

  const inSplitMode = splitMode !== null;
  // Resolve the split target by id, falling back to title + occurrence:
  // ids regenerate on every re-parse, so a re-parse (undo, backstop) must
  // not orphan split mode. findByTitleOccurrence is the same stable-key
  // rule the epigraph editor uses.
  const resolveSplitTarget = useCallback(
    (mode: SplitMode) => {
      const byId = state.chapters.find((c) => c.id === mode.chapterId);
      if (byId) return byId;
      const match = findByTitleOccurrence(state.chapters, mode.title, mode.occurrence);
      return match?.chapter;
    },
    [state.chapters],
  );
  const splitTargetChapter = inSplitMode && splitMode ? resolveSplitTarget(splitMode) : undefined;
  const splitPreviewLines =
    inSplitMode &&
    splitMode.point &&
    splitMode.point.blocked !== 'outside' &&
    splitTargetChapter
      ? splitPreview(splitTargetChapter.content, splitMode.point.offset)
      : null;

  // Clear split mode when its chapter leaves the store (deleted elsewhere).
  useEffect(() => {
    if (splitMode && !resolveSplitTarget(splitMode)) {
      onSplitModeChange(null);
    }
  }, [splitMode, resolveSplitTarget, onSplitModeChange]);

  // Entering split mode drops the Step 7 insert strip: its Undo would
  // rewrite text the split snapshot no longer matches.
  useEffect(() => {
    if (splitMode) {
      insertSnapshotRef.current = null;
      setUndoStripLabel(null);
    }
  }, [splitMode]);

  const handleOpenInsert = useCallback(() => {
    const text = liveRawTextRef.current;
    const ta = textareaRef.current;
    let cursor = text.length;
    if (ta && hasFocusedRef.current) {
      cursor = Math.max(0, Math.min(ta.selectionStart ?? text.length, text.length));
    }
    // The Insert modal blocks the textarea while open, so this open-time capture is the live caret.
    insertCursorRef.current = cursor;
    insertChapterTitleRef.current = chapterTitleAtCursor(text, cursor);
    setShowInsert(true);
  }, []);

  const handleInsertSnippet = useCallback(
    (snippet: string, selectText: string | null) => {
      const live = liveRawTextRef.current;
      const cursor = Math.max(0, Math.min(insertCursorRef.current, live.length));
      const result = insertAtCursor(live, cursor, snippet);
      setShowInsert(false);
      if (result.text !== live) {
        if (selectText !== null) {
          const idx = snippet.indexOf(selectText);
          if (idx >= 0) {
            pendingSelectionRef.current = { start: cursor + idx, end: cursor + idx + selectText.length };
          } else {
            pendingSelectionRef.current = { start: result.cursorAfter, end: result.cursorAfter };
          }
        } else {
          pendingSelectionRef.current = { start: result.cursorAfter, end: result.cursorAfter };
        }
        const label = snippetKind(snippet);
        insertSnapshotRef.current = { preText: live, postText: result.text, label };
        setUndoStripLabel(label);
        dispatch({ type: 'SET_RAW_TEXT', payload: result.text });
        dispatch({
          type: 'SET_CHAPTERS',
          payload: mergeDerivedChapterMetadata(detectChapters(result.text), chaptersRef.current),
        });
      }
    },
    [dispatch]
  );

  const handleUndoInsert = useCallback(() => {
    const snap = insertSnapshotRef.current;
    if (!snap) return;
    setUndoStripLabel(null);
    if (liveRawTextRef.current !== snap.postText) {
      insertSnapshotRef.current = null;
      return;
    }
    dispatch({ type: 'SET_RAW_TEXT', payload: snap.preText });
    dispatch({
      type: 'SET_CHAPTERS',
      payload: mergeDerivedChapterMetadata(detectChapters(snap.preText), chaptersRef.current),
    });
    insertSnapshotRef.current = null;
  }, [dispatch]);

  // --- Split mode (Step 8) ---

  const handleBeforeInput = useCallback(
    (e: React.FormEvent<HTMLTextAreaElement>) => {
      if (splitMode) e.preventDefault();
    },
    [splitMode],
  );

  const handleSplitPasteCutDrop = useCallback(
    (e: React.ClipboardEvent<HTMLTextAreaElement> | React.DragEvent<HTMLTextAreaElement>) => {
      if (splitMode) e.preventDefault();
    },
    [splitMode],
  );

  // Toolbar entry: the caret's chapter, point preset from the caret.
  // One text drives detection, the caret mapping, the map, and the stored
  // snapshot. Value and caret are both read live from the textarea:
  // cursorPos state lags when the caret moved without a select/keyup event,
  // and the map built here is the one every later tap and marker
  // measurement rebuilds from splitMode.snapshot.
  const handleEnterSplitFromEditor = useCallback(() => {
    if (splitMode || !hasCaret) return;
    const ta = textareaRef.current;
    const snapshot = ta?.value ?? liveRawTextRef.current;
    const caret = ta ? ta.selectionStart : cursorPos;
    const live = detectChapters(snapshot);
    const idx = chapterIndexAtCursor(snapshot, caret);
    const liveChapter = live[idx];
    if (!liveChapter) return;
    const match = findByTitleOccurrence(
      state.chapters,
      liveChapter.title.trim(),
      titleOccurrence(live, idx),
    );
    if (!match) return;
    const chapter = match.chapter;
    const map = getChapterRawMap(snapshot, state.chapters, chapter.id);
    const title = chapter.title.trim();
    let occurrence = 0;
    for (let i = 0; i < match.index; i++) {
      if ((state.chapters[i]?.title.trim() ?? '') === title) occurrence++;
    }
    onSplitModeChange({
      chapterId: chapter.id,
      title,
      occurrence,
      origin: 'editor',
      snapshot,
      // No map: no point. Taps then report through the existing path
      // instead of silently splitting at offset 0.
      point: map ? computeSplitPoint(chapter.content, rawToContentOffset(map, caret)) : null,
    });
  }, [splitMode, hasCaret, cursorPos, state.chapters, onSplitModeChange]);

  const triggerBannerShake = useCallback(() => {
    setShakeBanner(true);
    if (shakeTimerRef.current !== null) window.clearTimeout(shakeTimerRef.current);
    shakeTimerRef.current = window.setTimeout(() => {
      setShakeBanner(false);
      shakeTimerRef.current = null;
    }, 450);
  }, []);

  const handleSplitHereClick = useCallback(() => {
    if (!splitMode) return;
    if (!splitMode.point) {
      triggerBannerShake();
      return;
    }
    if (splitMode.point.blocked) return;
    setShowSplitTitle(true);
  }, [splitMode, triggerBannerShake]);

  const handleConfirmSplit = useCallback(
    (title: string) => {
      if (!splitMode || !splitMode.point || splitMode.point.blocked) return;
      const chapter = resolveSplitTarget(splitMode);
      if (!chapter) return;
      const point = splitMode.point;
      const mode = splitMode;
      setShowSplitTitle(false);
      // Clear FIRST so the lock and the composition backstop cannot fight
      // the legitimate rawText change the split dispatches.
      onSplitModeChange(null);
      const result = splitChapter(state, chapter.id, point.offset, title);
      if (!result) return;
      dispatch(result.action);
      // Caret to the new chapter's heading.
      const headingAt = result.rawText.indexOf(`# ${title}`);
      if (headingAt >= 0) {
        pendingSelectionRef.current = { start: headingAt, end: headingAt };
      }
      if (mode.origin === 'sheet') {
        dispatch({ type: 'SET_ACTIVE_PANEL', payload: { panel: 'chapters' } });
      }
    },
    [splitMode, state, dispatch, onSplitModeChange, resolveSplitTarget],
  );

  // Marker position: a hidden mirror div copies the textarea's text up to
  // the snapped raw offset; a zero-width span at the end gives the line
  // top. Recomputed on point change, scroll, and resize.
  const measureMarker = useCallback(() => {
    const ta = textareaRef.current;
    const mirror = mirrorRef.current;
    const chapter = splitMode ? resolveSplitTarget(splitMode) : undefined;
    const map =
      splitMode && chapter
        ? getChapterRawMap(splitMode.snapshot, state.chapters, chapter.id)
        : null;
    // null for no point, no map, or an 'outside' tap: hide the marker
    // instead of drawing it at the chapter start.
    const rawOffset = splitMode ? pointRawOffset(map, splitMode.point) : null;
    if (!ta || !mirror || !splitMode || rawOffset === null) {
      markerBaseTopRef.current = null;
      setMarkerTop(null);
      return;
    }
    const cs = getComputedStyle(ta);
    const px = (v: string) => parseFloat(v) || 0;
    mirror.style.whiteSpace = 'pre-wrap';
    mirror.style.wordBreak = cs.wordBreak;
    mirror.style.overflowWrap = cs.overflowWrap;
    mirror.style.fontSize = cs.fontSize;
    mirror.style.lineHeight = cs.lineHeight;
    mirror.style.fontFamily = cs.fontFamily;
    mirror.style.letterSpacing = cs.letterSpacing;
    mirror.style.paddingTop = cs.paddingTop;
    mirror.style.paddingRight = cs.paddingRight;
    mirror.style.paddingBottom = cs.paddingBottom;
    mirror.style.paddingLeft = cs.paddingLeft;
    // clientWidth includes padding and excludes the scrollbar and borders.
    // Adding the borders back gives a border-box width whose content box
    // matches the textarea's wrapping width.
    mirror.style.width = `${ta.clientWidth + px(cs.borderLeftWidth) + px(cs.borderRightWidth)}px`;
    mirror.textContent = '';
    mirror.append(document.createTextNode(splitMode.snapshot.slice(0, rawOffset)));
    const marker = document.createElement('span');
    marker.textContent = '\u200b';
    mirror.append(marker);
    // offsetTop is measured from the mirror's padding-box top (inside its
    // border), so add the border back to land in overlay coordinates.
    const border = parseInt(cs.borderTopWidth || '0', 10) || 0;
    const baseTop = marker.offsetTop + border;
    markerBaseTopRef.current = baseTop;
    setMarkerTop(baseTop - ta.scrollTop);
  }, [splitMode, state.chapters, resolveSplitTarget]);

  useEffect(() => {
    measureMarker();
  }, [measureMarker, rawText]);

  useEffect(() => {
    if (!splitMode) return;
    const onResize = () => measureMarker();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [splitMode, measureMarker]);

  const handleTextareaScroll = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta || markerBaseTopRef.current === null) return;
    setMarkerTop(markerBaseTopRef.current - ta.scrollTop);
  }, []);

  const resetInput = useCallback(() => {
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }, []);

  const [markerMsg, setMarkerMsg] = useState('');
  const markerTimerRef = useRef<number | null>(null);
  const showMarkerMsg = useCallback((message: string) => {
    setMarkerMsg(message);
    if (markerTimerRef.current !== null) window.clearTimeout(markerTimerRef.current);
    markerTimerRef.current = window.setTimeout(() => setMarkerMsg(''), 4000);
  }, []);

  const FENCE_LINES = ['```verse', '```letter', '```chat', '```'];
  const countFenceLines = (text: string): Record<string, number> => {
    const counts: Record<string, number> = {};
    for (const line of text.split('\n')) {
      const trimmed = line.trim();
      if (FENCE_LINES.indexOf(trimmed) !== -1) counts[trimmed] = (counts[trimmed] ?? 0) + 1;
    }
    return counts;
  };
  const losesFenceLine = (prev: string, next: string): boolean => {
    const before = countFenceLines(prev);
    const after = countFenceLines(next);
    return Object.keys(before).some((line) => (after[line] ?? 0) < (before[line] ?? 0));
  };

  // Recompute the split point from a rawText caret offset. Taps outside
  // the split chapter clamp to its start/end (computeSplitPoint then blocks
  // them as 'empty'). The map is built from the entry snapshot, the text
  // state.chapters was derived from. With no map the point is left
  // unchanged; it is never guessed.
  const updateSplitPoint = useCallback(
    (rawOffset: number) => {
      if (!splitMode) return;
      const chapter = resolveSplitTarget(splitMode);
      if (!chapter) return;
      const map = getChapterRawMap(splitMode.snapshot, state.chapters, chapter.id);
      if (!map) return;
      // Fix 2: a tap outside this chapter's body used to clamp to offset 0
      // and read as "Word 0 · One chapter would be empty" — indistinguishable
      // from a broken feature. Name it instead. Bounds are the target
      // chapter's own pieces (first body start .. last body end); the map
      // is built for this chapter, so no cross-chapter piece can appear.
      const firstPiece = map.pieces[0];
      const lastPiece = map.pieces[map.pieces.length - 1];
      if (!firstPiece || !lastPiece) return;
      const span = { rawStart: firstPiece.rawStart, rawEnd: lastPiece.rawEnd };
      const point = isOutsideChapterSpan(rawOffset, span)
        ? OUTSIDE_SPLIT_POINT
        : computeSplitPoint(chapter.content, rawToContentOffset(map, rawOffset));
      const prev = splitMode.point;
      if (
        !prev ||
        prev.offset !== point.offset ||
        prev.wordIndex !== point.wordIndex ||
        prev.blocked !== point.blocked
      ) {
        onSplitModeChange({ ...splitMode, point });
      }
    },
    [splitMode, state.chapters, resolveSplitTarget, onSplitModeChange],
  );

  // One caret note for click/select/keyup: records the caret, marks it
  // placed (enables the toolbar Split button), and moves the split point.
  const noteCaret = useCallback(
    (pos: number) => {
      setCursorPos(pos);
      setHasCaret(true);
      if (splitMode) updateSplitPoint(pos);
    },
    [splitMode, updateSplitPoint],
  );

  const handleTextChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      const text = e.target.value;
      // Split-mode backstop: iOS composition events cannot be cancelled,
      // so a change that slipped past beforeinput is undone here by
      // restoring the entry snapshot. The caret goes back to the split point
      // (so it stays on the dashed line), or, with no point, to where this
      // event left it, clamped to the snapshot. cursorPos is last-render
      // state and can be stale, so it is not used.
      // Only the text is restored: chapters are already derived from the
      // snapshot, and re-dispatching SET_CHAPTERS would regenerate chapter
      // ids and orphan split mode.
      if (splitMode) {
        if (text !== splitMode.snapshot) {
          const chapter = resolveSplitTarget(splitMode);
          const map = chapter
            ? getChapterRawMap(splitMode.snapshot, state.chapters, chapter.id)
            : null;
          const pointPos = pointRawOffset(map, splitMode.point);
          const pos =
            pointPos ?? Math.min(e.target.selectionStart ?? 0, splitMode.snapshot.length);
          dispatch({ type: 'SET_RAW_TEXT', payload: splitMode.snapshot });
          pendingSelectionRef.current = { start: pos, end: pos };
        }
        return;
      }
      // Read the caret from THIS event before touching the node: assigning
      // .value moves selection to the end, and cursorPos is last-render
      // state (stale) — restoring from it drops the caret at an unrelated
      // offset and typing looks frozen.
      const caret = e.target.selectionStart ?? 0;
      setCursorPos(caret);
      setUndoStripLabel(null);
      if (losesFenceLine(rawText, text)) {
        e.currentTarget.value = rawText;
        const p = Math.min(caret, rawText.length);
        e.currentTarget.setSelectionRange(p, p);
        setCursorPos(p);
        showMarkerMsg("Marker lines can't be deleted — edit the lines inside the block instead.");
        return;
      }
      // Unchanged text (an iOS composition or autocorrect event that
      // restores the same value) has nothing to record or re-derive.
      if (text === liveRawTextRef.current) return;
      dispatch({ type: 'SET_RAW_TEXT', payload: text });
      // detectChapters only knows what is encoded in the text, so partId, heading
      // image and includeInToc are carried over from the chapters already in state.
      const chapters = mergeDerivedChapterMetadata(detectChapters(text), chaptersRef.current);
      dispatch({ type: 'SET_CHAPTERS', payload: chapters });
    },
    [dispatch, rawText, showMarkerMsg, splitMode, resolveSplitTarget, state.chapters],
  );

  const handleEditorKeyDown = useCallback((e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (splitMode) {
      // Typing is off in split mode: block native undo/redo and the '/'
      // insert shortcut. Character input is blocked by beforeinput.
      if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y')) {
        e.preventDefault();
      }
      return;
    }
    if (e.key !== '/') return;
    const ta = e.currentTarget;
    const pos = ta.selectionStart ?? 0;
    const text = ta.value;
    const lineStart = text.lastIndexOf('\n', pos - 1) + 1;
    const lineEnd = text.indexOf('\n', pos);
    const line = text.slice(lineStart, lineEnd === -1 ? text.length : lineEnd);
    if (line.trim() === '') {
      e.preventDefault();
      handleOpenInsert();
    }
  }, [handleOpenInsert, splitMode]);

  // Companion to chapterTitleAtCursor: reuses detectChapters, returns the cursor chapter's body.
  const chapterContentAtCursor = (text: string, at: number): string => {
    const span = chapterSpanAtCursor(text, at);
    return text.slice(span.start, span.end);
  };

  const BLOCK_LABELS: Record<string, string> = {
    verse: 'POEM',
    letter: 'LETTER',
    chat: 'TEXT MESSAGES',
    blockquote: 'QUOTATION',
    code: 'CODE',
    'scene-break': 'SCENE BREAK',
  };
  const listedBlocks = parseContentBlocks(chapterContentAtCursor(rawText, cursorPos))
    .filter((block) => BLOCK_LABELS[block.kind] !== undefined)
    .map((block, index) => {
      // First content line per kind: verse lines, chat first message, the rest text.
      const body =
        block.kind === 'verse'
          ? (block.lines[0] ?? '')
          : block.kind === 'chat'
            ? (block.messages[0]?.text ?? '')
            : block.kind === 'image'
              ? ''
              : block.text;
      const firstLine = body.split('\n').map((line) => line.trim()).filter((line) => line !== '')[0] ?? '';
      return {
        key: `${block.kind}-${index}`,
        label: BLOCK_LABELS[block.kind],
        preview: firstLine.length > 80 ? `${firstLine.slice(0, 80)}…` : firstLine,
      };
    });
  const unclosedFences = findUnclosedFences(rawText);

  // One details popover per committed replace-import. Set only in applyImport.
  const [detailsPrompt, setDetailsPrompt] = useState<ImportDetailsSummary | null>(null);

  // Deletes images stored for an import that will not be applied, except any
  // id the app still references: current text, every book, the undo snapshot,
  // and every history entry (a re-imported .md can carry tokens for live images).
  const discardImportImages = useCallback((markdown: string) => {
    const candidates = new Set<string>();
    for (const m of markdown.matchAll(/\(image:([A-Za-z0-9_-]+)/g)) if (m[1]) candidates.add(m[1]);
    if (candidates.size === 0) return;

    const { state: latest, history: hist } = latestRef.current;
    const protectedIds = new Set<string>();
    addImageIds(liveRawTextRef.current, protectedIds);
    addStateImageIds(latest, protectedIds);
    addStateImageIds(snapshotRef.current, protectedIds);
    for (const entry of [...hist.past, ...hist.future]) {
      addStateImageIds(entry.state, protectedIds);
    }
    for (const id of candidates) {
      if (!protectedIds.has(id)) void deleteImageRecord(id).catch(() => undefined);
    }
  }, []);

  const applyImport = useCallback(
    (next: PendingImport) => {
      // Read the live text, not the render-time closure: a Scrivener commit
      // awaits image uploads, and the user can type during that await.
      const latest = latestRef.current.state;
      const previous = {
        rawText: liveRawTextRef.current,
        chapters: latest.chapters,
        parts: latest.parts ?? [],
        frontMatter: latest.frontMatter,
        bookTitle: latest.books.find((b) => b.id === latest.activeBookId)?.title,
      };
      const replacedExisting = previous.rawText.trim().length > 0;
      // A re-decode must not overwrite the snapshot of the pre-import book.
      if (!next.isRerun) {
        snapshotRef.current = previous;
        setCanUndo(replacedExisting);
      }

      const label =
        next.format === 'Scrivener'
          ? 'Imported Scrivener project'
          : next.format === 'Kindle Create'
            ? 'Imported Kindle Create file'
            : `Imported ${next.format} file`;

      // One action, so the whole import is a single history entry.
      dispatch({
        type: 'IMPORT_MANUSCRIPT',
        payload: { rawText: next.markdown, chapters: next.chapters, parts: next.parts, label },
      });

      setImportFormat(next.format);
      setSummary({
        format: next.format,
        chapterCount: next.chapters.length,
        words: countBookWords(next.chapters),
        warnings: next.warnings,
      });
      setPending(null);
      setImportError(null);
      if (replacedExisting && !next.isRerun) {
        setDetailsPrompt({
          fileName: next.fileName || 'unnamed file',
          ...countImportDetails(next.chapters, next.parts, next.warnings),
        });
      }
    },
    [dispatch, state.chapters, state.parts]
  );

  const handleSaveImportDetails = useCallback(
    (values: ImportDetailsValues) => {
      const trimmed = {} as ImportDetailsValues;
      for (const key of DETAIL_KEYS) trimmed[key] = values[key].trim();
      if (trimmed.title === '') return;
      const current = state.frontMatter;
      const changed: Partial<ImportDetailsValues> = {};
      // Compare against the trimmed old value so untouched fields that
      // happen to carry stray whitespace are not rewritten.
      for (const key of DETAIL_KEYS) {
        if (trimmed[key] !== (current[key] ?? '').trim()) changed[key] = trimmed[key];
      }
      // Nothing edited: close without touching state.
      if (Object.keys(changed).length > 0) {
        dispatch({ type: 'SET_FRONT_MATTER', payload: changed });
        const book = state.books.find((b) => b.id === state.activeBookId);
        if (changed.title !== undefined && book) {
          dispatch({ type: 'UPDATE_BOOK', payload: { id: book.id, title: changed.title } });
        }
      }
      setDetailsPrompt(null);
    },
    [dispatch, state.frontMatter, state.books, state.activeBookId]
  );

  const closeImportDetails = useCallback(() => setDetailsPrompt(null), []);

  const finishImport = useCallback(
    (incoming: PendingImport) => {
      // Filter before anything is dispatched, stored or shown on the takeover.
      // Scrivener chapters arrive already filtered, so for them this finds nothing to skip.
      const { chapters, parts, skipped } = dropEmptyChapters(incoming.chapters, incoming.parts);
      if (chapters.length === 0) {
        discardImportImages(incoming.markdown);
        setImportError(ERR_IMPORT_NO_CONTENT());
        return;
      }
      let next = incoming;
      if (skipped > 0) {
        // Re-serialize so the skipped headings cannot come back on re-derivation.
        // One combined skip warning: the Scrivener projection may already have
        // skipped some (and warned); commit-time image stripping can empty more.
        let priorSkipped = 0;
        const warnings = incoming.warnings.filter((w) => {
          const m = /^(\d+) empty chapters? (?:was|were) skipped\.$/.exec(w);
          if (m) priorSkipped += Number(m[1]);
          return !m;
        });
        next = {
          ...incoming,
          markdown: serializeChaptersToMarkdown(chapters),
          chapters,
          parts,
          warnings: [...warnings, emptyChaptersWarning(priorSkipped + skipped)],
        };
      }
      if (liveRawTextRef.current.trim()) {
        setPending(next);
      } else {
        applyImport(next);
      }
    },
    [applyImport, discardImportImages]
  );

  const handleScrivenerImport = useCallback(
    async (projection: ScrivenerProjection) => {
      const project = scrivenerProject;
      setScrivenerProject(null);
      if (!project) return;
      try {
        setLoading('Importing Scrivener project...');
        await tick();
        const committed = await commitScrivenerProjection(projection);
        finishImport({
          markdown: committed.markdown,
          format: 'Scrivener',
          fileName: project.fileName,
          warnings: [...project.warnings, ...committed.warnings],
          chapters: committed.chapters,
          parts: committed.parts,
        });
      } catch (err) {
        setImportError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(null);
      }
    },
    [scrivenerProject, finishImport]
  );

  const handleScrivenerCancel = useCallback(() => {
    setScrivenerProject(null);
  }, []);

  const handleFileUpload = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;

      setImportError(null);
      setPending(null);
      setScrivenerProject(null);

      try {
        setLoading('Reading file data...');
        await tick();
        lastBufferRef.current = await file.arrayBuffer();
        lastFileNameRef.current = file.name;

        const parsed = await parseManuscriptFile(file, { autoCleanTypography });
        lastFormatRef.current = parsed.format;
        lastWarningsRef.current = parsed.warnings;

        if (parsed.scrivener) {
          if (parsed.scrivener.needsModal) {
            setScrivenerProject(parsed.scrivener);
            return;
          }
          setLoading('Building chapters from the Scrivener binder...');
          await tick();
          const projection = buildScrivenerProjection(parsed.scrivener, 'B', {
            includeExcluded: false,
            includeMatter: true,
          });
          const committed = await commitScrivenerProjection(projection);
          finishImport({
            markdown: committed.markdown,
            format: 'Scrivener',
            fileName: parsed.scrivener.fileName,
            warnings: [...parsed.warnings, ...committed.warnings],
            chapters: committed.chapters,
            parts: committed.parts,
          });
          return;
        }

        if (parsed.chapters) {
          finishImport({
            markdown: parsed.markdown,
            format: parsed.format === 'KindleCreate' ? 'Kindle Create' : parsed.format,
            fileName: file.name,
            warnings: parsed.warnings,
            chapters: parsed.chapters,
            parts: parsed.parts ?? [],
          });
          return;
        }

        setLoading('Decoding styles and structure...');
        await tick();

        setLoading('Preserving formatting and detecting chapters...');
        await tick();
        const { chapters, usedFallback } = detectChaptersWithFallback(parsed.markdown);
        let warnings = parsed.warnings;
        if (usedFallback && wordCount(parsed.markdown) > 0) {
          const zero = ERR_IMPORT_ZERO_CHAPTERS(wordCount(parsed.markdown));
          warnings = [...parsed.warnings, zero.message + ' ' + zero.remediation];
        }

        setLoading('Finalizing manuscript...');
        await tick();

        finishImport({
          markdown: parsed.markdown,
          format: parsed.format,
          fileName: file.name,
          warnings,
          chapters,
          parts: [],
        });
      } catch (err) {
        setImportError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(null);
        resetInput();
      }
    },
    [autoCleanTypography, finishImport, resetInput]
  );

  const handleReplace = useCallback(() => {
    if (pending) {
      try {
        applyImport(pending);
      } catch (err) {
        // Never leave the takeover armed after a failed commit.
        setPending(null);
        setImportError(err);
      }
    }
    resetInput();
  }, [pending, applyImport, resetInput]);

  const handleKeepCurrent = useCallback(() => {
    // Cancel purity: delete images stored for this import, but never ones the
    // app still references (see discardImportImages).
    if (pending) discardImportImages(pending.markdown);
    setPending(null);
    resetInput();
  }, [pending, resetInput, discardImportImages]);

  const handleUndo = useCallback(() => {
    const snapshot = snapshotRef.current;
    if (!snapshot) return;
    const current = latestRef.current.state;

    dispatch({
      type: 'IMPORT_MANUSCRIPT',
      payload: {
        rawText: snapshot.rawText,
        chapters: snapshot.chapters,
        parts: snapshot.parts,
        label: 'Undid import',
      },
    });

    // "Save details" after the import edited the book details; restore the old book's.
    const before = snapshot.frontMatter as unknown as Record<string, unknown>;
    const now = current.frontMatter as unknown as Record<string, unknown>;
    if (Object.keys({ ...before, ...now }).some((k) => before[k] !== now[k])) {
      const payload: Record<string, unknown> = { ...before };
      // Keys the old book never had must be cleared, since the reducer merges.
      for (const k of DETAIL_KEYS) if (before[k] === undefined && now[k] !== undefined) payload[k] = '';
      dispatch({ type: 'SET_FRONT_MATTER', payload: payload as unknown as typeof snapshot.frontMatter });
    }
    const book = current.books.find((b) => b.id === current.activeBookId);
    if (book && snapshot.bookTitle !== undefined && book.title !== snapshot.bookTitle) {
      dispatch({ type: 'UPDATE_BOOK', payload: { id: book.id, title: snapshot.bookTitle } });
    }

    snapshotRef.current = null;
    setCanUndo(false);
    setSummary(null);
    setImportFormat(null);
    setPending(null);
    setImportError(null);
    resetInput();
  }, [dispatch, resetInput]);

  const handleRedecode = useCallback(async () => {
    if (isBinaryImportFormat(lastFormatRef.current)) {
      setImportError(
        'Encoding re-decode is not available for this file format. Upload the file again if you need to re-import.'
      );
      return;
    }
    const buffer = lastBufferRef.current;
    if (!buffer) {
      setImportError('No file data kept for re-decoding. Please upload the file again.');
      return;
    }

    setImportError(null);
    setPending(null);

    try {
      setLoading('Reading file data...');
      await tick();
      const decoded = decodeBuffer(buffer, encoding);
      const markdown = autoCleanTypography
        ? cleanTypographicText(decoded).text
        : decoded;

      setLoading('Decoding styles and structure...');
      await tick();

      setLoading('Preserving formatting and detecting chapters...');
      await tick();
      const { chapters, usedFallback } = detectChaptersWithFallback(markdown);
      let warnings = lastWarningsRef.current;
      if (usedFallback && wordCount(markdown) > 0) {
        const zero = ERR_IMPORT_ZERO_CHAPTERS(wordCount(markdown));
        warnings = [...lastWarningsRef.current, zero.message + ' ' + zero.remediation];
      }

      setLoading('Finalizing manuscript...');
      await tick();

      finishImport({
        markdown,
        format: lastFormatRef.current,
        fileName: lastFileNameRef.current,
        warnings,
        chapters,
        parts: [],
        isRerun: true,
      });
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(null);
      resetInput();
    }
  }, [autoCleanTypography, encoding, finishImport, resetInput]);

  const handleLoadSample = useCallback(() => {
    const chapters = detectChapters(SAMPLE_MANUSCRIPT);
    dispatch({
      type: 'LOAD_SAMPLE',
      payload: {
        rawText: SAMPLE_MANUSCRIPT,
        chapters,
        frontMatter: SAMPLE_FRONT_MATTER,
      },
    });
  }, [dispatch]);

  const restoreTypography = useCallback(() => {
    if (!previousManuscriptState) return;
    dispatch({ type: 'SET_RAW_TEXT', payload: previousManuscriptState.rawText });
    dispatch({ type: 'SET_CHAPTERS', payload: previousManuscriptState.chapters });
    setPreviousManuscriptState(null);
  }, [dispatch, previousManuscriptState]);

  const handleSmartTypography = useCallback(() => {
    if (!rawText.trim()) return;

    const previous = { rawText, chapters: state.chapters };
    setPreviousManuscriptState(previous);

    const cleanedRaw = cleanTypographicText(rawText);
    let changes = cleanedRaw.changes;
    const cleanedChapters = state.chapters.map((chapter) => {
      const cleaned = cleanTypographicText(chapter.content);
      changes += cleaned.changes;
      return { ...chapter, content: cleaned.text };
    });

    dispatch({ type: 'SET_RAW_TEXT', payload: cleanedRaw.text });
    dispatch({ type: 'SET_CHAPTERS', payload: cleanedChapters });

    toast.success(
      `Smart typography applied: ${changes} substitutions made across the manuscript.`,
      {
        action: {
          label: 'Undo',
          onClick: () => {
            dispatch({ type: 'SET_RAW_TEXT', payload: previous.rawText });
            dispatch({ type: 'SET_CHAPTERS', payload: previous.chapters });
            setPreviousManuscriptState(null);
          },
        },
      }
    );
  }, [dispatch, rawText, state.chapters]);

  const count = countBookWords(state.chapters);

  return (
    <div className="relative flex flex-col min-h-full w-full max-w-[480px] mx-auto p-4 pb-24 gap-4 bg-white dark:bg-black text-black dark:text-white">
      {loading && (
        <div className="absolute inset-0 z-10 flex items-center justify-center border border-black dark:border-white bg-white dark:bg-black p-4">
          <p
            className="text-[15px] font-bold text-black dark:text-white text-center"
            role="status"
            aria-live="polite"
          >
            {loading}
          </p>
        </div>
      )}
      <div className="flex flex-col gap-2">
        <h2 className="text-[22px] font-black tracking-tight leading-none uppercase text-black dark:text-white">Manuscript</h2>
        <p className="text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">Length: {formatWordCount(count)}</p>
      </div>

      <div className="flex flex-col gap-3 border border-black dark:border-white bg-white dark:bg-black p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-[16px] font-bold text-black dark:text-white">Bring in your text</h3>
          {importFormat && (
            <span className="border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white text-[12px] font-bold px-2 py-1">
              {importFormat} (Formatting Preserved)
            </span>
          )}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".docx,.doc,.rtf,.md,.markdown,.html,.htm,.txt,.zip,.scriv.zip,.kpf,.kcb,.scrivx,text/plain,text/markdown,text/rtf,application/rtf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/zip"
          onChange={handleFileUpload}
          className="hidden"
          id="manuscript-file-upload"
          disabled={!!loading}
        />

        <label className="flex items-start gap-2 text-[15px] text-black dark:text-white">
          <input
            type="checkbox"
            checked={autoCleanTypography}
            onChange={(e) => setAutoCleanTypography(e.target.checked)}
            disabled={!!loading}
            className="mt-1 h-4 w-4 rounded-none border border-black dark:border-white accent-black dark:accent-white"
          />
          <span>Polish typography on import (curly quotes, em dashes, ellipses)</span>
        </label>

        <div className="grid grid-cols-3 gap-2">
          <label
            htmlFor={loading ? undefined : 'manuscript-file-upload'}
            aria-disabled={!!loading}
            className={
              'h-11 flex items-center justify-center text-center leading-tight px-1 text-[13px] font-bold border border-black dark:border-white bg-black dark:bg-white text-white dark:text-black focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white ' +
              (loading ? 'pointer-events-none opacity-50' : 'cursor-pointer hover:opacity-60')
            }
          >
            {loading ? 'Importing...' : 'Upload file'}
          </label>

          <button
            onClick={handleSmartTypography}
            className="h-11 flex items-center justify-center text-center leading-tight px-1 text-[13px] font-bold border border-black dark:border-white bg-black dark:bg-white text-white dark:text-black hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
          >
            Polish Typography
          </button>

          <button
            onClick={() => setShowFindReplace(true)}
            className="h-11 flex items-center justify-center text-center leading-tight px-1 text-[13px] font-bold border border-black dark:border-white bg-black dark:bg-white text-white dark:text-black hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
          >
            Find & Replace
          </button>
        </div>

        {importError && (
          <ErrorAlert error={importError} />
        )}

        {scrivenerProject && (
          <ScrivenerImportModal
            project={scrivenerProject}
            onImport={handleScrivenerImport}
            onCancel={handleScrivenerCancel}
          />
        )}
        {pending && (
          <ReplaceManuscriptModal
            fileName={pending.fileName}
            onReplace={handleReplace}
            onCancel={handleKeepCurrent}
          />
        )}
        {detailsPrompt && (
          <ImportDetailsModal
            summary={detailsPrompt}
            initial={{
              title: state.frontMatter.title ?? '',
              author: state.frontMatter.author ?? '',
              penName: state.frontMatter.penName ?? '',
              dedication: state.frontMatter.dedication ?? '',
              copyrightText: state.frontMatter.copyrightText ?? '',
              aboutAuthor: state.frontMatter.aboutAuthor ?? '',
            }}
            onSave={handleSaveImportDetails}
            onKeep={closeImportDetails}
          />
        )}

        {summary && (
          <div className="flex flex-col gap-2 border border-black dark:border-white bg-white dark:bg-black p-3">
            <p className="text-[15px] font-bold text-black dark:text-white">Import summary</p>
            <p className="text-[15px] text-black dark:text-white">Format: {summary.format}</p>
            <p className="text-[15px] text-black dark:text-white">Chapters preserved: {summary.chapterCount}</p>
            <p className="text-[15px] text-black dark:text-white">Length: {formatWordCount(summary.words)}</p>
            <p className="text-[15px] text-black dark:text-white">Italics, bold, and scene breaks preserved</p>

            {summary.warnings.map((warning, i) => (
              <p key={i} className="text-[13px] text-amber-600">
                Note: {warning}
              </p>
            ))}

            {!isBinaryImportFormat(summary.format) && (
              <>
                <label
                  htmlFor="manuscript-encoding"
                  className="text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]"
                >
                  Text looks wrong? Choose encoding
                </label>
                <div className="flex gap-2">
                  <select
                    id="manuscript-encoding"
                    value={encoding}
                    onChange={(e) => setEncoding(e.target.value)}
                    className="flex-1 border border-black dark:border-white rounded-none bg-white dark:bg-black text-black dark:text-white text-[16px] px-2 py-2 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
                  >
                    {ENCODINGS.map((enc) => (
                      <option key={enc} value={enc}>
                        {ENCODING_LABELS[enc] ?? enc}
                      </option>
                    ))}
                  </select>
                  <button
                    onClick={handleRedecode}
                    disabled={!!loading}
                    className="min-h-[44px] border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white text-[15px] font-bold px-4 py-2 text-center hover:opacity-60 disabled:opacity-50 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white active:opacity-60"
                  >
                    Re-decode
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {canUndo && (
          <button
            onClick={handleUndo}
            className="min-h-[44px] w-full border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white text-[15px] font-bold px-4 py-2 text-center hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white active:opacity-60"
          >
            Undo import
          </button>
        )}

        {previousManuscriptState && (
          <button
            onClick={restoreTypography}
            className="min-h-[44px] w-full border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white text-[15px] font-bold px-4 py-2 text-center hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white active:opacity-60"
          >
            Undo typography
          </button>
        )}

        <p className="text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
          Formats: .docx, .doc, .rtf, .md, .html, .txt, Scrivener (.scriv.zip), Kindle Create (.kpf)
        </p>

        <button
          onClick={handleLoadSample}
          className="w-full border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white text-[15px] font-bold px-4 py-3 text-center hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
        >
          Load sample book
        </button>
      </div>

      <div className="border-t-2 border-black dark:border-white pt-4 mt-4">
        <span className="block text-[11px] font-mono font-black tracking-widest text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)] mb-2">// MANUSCRIPT EDITOR · MARKDOWN</span>
      </div>

      <div className="flex flex-col gap-3 flex-1 border border-black dark:border-white bg-white dark:bg-black p-4">
        <div className="flex items-center justify-between gap-3 pb-2 border-b border-black dark:border-white">
          <h3 className="text-[16px] font-bold text-black dark:text-white">Manuscript text</h3>
          <button
            type="button"
            onClick={() => setShowFindReplace(true)}
            aria-label="Open Find and Replace"
            className="h-8 px-3 rounded-none border border-black bg-white text-black font-bold text-[13px] hover:opacity-60 active:bg-neutral-200 dark:border-white dark:bg-black dark:text-white dark:active:bg-neutral-800 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
          >
            Find & Replace
          </button>
        </div>
        {(() => {
          const chapter = epigraphChapterAtCursor();
          if (!chapter && epigraphEditId === null) return null;
          // The editor must have a resolvable owner: if its chapter stopped
          // resolving (row deleted, heading gone), hide it — the effect
          // above clears the id. Resolution is rename-tolerant, like the
          // save path, because ids are regenerated on every parse. With no
          // chapters at all (manuscript cleared) there is nothing to resolve
          // against, so the editor stays visible and the typed quote isn't lost.
          if (epigraphEditId !== null) {
            const target = epigraphEditTargetRef.current;
            const live = detectChapters(rawText);
            const resolves =
              live.length === 0 ||
              (target
                ? resolveEditTarget(live) !== null
                : state.chapters.some((c) => c.id === epigraphEditId));
            if (!resolves) return null;
          }
          const stored = chapter && typeof chapter.epigraph === 'string' ? chapter.epigraph : '';
          return (
            <div className="flex flex-col gap-2">
              {chapter && (
              <div className="flex flex-wrap items-baseline gap-2">
                <button
                  type="button"
                  onClick={() => openEpigraphEditor(chapter.id)}
                  className="text-left text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)] hover:underline"
                >
                  Opening quote: {stored.trim() === '' ? 'none set (tap to add)' : `${stored} (tap to edit)`}
                </button>
                {epigraphSaved && (
                  <span role="status" className="text-[13px] font-bold text-black dark:text-white">
                    Saved ✓
                  </span>
                )}
              </div>
              )}
              {epigraphEditId !== null && (
                <div className="flex flex-col gap-2 p-2 border border-black dark:border-white">
                  <label className="flex flex-col gap-1">
                    <span className="text-[12px] font-bold text-black dark:text-white">Quote</span>
                    <input
                      type="text"
                      value={epigraphQuote}
                      onChange={(e) => setEpigraphQuote(e.target.value)}
                      placeholder="Quote text"
                      className="w-full min-h-[44px] px-3 py-2 border border-black dark:border-white rounded-none bg-white dark:bg-black text-black dark:text-white text-[16px]"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[12px] font-bold text-black dark:text-white">Author / Source</span>
                    <input
                      type="text"
                      value={epigraphAuthor}
                      onChange={(e) => setEpigraphAuthor(e.target.value)}
                      placeholder="Optional"
                      className="w-full min-h-[44px] px-3 py-2 border border-black dark:border-white rounded-none bg-white dark:bg-black text-black dark:text-white text-[16px]"
                    />
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleEpigraphSave}
                      className="min-h-[44px] px-3 py-1 border border-black dark:border-white text-[13px] font-bold text-black dark:text-white bg-white dark:bg-black active:opacity-60"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={closeEpigraphEditor}
                      className="min-h-[44px] px-3 py-1 border border-black dark:border-white text-[13px] font-bold text-black dark:text-white bg-white dark:bg-black active:opacity-60"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })()}
        {inSplitMode && splitTargetChapter && (
          <div className="flex flex-col gap-2 border border-black dark:border-white bg-white dark:bg-black p-4">
            <style>{`@keyframes split-shake { 0%,100% { transform: translateX(0); } 25% { transform: translateX(-4px); } 75% { transform: translateX(4px); } }`}</style>
            <p
              className="text-[15px] font-bold text-black dark:text-white"
              style={shakeBanner ? { animation: 'split-shake 0.45s ease-in-out' } : undefined}
            >
              Tap where the new chapter should start.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => onSplitModeChange(null)}
                className="min-h-[44px] px-3 py-1 border border-black dark:border-white text-[13px] font-bold text-black dark:text-white bg-white dark:bg-black active:opacity-60"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSplitHereClick}
                aria-disabled={!splitMode.point || splitMode.point.blocked !== null}
                className={`px-3 py-1 border border-black dark:border-white text-[13px] font-bold ${
                  splitMode.point && splitMode.point.blocked === null
                    ? 'bg-black dark:bg-white text-white dark:text-black'
                    : 'bg-white dark:bg-black text-black dark:text-white opacity-60'
                }`}
              >
                Split here
              </button>
            </div>
            {splitMode.point ? (
              <>
                {splitMode.point.blocked !== null && (
                  <p className="text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
                    {splitBlockedMessage(splitMode.point.blocked, splitMode.title)}
                  </p>
                )}
                {splitPreviewLines && (
                  <>
                    <p className="text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
                      Ends with: &ldquo;{splitPreviewLines.beforeCut ? '…' : ''}
                      {splitPreviewLines.before}&rdquo;
                    </p>
                    <p className="text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
                      Starts with: &ldquo;{splitPreviewLines.after}
                      {splitPreviewLines.afterCut ? '…' : ''}&rdquo;
                    </p>
                  </>
                )}
                {splitMode.point.blocked !== 'outside' && (
                  <p className="text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
                    Word {splitMode.point.wordIndex} · Character {splitMode.point.offset}
                  </p>
                )}
              </>
            ) : (
              <p className="text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
                No spot picked yet.
              </p>
            )}
          </div>
        )}
        <div className="relative flex flex-col flex-1 min-h-0">
          <textarea
            className="flex-1 w-full min-h-[400px] p-4 border border-black dark:border-white rounded-none resize-y bg-white dark:bg-black text-black dark:text-white text-[16px] leading-relaxed font-mono focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white select-text"
            placeholder="Paste your manuscript here..."
            value={rawText}
            ref={textareaRef}
            onFocus={() => { hasFocusedRef.current = true; }}
            onChange={handleTextChange}
            onSelect={(e) => noteCaret(e.currentTarget.selectionStart ?? 0)}
            onClick={(e) => noteCaret(e.currentTarget.selectionStart ?? 0)}
            onKeyUp={(e) => noteCaret(e.currentTarget.selectionStart ?? 0)}
            onKeyDown={handleEditorKeyDown}
            onBeforeInput={handleBeforeInput}
            onPaste={handleSplitPasteCutDrop}
            onCut={handleSplitPasteCutDrop}
            onDrop={handleSplitPasteCutDrop}
            onScroll={handleTextareaScroll}
            spellCheck={false}
          />
          <div
            ref={mirrorRef}
            aria-hidden="true"
            className="invisible absolute inset-0 overflow-hidden flex-1 w-full min-h-[400px] p-4 border border-black dark:border-white rounded-none resize-y bg-white dark:bg-black text-black dark:text-white text-[16px] leading-relaxed font-mono"
            style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}
          />
          {inSplitMode && markerTop !== null && (
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
              <div
                className="absolute left-[17px] right-[17px] border-t-2 border-dashed border-black dark:border-white"
                style={{ top: markerTop }}
              >
                <span className="absolute -top-2 left-0 bg-white dark:bg-black px-1 text-[11px] font-bold text-black dark:text-white">
                  New chapter starts here.
                </span>
              </div>
            </div>
          )}
        </div>
        <div className="flex items-start gap-2">
          <button
            type="button"
            onClick={handleOpenInsert}
            disabled={inSplitMode}
            className="min-h-[44px] self-start px-3 py-1 border border-black dark:border-white text-[13px] font-bold text-black dark:text-white bg-white dark:bg-black active:opacity-60 disabled:opacity-60"
          >
            Insert…
          </button>
          <button
            type="button"
            onClick={handleEnterSplitFromEditor}
            disabled={inSplitMode || !hasCaret}
            className="min-h-[44px] self-start px-3 py-1 border border-black dark:border-white text-[13px] font-bold text-black dark:text-white bg-white dark:bg-black active:opacity-60 disabled:opacity-60"
          >
            Split chapter…
          </button>
        </div>
        {!inSplitMode && !hasCaret && (
          <p className="text-[12px] opacity-60">Put the cursor where you want the break</p>
        )}
        {undoStripLabel !== null && (
          <UndoStrip
            message={`${undoStripLabel} added — Undo`}
            onUndo={handleUndoInsert}
          />
        )}
      </div>

      {markerMsg !== '' && (
        <p role="status" className="text-[13px] font-bold text-black dark:text-white">{markerMsg}</p>
      )}

      {unclosedFences.length > 0 && (
        <div className="flex flex-col gap-1">
          {unclosedFences.map((fence) => (
            <p
              key={`${fence.kind}-${fence.line}`}
              className="text-[13px] text-black dark:text-white border-l-2 border-black dark:border-white pl-2"
            >
              Line {fence.line}: {unclosedFenceWarning(fence.kind)}
            </p>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-2">
        <h4 className="text-[14px] font-bold text-black dark:text-white">Blocks in this chapter</h4>
        {listedBlocks.length === 0 ? (
          <p className="text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
            No poems, letters, messages, quotes or scene breaks in this chapter yet.
          </p>
        ) : (
          <ul className="flex flex-col gap-1">
            {listedBlocks.map((block) => (
              <li
                key={block.key}
                className="flex items-baseline gap-2 px-2 py-1 bg-[rgba(0,0,0,0.05)] dark:bg-[rgba(255,255,255,0.1)]"
              >
                <span className="text-[11px] font-bold tracking-wide text-black dark:text-white">{block.label}</span>
                {block.preview !== '' && (
                  <span className="text-[13px] text-[rgba(0,0,0,0.7)] dark:text-[rgba(255,255,255,0.7)] truncate">
                    {block.preview}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <p className="text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
        Your manuscript is auto-saved in this browser. No account needed.
      </p>

      {showFindReplace && (
        <FindReplaceModal
          onClose={() => {
            // Fix C (Round 25): blur the manuscript textarea the instant
            // Find & Replace closes. "Go to match" focuses this textarea to
            // show/scroll to the selection, which opens the iOS keyboard. If
            // focus survives past modal-close and the user then switches
            // tabs, this panel unmounts a still-focused, keyboard-owning
            // textarea — iOS never fires a clean keyboard-dismiss event, so
            // the visual viewport offset sticks and the fixed safe-area
            // bleed strip / sticky header render at the wrong vertical
            // position. Blurring here, before any unmount can happen, lets
            // iOS dismiss the keyboard and recompute the viewport cleanly.
            textareaRef.current?.blur();
            // The Find input unmounts with the modal. If it holds the
            // keyboard, blur it first so it is never removed while focused.
            const active = document.activeElement;
            if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
              active.blur();
            }
            setShowFindReplace(false);
          }}
          onJumpToMatch={(chapterId, start, end) => {
            const map = getChapterRawMap(rawText, state.chapters, chapterId);
            if (!map) return;
            const rawStart = contentToRawOffset(map, start);
            const rawEnd = contentToRawOffset(map, end);
            const ta = textareaRef.current;
            if (!ta) return;
            try {
              ta.focus();
              ta.setSelectionRange(rawStart, rawEnd);
              // Scroll within the textarea to make the selection visible.
              // Count newlines before the match start to estimate vertical position,
              // then set scrollTop so the match sits roughly 1/3 from the top.
              const textBefore = ta.value.substring(0, rawStart);
              const lineCount = (textBefore.match(/\n/g) || []).length;
              const computed = window.getComputedStyle(ta);
              const lh =
                parseFloat(computed.lineHeight) ||
                parseFloat(computed.fontSize) * 1.2 ||
                24;
              ta.scrollTop = Math.max(0, lineCount * lh - ta.clientHeight / 3);
            } catch {
              /* selection not settable in this environment */
            }
            setCursorPos(rawStart);
          }}
        />
      )}

      {showInsert && (
        <InsertNarrativeModal
          chapterTitle={insertChapterTitleRef.current}
          onClose={() => setShowInsert(false)}
          onInsert={handleInsertSnippet}
        />
      )}
      {showSplitTitle && (
        <SplitTitleDialog
          initialTitle="New Chapter"
          onConfirm={handleConfirmSplit}
          onCancel={() => setShowSplitTitle(false)}
        />
      )}
    </div>
  );
};

export default ManuscriptPanel;