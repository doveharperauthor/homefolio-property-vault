import React, { useRef, useCallback, useState } from 'react';
import { useAppState, useAppDispatch } from '../store';
import { detectChapters, detectChaptersWithFallback, parseManuscriptFile, decodeBuffer } from '../chapterDetector';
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

  const resetInput = useCallback(() => {
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }, []);

  const handleTextChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      const text = e.target.value;
      dispatch({ type: 'SET_RAW_TEXT', payload: text });
      const chapters = detectChapters(text);
      dispatch({ type: 'SET_CHAPTERS', payload: chapters });
    },
    [dispatch]
  );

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
          <span>Apply smart typography on import (curly quotes, em dashes, ellipses)</span>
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
            Format Smart Typography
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
        <h3 className="text-[16px] font-bold text-black dark:text-white">Manuscript text</h3>
        <textarea
          className="flex-1 w-full min-h-[400px] p-4 border border-black dark:border-white rounded-none resize-y bg-white dark:bg-black text-black dark:text-white text-[15px] leading-relaxed font-mono focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
          placeholder="Paste your manuscript here..."
          value={rawText}
          onChange={handleTextChange}
          spellCheck={false}
        />
      </div>

      <p className="text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
        Your manuscript is auto-saved in this browser. No account needed.
      </p>

      {showFindReplace && (
        <FindReplaceModal onClose={() => setShowFindReplace(false)} />
      )}
    </div>
  );
};

export default ManuscriptPanel;