import React, { useRef, useCallback, useState, useEffect } from 'react';
import { insertAtCursor, chapterIndexAtCursor, chapterSpanAtCursor } from '../narrativeInsert';
import { InsertNarrativeModal } from '../components/InsertNarrativeModal';
import { useAppState, useAppDispatch } from '../store';
import { detectChapters, detectChaptersWithFallback, parseManuscriptFile, decodeBuffer } from '../chapterDetector';
import { serializeChaptersToMarkdown } from '../chapterFormat';
import { splitEpigraph, joinEpigraph } from '../narrativeInsert';
import { findUnclosedFences, unclosedFenceWarning } from '../narrativeInsert';
import { parseContentBlocks } from '../narrativeBlocks';
import { ERR_IMPORT_ZERO_CHAPTERS, toAppError, type AppError } from '../errors';
import { ErrorAlert } from '../components/ErrorDialog';
import { SAMPLE_MANUSCRIPT, SAMPLE_FRONT_MATTER } from '../sample';
import { toast } from 'sonner';
import { cleanTypographicText } from '../typographyCleaner';
import FindReplaceModal from '../components/FindReplaceModal';

type ChapterList = ReturnType<typeof detectChapters>;

interface PendingImport {
  markdown: string;
  format: string;
  warnings: string[];
  chapters: ChapterList;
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
  return text.trim().split(/\s+/).length;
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
  if (s.startsWith('```chat')) return 'Text Messages';
  if (/^>\s/m.test(s)) return 'Quotation';
  return 'Scene break';
}

