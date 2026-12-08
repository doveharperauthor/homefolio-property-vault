import { useRef, useState } from 'react';
import { hapticAction } from '../haptics';
import { toast } from 'sonner';
import { findInChapters, replaceInChapters, type SearchMatch } from '../manuscriptSearch';
import { serializeChaptersToMarkdown } from '../chapterFormat';
import { useAppState, useAppDispatch } from '../store';

type Chapters = ReturnType<typeof useAppState>['chapters'];

interface FindReplaceModalProps {
  onClose: () => void;
  onJumpToMatch?: ((chapterId: string, start: number, end: number) => void) | undefined;
}

interface MatchRow {
  match: SearchMatch;
  index: number;
}

const FIELD_CLASS =
  'w-full border border-black dark:border-white rounded-none bg-white dark:bg-black text-black dark:text-white text-[16px] px-2 py-2 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white dark:placeholder:text-[rgba(255,255,255,0.6)]';

const SOLID_BUTTON_CLASS =
  'border border-black dark:border-white rounded-none bg-black dark:bg-white text-white dark:text-black text-[15px] font-bold px-4 py-2 text-center hover:opacity-60 disabled:opacity-50 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white';

const OUTLINE_BUTTON_CLASS =
  'border border-black dark:border-white rounded-none bg-white dark:bg-black text-black dark:text-white text-[15px] font-bold px-4 py-2 text-center hover:opacity-60 disabled:opacity-50 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white';

function excerptFor(content: string, start: number, end: number): string {
  const from = Math.max(0, start - 30);
  const to = Math.min(content.length, end + 30);
  const before = from > 0 ? '…' : '';
  const after = to < content.length ? '…' : '';
  return before + content.slice(from, to) + after;
}

/**
 * Checks whether replacement text contains markdown patterns that would
 * corrupt the chapter structure when the manuscript is re-serialized and
 * re-parsed. Returns a human-readable warning string, or null if safe.
 *
 * Defence-in-depth: the replacement field is currently <input type="text">,
 * so browsers strip pasted newlines, but this guard protects against
 * programmatic input or a future switch to <textarea>.
 */
export function dangerousReplacementWarning(text: string): string | null {
  if (/^#{1,6}\s/m.test(text)) {
    return 'Replacement contains a line starting with "# " which will split the manuscript into extra chapters on save.';
  }
  if (/^>\s/m.test(text)) {
    return 'Replacement contains a line starting with "> " which may be parsed as an epigraph or subtitle on save.';
  }
  return null;
}