const ManuscriptPanel: React.FC = () => {
  const state = useAppState();
  const dispatch = useAppDispatch();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastBufferRef = useRef<ArrayBuffer | null>(null);
  const lastFormatRef = useRef<string>('TXT');
  const lastWarningsRef = useRef<string[]>([]);
  const snapshotRef = useRef<{ rawText: string; chapters: ChapterList } | null>(null);

  const [loading, setLoading] = useState<string | null>(null);
  const [importError, setImportErrorState] = useState<AppError | null>(null);
  const [importFormat, setImportFormat] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingImport | null>(null);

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

  // Stable identity of the chapter whose epigraph editor is open: chapter ids
  // are regenerated on every parse, so the editor tracks title + occurrence
  // (in the state list at open time) instead of the id.
  const epigraphEditTargetRef = useRef<{ title: string; occurrence: number } | null>(null);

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
    if (idx < 0) return chapters[0] ?? null;
    const liveChapter = live[idx];
    if (!liveChapter) return chapters[0] ?? null;
    const hit = findByTitleOccurrence(
      [...state.chapters],
      liveChapter.title?.trim() ?? '',
      titleOccurrence(live, idx),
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
    epigraphEditTargetRef.current = {
      title: chapter.title?.trim() ?? '',
      occurrence: sIdx >= 0 ? titleOccurrence([...state.chapters], sIdx) : 0,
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
    // Match by heading title + occurrence on BOTH sides: a bare index would
    // write the epigraph into the wrong chapter when the live list and the
    // state list disagree about the chapter count (e.g. a heading typed
    // above the target that hasn't been re-parsed yet).
    const liveHit = findByTitleOccurrence(liveChapters, target.title, target.occurrence);
    const stateHit = findByTitleOccurrence([...state.chapters], target.title, target.occurrence);
    if (!liveHit || !stateHit) {
      // The chapter changed under the editor — abort without dispatching
      // anything, so no text is lost or misplaced.
      closeEpigraphEditor();
      showMarkerMsg("Couldn't save that quote — the chapter changed. Open it again to retry.");
      return;
    }
    const value = joinEpigraph(epigraphQuote, epigraphAuthor);
    const liveUpdated = liveChapters.map((c, i) => (i === liveHit.index ? { ...c, epigraph: value } : c));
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
  const pendingCaretRef = useRef<number | null>(null);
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
    if (live.length > 0 && !findByTitleOccurrence(live, target.title, target.occurrence)) {
      closeEpigraphEditor();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [epigraphEditId, rawText]);
  const msgTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [showInsert, setShowInsert] = useState(false);
  const [insertMsg, setInsertMsg] = useState('');

  useEffect(() => () => {
    if (msgTimerRef.current) clearTimeout(msgTimerRef.current);
    if (epigraphSavedTimer.current !== null) window.clearTimeout(epigraphSavedTimer.current);
  }, []);

  // Apply the caret after React has committed the new textarea value.
  useEffect(() => {
    const pos = pendingCaretRef.current;
    if (pos === null) return;
    pendingCaretRef.current = null;
    const ta = textareaRef.current;
    if (!ta) return;
    // If the caret cannot be set, the text stays inserted as-is; we just don't move the caret.
    try {
      ta.focus({ preventScroll: true });
      const p = Math.min(pos, ta.value.length);
      ta.setSelectionRange(p, p);
    } catch {
      /* caret not settable: text remains inserted */
    }
  }, [rawText]);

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
    (snippet: string) => {
      const live = liveRawTextRef.current;
      const cursor = Math.max(0, Math.min(insertCursorRef.current, live.length));
      const result = insertAtCursor(live, cursor, snippet);
      setShowInsert(false);
      if (result.text !== live) {
        pendingCaretRef.current = result.cursorAfter;
        dispatch({ type: 'SET_RAW_TEXT', payload: result.text });
        dispatch({ type: 'SET_CHAPTERS', payload: detectChapters(result.text) });
      }
      setInsertMsg(`${snippetKind(snippet)} added here`);
      if (msgTimerRef.current) clearTimeout(msgTimerRef.current);
      msgTimerRef.current = setTimeout(() => {
        setInsertMsg('');
        msgTimerRef.current = null;
      }, 4000);
    },
    [dispatch]
  );

  const resetInput = useCallback(() => {
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }, []);

  const [cursorPos, setCursorPos] = useState(0);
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

  const handleTextChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      const text = e.target.value;
      // Read the caret from THIS event before touching the node: assigning
      // .value moves selection to the end, and cursorPos is last-render
      // state (stale) — restoring from it drops the caret at an unrelated
      // offset and typing looks frozen.
      const caret = e.target.selectionStart ?? 0;
      setCursorPos(caret);
      if (losesFenceLine(rawText, text)) {
        e.currentTarget.value = rawText;
        const p = Math.min(caret, rawText.length);
        e.currentTarget.setSelectionRange(p, p);
        setCursorPos(p);
        showMarkerMsg("Marker lines can't be deleted — edit the lines inside the block instead.");
        return;
      }
      dispatch({ type: 'SET_RAW_TEXT', payload: text });
      const chapters = detectChapters(text);
      dispatch({ type: 'SET_CHAPTERS', payload: chapters });
    },
    [dispatch, rawText, showMarkerMsg]
  );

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

  const applyImport = useCallback(
    (next: PendingImport) => {
      const previous = { rawText, chapters: state.chapters };
      snapshotRef.current = previous;
      setCanUndo(previous.rawText.trim().length > 0);

      dispatch({ type: 'SET_RAW_TEXT', payload: next.markdown });
      dispatch({ type: 'SET_CHAPTERS', payload: next.chapters });

      setImportFormat(next.format);
      setSummary({
        format: next.format,
        chapterCount: next.chapters.length,
        words: wordCount(next.markdown),
        warnings: next.warnings,
      });
      setPending(null);
      setImportError(null);
    },
    [dispatch, rawText, state.chapters]
  );

  const finishImport = useCallback(
    (next: PendingImport) => {
      if (rawText.trim()) {
        setPending(next);
      } else {
        applyImport(next);
      }
    },
    [rawText, applyImport]
  );

  const handleFileUpload = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;

      setImportError(null);
      setPending(null);

      try {
        setLoading('Reading file data...');
        await tick();
        lastBufferRef.current = await file.arrayBuffer();

        const parsed = await parseManuscriptFile(file, { autoCleanTypography });
        lastFormatRef.current = parsed.format;
        lastWarningsRef.current = parsed.warnings;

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
          warnings,
          chapters,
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
    if (pending) applyImport(pending);
    resetInput();
  }, [pending, applyImport, resetInput]);

  const handleKeepCurrent = useCallback(() => {
    setPending(null);
    resetInput();
  }, [resetInput]);

  const handleUndo = useCallback(() => {
    const snapshot = snapshotRef.current;
    if (!snapshot) return;

    dispatch({ type: 'SET_RAW_TEXT', payload: snapshot.rawText });
    dispatch({ type: 'SET_CHAPTERS', payload: snapshot.chapters });

    snapshotRef.current = null;
    setCanUndo(false);
    setSummary(null);
    setImportFormat(null);
    setPending(null);
    setImportError(null);
    resetInput();
  }, [dispatch, resetInput]);

  const handleRedecode = useCallback(async () => {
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
        warnings,
        chapters,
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

  const count = wordCount(rawText);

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
          accept=".docx,.doc,.rtf,.md,.markdown,.html,.htm,.txt,text/plain,text/markdown,text/rtf,application/rtf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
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

        {pending && (
          <div className="flex flex-col gap-2 border border-black dark:border-white bg-white dark:bg-black p-3">
            <p className="text-[15px] font-bold text-black dark:text-white">Replace current manuscript?</p>
            <div className="flex gap-2">
              <button
                onClick={handleReplace}
                className="flex-1 border border-black dark:border-white bg-black dark:bg-white text-white dark:text-black text-[15px] font-bold px-4 py-2 text-center hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
              >
                Replace
              </button>
              <button
                onClick={handleKeepCurrent}
                className="flex-1 border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white text-[15px] font-bold px-4 py-2 text-center hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
              >
                Keep current
              </button>
            </div>
          </div>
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
                className="flex-1 border border-black dark:border-white rounded-none bg-white dark:bg-black text-black dark:text-white text-[15px] px-2 py-2 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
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
                className="border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white text-[15px] font-bold px-4 py-2 text-center hover:opacity-60 disabled:opacity-50 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
              >
                Re-decode
              </button>
            </div>
          </div>
        )}

        {canUndo && (
          <button
            onClick={handleUndo}
            className="w-full border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white text-[15px] font-bold px-4 py-2 text-center hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
          >
            Undo import
          </button>
        )}

        {previousManuscriptState && (
          <button
            onClick={restoreTypography}
            className="w-full border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white text-[15px] font-bold px-4 py-2 text-center hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
          >
            Undo typography
          </button>
        )}

        <p className="text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
          Formats: .docx, .doc, .rtf, .md, .html, .txt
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
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-[16px] font-bold text-black dark:text-white">Manuscript text</h3>
          <div className="flex flex-col items-end gap-1">
            <button
              type="button"
              onClick={handleOpenInsert}
              className="px-3 py-1 border border-black dark:border-white text-[13px] font-bold text-black dark:text-white bg-white dark:bg-black"
            >
              Insert
            </button>
            <span
              role="status"
              className="text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]"
            >
              {insertMsg}
            </span>
          </div>
        </div>
        {(() => {
          const chapter = epigraphChapterAtCursor();
          if (!chapter && epigraphEditId === null) return null;
          // The editor must have a resolvable owner: if its chapter stopped
          // resolving (row deleted, heading gone), hide it — the effect
          // above clears the id. Matched by title + occurrence, like the
          // save path, because ids are regenerated on every parse. With no
          // chapters at all (manuscript cleared) there is nothing to resolve
          // against, so the editor stays visible and the typed quote isn't lost.
          if (epigraphEditId !== null) {
            const target = epigraphEditTargetRef.current;
            const live = detectChapters(rawText);
            const resolves =
              live.length === 0 ||
              (target
                ? findByTitleOccurrence(live, target.title, target.occurrence) !== null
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
                      className="w-full px-2 py-1 border border-black dark:border-white rounded-none bg-white dark:bg-black text-black dark:text-white text-[14px]"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[12px] font-bold text-black dark:text-white">Author / Source</span>
                    <input
                      type="text"
                      value={epigraphAuthor}
                      onChange={(e) => setEpigraphAuthor(e.target.value)}
                      placeholder="Optional"
                      className="w-full px-2 py-1 border border-black dark:border-white rounded-none bg-white dark:bg-black text-black dark:text-white text-[14px]"
                    />
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleEpigraphSave}
                      className="px-3 py-1 border border-black dark:border-white text-[13px] font-bold text-black dark:text-white bg-white dark:bg-black"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={closeEpigraphEditor}
                      className="px-3 py-1 border border-black dark:border-white text-[13px] font-bold text-black dark:text-white bg-white dark:bg-black"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })()}
        <textarea
          className="flex-1 w-full min-h-[400px] p-4 border border-black dark:border-white rounded-none resize-y bg-white dark:bg-black text-black dark:text-white text-[15px] leading-relaxed font-mono focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
          placeholder="Paste your manuscript here..."
          value={rawText}
          ref={textareaRef}
          onFocus={() => { hasFocusedRef.current = true; }}
          onChange={handleTextChange}
          onSelect={(e) => setCursorPos(e.currentTarget.selectionStart ?? 0)}
          onClick={(e) => setCursorPos(e.currentTarget.selectionStart ?? 0)}
          onKeyUp={(e) => setCursorPos(e.currentTarget.selectionStart ?? 0)}
          spellCheck={false}
        />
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
        <FindReplaceModal onClose={() => setShowFindReplace(false)} />
      )}

      {showInsert && (
        <InsertNarrativeModal
          chapterTitle={insertChapterTitleRef.current}
          onClose={() => setShowInsert(false)}
          onInsert={handleInsertSnippet}
        />
      )}
    </div>
  );
};

export default ManuscriptPanel;