const FindReplaceModal = ({ onClose, onJumpToMatch }: FindReplaceModalProps) => {
  const state = useAppState();
  const dispatch = useAppDispatch();

  const [mode, setMode] = useState<'find-replace' | 'find'>('find');
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWords, setWholeWords] = useState(false);
  const [confirmingReplaceAll, setConfirmingReplaceAll] = useState(false);
  const [lastReplace, setLastReplace] = useState<{
    chapters: Chapters;
    rawTextSnapshot: string;
    count: number;
  } | null>(null);

  const matches: SearchMatch[] =
    query === ''
      ? []
      : findInChapters(state.chapters, query, {
          caseSensitive: matchCase,
          wholeWord: wholeWords,
        });

  const matchCount = matches.length;
  const chapterCount = new Set(matches.map((m) => m.chapterId)).size;

  const rows: MatchRow[] = matches.map((match, index) => ({ match, index }));
  const groups = state.chapters
    .map((chapter) => ({
      chapter,
      rows: rows.filter((row) => row.match.chapterId === chapter.id),
    }))
    .filter((group) => group.rows.length > 0);

  const replaceRunRef = useRef<{ from: string; to: string; count: number }>({
    from: query,
    to: replacement,
    count: 0,
  });

  const handleReplaceAll = () => {
    if (matchCount === 0) return;

    const snapshot = state.chapters.map((ch) => ({ ...ch }));
    const result = replaceInChapters(state.chapters, query, replacement, {
      caseSensitive: matchCase,
      wholeWord: wholeWords,
      replaceAll: true,
    });

    if (replaceRunRef.current.from !== query || replaceRunRef.current.to !== replacement) {
      replaceRunRef.current = { from: query, to: replacement, count: 0 };
    }
    // Replace All is one complete run: its label carries THIS run's count.
    // (The ref only accumulates for repeated single Replaces, which are
    // meant to merge into one row. Accumulating here would inflate the
    // label if the user runs Replace All twice in one session.)
    const runCount = result.replacements;

    dispatch({
      type: 'REPLACE_ALL',
      payload: {
        chapters: result.chapters,
        rawText: serializeChaptersToMarkdown(result.chapters),
        from: query,
        to: replacement,
        count: runCount,
      },
    });
    toast.success(
      `Replaced ${result.replacements} occurrence${result.replacements === 1 ? '' : 's'} of "${query}" with "${replacement}" across ${result.affectedChapterIds.length} chapter${result.affectedChapterIds.length === 1 ? '' : 's'}.`
    );
    setConfirmingReplaceAll(false);
    setLastReplace({
      chapters: snapshot,
      rawTextSnapshot: state.rawText,
      count: result.replacements,
    });
  };

  const handleReplaceOne = (targetMatch: number) => {
    const snapshot = state.chapters.map((ch) => ({ ...ch }));
    const result = replaceInChapters(state.chapters, query, replacement, {
      caseSensitive: matchCase,
      wholeWord: wholeWords,
      replaceAll: false,
      targetMatch,
    });

    if (replaceRunRef.current.from !== query || replaceRunRef.current.to !== replacement) {
      replaceRunRef.current = { from: query, to: replacement, count: 0 };
    }
    replaceRunRef.current.count += 1;

    dispatch({
      type: 'REPLACE_ALL',
      payload: {
        chapters: result.chapters,
        rawText: serializeChaptersToMarkdown(result.chapters),
        from: query,
        to: replacement,
        count: replaceRunRef.current.count,
      },
    });
    toast.success('Replaced 1 match across 1 chapter.');
    setConfirmingReplaceAll(false);
    setLastReplace({
      chapters: snapshot,
      rawTextSnapshot: state.rawText,
      count: result.replacements,
    });
  };

  const handleUndo = () => {
    if (!lastReplace) return;
    dispatch({ type: 'SET_CHAPTERS', payload: lastReplace.chapters });
    dispatch({ type: 'SET_RAW_TEXT', payload: lastReplace.rawTextSnapshot });
    setLastReplace(null);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[rgba(0,0,0,0.4)]">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Find & Replace"
        className="w-full max-w-[480px] max-h-[80dvh] flex flex-col overscroll-contain pb-[env(safe-area-inset-bottom)] bg-white dark:bg-black border border-black dark:border-white rounded-none text-black dark:text-white font-sans text-[15px]"
      >
        <div className="flex items-center justify-between gap-2 border-b border-black dark:border-white p-4">
          <h2 className="text-[16px] font-bold text-black dark:text-white">Find &amp; Replace</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center border border-black dark:border-white rounded-none bg-white dark:bg-black text-black dark:text-white text-[15px] font-bold px-2 py-1 hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white transition-transform active:scale-[0.99] active:bg-neutral-200 dark:active:bg-neutral-800"
          >
            ×
          </button>
        </div>

        <div className="flex-1 overflow-y-auto flex flex-col gap-3 p-4">
          {/* Mode toggle */}
          <div className="flex gap-0 border border-black dark:border-white rounded-none">
            <button
              type="button"
              onClick={() => { setMode('find-replace'); setConfirmingReplaceAll(false); }}
              className={
                'flex-1 py-2 text-[15px] font-bold border-r border-black dark:border-white ' +
                (mode === 'find-replace'
                  ? 'bg-black dark:bg-white text-white dark:text-black'
                  : 'bg-white dark:bg-black text-black dark:text-white hover:opacity-60')
              }
            >
              Find &amp; Replace
            </button>
            <button
              type="button"
              onClick={() => { setMode('find'); setConfirmingReplaceAll(false); }}
              className={
                'flex-1 py-2 text-[15px] font-bold ' +
                (mode === 'find'
                  ? 'bg-black dark:bg-white text-white dark:text-black'
                  : 'bg-white dark:bg-black text-black dark:text-white hover:opacity-60')
              }
            >
              Find
            </button>
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor="find-replace-query"
              className="text-[15px] font-bold text-black dark:text-white"
            >
              Find
            </label>
            <input
              id="find-replace-query"
              type="text"
              value={query}
              placeholder="Text to find"
              onChange={(e) => {
                setQuery(e.target.value);
                setConfirmingReplaceAll(false);
              }}
              className={FIELD_CLASS}
            />
          </div>

          {mode === 'find-replace' && (
            <div className="flex flex-col gap-1">
              <label
                htmlFor="find-replace-replacement"
                className="text-[15px] font-bold text-black dark:text-white"
              >
                Replace with
              </label>
              <input
                id="find-replace-replacement"
                type="text"
                value={replacement}
                placeholder="Replacement text"
                onChange={(e) => setReplacement(e.target.value)}
                className={FIELD_CLASS}
              />
            </div>
          )}

          <label className="flex items-center gap-2 text-[15px] text-black dark:text-white">
            <input
              type="checkbox"
              checked={matchCase}
              onChange={(e) => {
                setMatchCase(e.target.checked);
                setConfirmingReplaceAll(false);
              }}
              className="h-4 w-4 rounded-none border border-black dark:border-white accent-black dark:accent-white"
            />
            <span>Match case</span>
          </label>

          <label className="flex items-center gap-2 text-[15px] text-black dark:text-white">
            <input
              type="checkbox"
              checked={wholeWords}
              onChange={(e) => {
                setWholeWords(e.target.checked);
                setConfirmingReplaceAll(false);
              }}
              className="h-4 w-4 rounded-none border border-black dark:border-white accent-black dark:accent-white"
            />
            <span>Whole words only</span>
          </label>

          {query === '' && (
            <p className="text-[15px] text-black dark:text-white">
              Enter text to search across all chapter bodies.
            </p>
          )}

          {query !== '' && matchCount === 0 && (
            <p className="text-[15px] text-black dark:text-white">
              No matches found in chapter content. Check spelling, case sensitivity, or whole-word
              matching.
            </p>
          )}

          {query !== '' && matchCount > 0 && (
            <div className="flex flex-col gap-3">
              <p className="text-[15px] font-bold text-black dark:text-white">
                {matchCount} match{matchCount === 1 ? '' : 'es'}
              </p>

              {groups.map((group) => (
                <div key={group.chapter.id} className="flex flex-col gap-2">
                  <h3 className="text-[15px] font-bold text-black dark:text-white">
                    {group.chapter.title}
                  </h3>
                  {group.rows.map((row) => (
                    <div
                      key={`${row.match.chapterId}-${row.match.start}-${row.index}`}
                      className="flex flex-col gap-2 border border-black dark:border-white rounded-none bg-white dark:bg-black p-2"
                    >
                      <p className="text-[15px] text-black dark:text-white break-words">
                        {excerptFor(group.chapter.content, row.match.start, row.match.end)}
                      </p>
                      {mode === 'find-replace' && (
                        <button
                          type="button"
                          onClick={() => { void hapticAction(); handleReplaceOne(row.index); }}
                          className={OUTLINE_BUTTON_CLASS}
                        >
                          Replace This Match
                        </button>
                      )}
                      {mode === 'find' && (
                        <button
                          type="button"
                          onClick={() => {
                            void hapticAction();
                            if (onJumpToMatch) {
                              onJumpToMatch(row.match.chapterId, row.match.start, row.match.end);
                            }
                            onClose();
                          }}
                          className={OUTLINE_BUTTON_CLASS}
                        >
                          Go to match
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}


        </div>

        <div className="flex flex-col gap-2 border-t border-black dark:border-white p-4">
          {mode === 'find-replace' ? (
            confirmingReplaceAll && matchCount > 0 ? (
              <>
                <p className="text-[15px] font-bold text-black dark:text-white">
                  Replace {matchCount} matches across {chapterCount} chapters?
                </p>
                {dangerousReplacementWarning(replacement) && (
                  <p className="text-[13px] font-bold text-red-600 dark:text-red-400" role="alert">
                    ⚠ {dangerousReplacementWarning(replacement)}
                  </p>
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => { void hapticAction(); handleReplaceAll(); }}
                    className={'flex-1 ' + SOLID_BUTTON_CLASS}
                  >
                    Confirm Replace All
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmingReplaceAll(false)}
                    className={'flex-1 ' + OUTLINE_BUTTON_CLASS}
                  >
                    Cancel
                  </button>
                </div>
              </>
            ) : (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmingReplaceAll(true)}
                  disabled={matchCount === 0}
                  className={SOLID_BUTTON_CLASS}
                >
                  Replace All
                </button>
                {lastReplace !== null && (
                  <button type="button" onClick={handleUndo} className={OUTLINE_BUTTON_CLASS}>
                    Undo Last Replace
                  </button>
                )}
                <button type="button" onClick={onClose} className={OUTLINE_BUTTON_CLASS}>
                  Close
                </button>
              </div>
            )
          ) : (
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={onClose} className={OUTLINE_BUTTON_CLASS}>
                Close
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default FindReplaceModal;
