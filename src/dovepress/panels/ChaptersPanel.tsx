import React, { useState, useCallback, useEffect, useRef } from 'react';
import { hapticAction } from '../haptics';
import { useAppState, useAppDispatch } from '../store';
import type { Chapter, BookPart, InlineImageToken } from '../types';
import { toast } from 'sonner';
import { readingSequence } from '../frontMatter';
import { cleanTypographicText } from '../typographyCleaner';
import { serializeChaptersToMarkdown } from '../chapterFormat';
import { countBookWords, countChapterWords } from '../bookWords';
import { extractInlineImageTokens, appendImageTokenToChapter, parseInlineImageToken } from '../markdownInline';
import { getImageUrl } from '../imageStorage';
import { logger } from '../logger';
import PolishConfirmModal from '../components/PolishConfirmModal';
import { ConfirmPopover } from '../components/ConfirmPopover';
import InsertImageModal from '../components/InsertImageModal';
import { InsertNarrativeModal } from '../components/InsertNarrativeModal';
import { replaceChapterImageToken, removeChapterImageToken } from '../imageEdit';
import { useEpigraphEditor } from './useEpigraphEditor';
import { joinEpigraph } from '../narrativeInsert';

// ─── UndoStrip ───────────────────────────────────────────────────────────────

interface UndoStripProps {
  message: string;
  onUndo: () => void;
}

export const UndoStrip: React.FC<UndoStripProps> = ({ message, onUndo }) => {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setVisible(false), 5000);
    return () => clearTimeout(t);
  }, []);
  if (!visible) return null;
  return (
    <div
      role="status"
      className="fixed bottom-0 left-0 right-0 z-50 flex items-center justify-between gap-3 border-t border-black dark:border-white bg-white dark:bg-black text-black dark:text-white px-4 py-3 safe-bottom"
    >
      <span className="text-[14px]">{message}</span>
      <button
        type="button"
        onClick={() => {
          setVisible(false);
          onUndo();
        }}
        className="min-h-[44px] px-3 text-[13px] font-bold border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black active:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
      >
        Undo
      </button>
    </div>
  );
};

// ─── ChapterSheet ────────────────────────────────────────────────────────────

function splitAttribution(value: string): { author: string; source: string } {
  const idx = value.indexOf(', ');
  if (idx === -1) return { author: value, source: '' };
  return { author: value.slice(0, idx), source: value.slice(idx + 2) };
}

function joinAttribution(author: string, source: string): string {
  return [author.trim(), source.trim()].filter((p) => p.length > 0).join(', ');
}

interface ChapterSheetProps {
  chapterId: string;
  onClose: () => void;
  chapters: Chapter[];
  parts: BookPart[];
  onRename: (id: string, title: string) => void;
  onAssignPart: (chapterId: string, partId: string | null) => void;
  onAddPart: () => void;
  onToggleToc: (id: string, include: boolean) => void;
  onEpigraph: (id: string, value: string) => void;
  onPolishTypography: (id: string) => void;
  onSplitRequest: (chapter: Chapter) => void;
  onMergeWithNext: (id: string) => void;
  onMoveUp: (id: string) => void;
  onMoveDown: (id: string) => void;
  isFirst: boolean;
  isLast: boolean;
  onDelete: (id: string) => void;
}

export const ChapterSheet: React.FC<ChapterSheetProps> = ({
  chapterId,
  onClose,
  chapters,
  parts,
  onRename,
  onAssignPart,
  onAddPart,
  onToggleToc,
  onEpigraph,
  onPolishTypography,
  onSplitRequest,
  onMergeWithNext,
  onMoveUp,
  onMoveDown,
  isFirst,
  isLast,
  onDelete,
}) => {
  const index = chapters.findIndex((c) => c.id === chapterId);
  const chapter = chapters[index];
  const next = index >= 0 ? chapters[index + 1] : undefined;

  const {
    quote,
    setQuote,
    attribution,
    setAttribution,
    saveState,
    flush: flushPendingEpigraph,
    cancel: cancelPendingEpigraph,
  } = useEpigraphEditor(chapterId, chapter?.epigraph ?? '', onEpigraph);

  const split = splitAttribution(attribution);
  const [author, setAuthor] = useState(split.author);
  const [source, setSource] = useState(split.source);
  // Fix G (Round 25): must sit with the other hooks above the `if (!chapter)
  // return null` early return — a useState below it breaks hook order when
  // the chapter is deleted from outside the sheet.
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  // Fix 3: the Title input edits a local draft and commits on blur/Enter.
  // Driving it from chapter.title made every keystroke round-trip through
  // serialize → detect, which trims a trailing space before the next key
  // lands ("Introduction " → "Introduction" → "IntroductionTEST").
  const liveTitle = chapter?.title ?? '';
  const [titleDraft, setTitleDraft] = useState(liveTitle);
  const titleSeedRef = useRef({ id: chapterId, title: liveTitle });
  if (titleSeedRef.current.id !== chapterId || titleSeedRef.current.title !== liveTitle) {
    titleSeedRef.current = { id: chapterId, title: liveTitle };
    setTitleDraft(liveTitle);
  }
  // Set when Enter or Escape has already handled the edit, so the blur that
  // follows does not commit a second time (one rename, one history entry).
  const skipTitleBlurCommitRef = useRef(false);
  const lastAttributionRef = useRef(attribution);
  if (lastAttributionRef.current !== attribution) {
    lastAttributionRef.current = attribution;
    // Our own edit comes back as joinAttribution(author, source). Reseeding
    // from that would drop a trailing space ("Jane " → "Jane") and move a
    // source-only value into the author field. Reseed only on external change.
    if (attribution !== joinAttribution(author, source)) {
      const s = splitAttribution(attribution);
      setAuthor(s.author);
      setSource(s.source);
    }
  }

  const commitAttribution = (nextAuthor: string, nextSource: string) => {
    setAttribution(joinAttribution(nextAuthor, nextSource));
  };

  const [removedUndo, setRemovedUndo] = useState<{ prior: string } | null>(null);

  const quoteRef = useRef<HTMLTextAreaElement | null>(null);
  const quoteGroupRef = useRef<HTMLDivElement | null>(null);

  const closeIfGone = useRef(onClose);
  closeIfGone.current = onClose;
  const flushRef = useRef(flushPendingEpigraph);
  flushRef.current = flushPendingEpigraph;
  useEffect(() => {
    if (!chapter) {
      flushRef.current();
      closeIfGone.current();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapter]);

  useEffect(() => {
    return () => {
      flushRef.current();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        flushPendingEpigraph();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [flushPendingEpigraph, onClose]);

  if (!chapter) return null;

  const handleDone = () => {
    // Commit the title draft even if this activation skipped the input's
    // blur (some touch/AT paths do). No-op after a blur commit.
    commitTitle();
    // The input can blur as the sheet unmounts. Skip that blur's commit.
    skipTitleBlurCommitRef.current = true;
    flushPendingEpigraph();
    onClose();
  };

  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) {
      commitTitle();
      skipTitleBlurCommitRef.current = true;
      flushPendingEpigraph();
      onClose();
    }
  };

  const commitTitle = () => {
    const nextTitle = titleDraft.trim();
    if (nextTitle.length === 0 || nextTitle === chapter.title) {
      setTitleDraft(chapter.title);
      return;
    }
    onRename(chapterId, nextTitle);
  };

  const handleTitleBlur = () => {
    if (skipTitleBlurCommitRef.current) {
      skipTitleBlurCommitRef.current = false;
      return;
    }
    commitTitle();
  };

  const handleTitleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      commitTitle();
      skipTitleBlurCommitRef.current = true;
      e.currentTarget.blur();
    } else if (e.key === 'Escape') {
      // Cancel only. The window listener above still closes the dialog.
      setTitleDraft(chapter.title);
      skipTitleBlurCommitRef.current = true;
    }
  };

  const handleRemoveQuote = () => {
    // Prior value is the hook's CURRENT text (typed-but-unsaved included),
    // not the last saved chapter.epigraph — otherwise Undo would lose text
    // typed inside the debounce window.
    const prior = joinEpigraph(quote, attribution);
    // Cancel the pending debounced save instead of flushing it: flushing
    // would save the typed text first and the clear second (two history
    // entries), and leaving the timer armed would re-save the typed text
    // after the clear. The hook reseeds the fields to '' from the prop.
    cancelPendingEpigraph();
    onEpigraph(chapterId, '');
    setRemovedUndo({ prior });
  };

  const handleUndoRemove = () => {
    if (!removedUndo) return;
    const live = chapters.find((c) => c.id === chapterId);
    if (live && (live.epigraph ?? '') === '') {
      onEpigraph(chapterId, removedUndo.prior);
    }
    setRemovedUndo(null);
  };

  const handleSplit = () => {
    flushPendingEpigraph();
    onSplitRequest(chapter);
  };

  const handleMerge = () => {
    flushPendingEpigraph();
    onMergeWithNext(chapterId);
  };

  const handleDeleteClick = () => {
    setConfirmingDelete(true);
  };

  const confirmDelete = () => {
    setConfirmingDelete(false);
    flushPendingEpigraph();
    onDelete(chapterId);
  };

  const quoteText = quote.trim();
  const authorTyped = author.trim().length > 0 || source.trim().length > 0;

  return (
    <>
      {confirmingDelete && (
        <ConfirmPopover
          title="Delete chapter"
          message={`Delete chapter "${chapter.title}"? You can undo this.`}
          confirmLabel="Delete"
          onCancel={() => setConfirmingDelete(false)}
          onConfirm={confirmDelete}
        />
      )}
      <div
        role="presentation"
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[rgba(0,0,0,0.4)]"
        onClick={handleBackdropClick}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Chapter ${index + 1}`}
          className="w-full max-w-[560px] max-h-[85dvh] flex flex-col overscroll-contain pb-[env(safe-area-inset-bottom)] bg-white dark:bg-black border border-black dark:border-white text-black dark:text-white overflow-y-auto"
        >
          <div className="p-4 border-b border-black dark:border-white flex items-center justify-between gap-2 sticky top-0 bg-white dark:bg-black">
            <h2 className="text-[16px] font-bold">
              {`Chapter ${index + 1} — ${chapter.title}`}
            </h2>
            <button type="button" onClick={handleDone} className="min-h-[44px] px-3 text-[13px] font-bold border border-black dark:border-white hover:opacity-60 active:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white">
              Done
            </button>
          </div>

          <div className="p-4 flex flex-col gap-3 border-b border-black dark:border-white">
            <h3 className="text-[14px] font-bold">This chapter</h3>
            <label className="flex flex-col gap-1 text-[13px]">
              Title
              <input
                type="text"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onFocus={() => {
                  skipTitleBlurCommitRef.current = false;
                }}
                onBlur={handleTitleBlur}
                onKeyDown={handleTitleKeyDown}
                className="min-h-[44px] px-2 border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white text-[16px]"
              />
            </label>
            <label className="flex items-center gap-2 text-[13px]">
              Part:
              <select
                value={chapter.partId ?? ''}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === '__new__') {
                    onAddPart();
                    return;
                  }
                  onAssignPart(chapterId, v === '' ? null : v);
                }}
                className="min-h-[44px] px-1 border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white text-[16px]"
              >
                <option value="">[No Part]</option>
                {parts.map((p) => (
                  <option key={p.id} value={p.id}>
                    Part {p.number}: {p.title.trim() || 'Untitled'}
                  </option>
                ))}
                <option value="__new__">+ New part…</option>
              </select>
            </label>
            <label className="flex items-center gap-2 text-[13px]">
              <input
                type="checkbox"
                checked={chapter.includeInToc !== false}
                onChange={(e) => onToggleToc(chapterId, e.target.checked)}
                className="h-4 w-4 border border-black dark:border-white"
              />
              Show in table of contents
            </label>
          </div>

          <div ref={quoteGroupRef} className="p-4 flex flex-col gap-2 border-b border-black dark:border-white">
            <div className="flex items-center justify-between">
              <h3 className="text-[14px] font-bold">Opening quote</h3>
              {saveState === 'saving' && <span className="text-[12px] opacity-60">Saving…</span>}
              {saveState === 'saved' && <span className="text-[12px] text-green-600" role="status">Saved ✓</span>}
            </div>
            <p className="text-[12px] opacity-60">
              Optional. Prints at the top of the chapter, above the first line.
            </p>
            <textarea
              ref={quoteRef}
              value={quote}
              onChange={(e) => setQuote(e.target.value)}
              onBlur={() => flushPendingEpigraph()}
              placeholder="Type or paste the quotation."
              className="min-h-[72px] w-full border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white p-2 text-[16px] resize-y"
            />
            <div className="flex gap-2">
              <input
                type="text"
                value={author}
                onChange={(e) => {
                  setAuthor(e.target.value);
                  commitAttribution(e.target.value, source);
                }}
                onBlur={() => flushPendingEpigraph()}
                placeholder="e.g. Hemingway"
                className="w-1/2 min-h-[44px] px-2 border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white text-[16px]"
              />
              <input
                type="text"
                value={source}
                onChange={(e) => {
                  setSource(e.target.value);
                  commitAttribution(author, e.target.value);
                }}
                onBlur={() => flushPendingEpigraph()}
                placeholder="e.g. A Moveable Feast"
                className="w-1/2 min-h-[44px] px-2 border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white text-[16px]"
              />
            </div>
            <div className="border border-dashed border-black dark:border-white p-2 flex flex-col gap-1">
              <span className="text-[12px] font-bold">Preview — this is what prints</span>
              {quoteText ? (
                <p className="text-[14px] italic">{joinEpigraph(quote, attribution)}</p>
              ) : (
                <p className="text-[13px] opacity-60">
                  {authorTyped
                    ? 'Nothing to quote yet. Add text, or remove the quote below.'
                    : ''}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={handleRemoveQuote}
              className="self-start min-h-[44px] px-3 text-[13px] font-bold border border-black dark:border-white hover:opacity-60 active:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
            >
              Remove quote
            </button>
          </div>

          <div className="p-4 flex flex-col gap-3 border-b border-black dark:border-white">
            <h3 className="text-[14px] font-bold">Text tools</h3>
            <div className="flex flex-col gap-1">
              <button
                type="button"
                onClick={() => {
                  void hapticAction();
                  onPolishTypography(chapterId);
                }}
                className="self-start min-h-[44px] px-3 text-[13px] font-bold border border-black dark:border-white hover:opacity-60 active:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
              >
                Tidy text
              </button>
              <p className="text-[12px] opacity-60">
                Fixes straight quotes, dashes, and double spaces in this chapter.
              </p>
            </div>
            <div className="flex flex-col gap-1">
              <button
                type="button"
                onClick={handleSplit}
                className="self-start min-h-[44px] px-3 text-[13px] font-bold border border-black dark:border-white hover:opacity-60 active:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
              >
                Split chapter…
              </button>
              <p className="text-[12px] opacity-60">Opens the chapter so you can pick the spot.</p>
            </div>
          </div>

          <div className="p-4 flex flex-col gap-2">
            <h3 className="text-[14px] font-bold">Order and removal</h3>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={isFirst}
                onClick={() => onMoveUp(chapterId)}
                className="min-h-[44px] px-3 text-[13px] font-bold border border-black dark:border-white hover:opacity-60 active:opacity-60 disabled:opacity-30 disabled:hover:opacity-30 disabled:cursor-not-allowed focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
              >
                Move up
              </button>
              <button
                type="button"
                disabled={isLast}
                onClick={() => onMoveDown(chapterId)}
                className="min-h-[44px] px-3 text-[13px] font-bold border border-black dark:border-white hover:opacity-60 active:opacity-60 disabled:opacity-30 disabled:hover:opacity-30 disabled:cursor-not-allowed focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
              >
                Move down
              </button>
            </div>
            {next && (
              <button
                type="button"
                onClick={handleMerge}
                className="self-start min-h-[44px] px-3 text-[13px] font-bold border border-black dark:border-white hover:opacity-60 active:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
              >
                Merge into next chapter ({next.title})
              </button>
            )}
            <button
              type="button"
              onClick={handleDeleteClick}
              className="self-start min-h-[44px] px-3 text-[13px] font-bold border border-red-600 text-red-600 hover:opacity-60 active:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
            >
              Delete chapter
            </button>
          </div>
        </div>
      </div>
      {removedUndo && (
        <UndoStrip message="Opening quote removed — Undo" onUndo={handleUndoRemove} />
      )}
    </>
  );
};

function cloneChapters(chapters: Chapter[]): Chapter[] {
  return chapters.map((c) => ({ ...c }));
}

function swapChapters(chapters: Chapter[], i: number, j: number): Chapter[] {
  const next = [...chapters];
  const a = next[i];
  const b = next[j];
  if (a === undefined || b === undefined) return next;
  next[i] = b;
  next[j] = a;
  return next;
}

// ─── Split Modal ─────────────────────────────────────────────────────────────


interface ChapterRowProps {
  chapter: Chapter;
  index: number;
  isFirst: boolean;
  isLast: boolean;
  onToggleToc: (id: string, include: boolean) => void;
  onRename: (id: string, title: string) => void;
  onEpigraph: (id: string, value: string) => void;
  onDelete: (id: string) => void;
  onMergeWithNext: (id: string) => void;
  onAddBreakAfter: (id: string) => void;
  onPolishTypography: (id: string) => void;
  onInsertImageRequest: (chapter: Chapter) => void;
  onInsertNarrativeRequest: (chapter: Chapter) => void;
  onEditImageRequest: (chapter: Chapter, index: number, token: InlineImageToken) => void;
  onEditChapter: (chapter: Chapter) => void;
  onOpenEditor: (chapter: Chapter) => void;
  parts: BookPart[];
  onAssignPart: (chapterId: string, partId: string | null) => void;
  effectivePart: BookPart | null;
  highlighted: boolean;
}

interface ChapterImageThumbnailsProps {
  tokens: InlineImageToken[];
  onEditImage?: (index: number, token: InlineImageToken) => void;
}

const ChapterImageThumbnails: React.FC<ChapterImageThumbnailsProps> = ({ tokens, onEditImage }) => {
  const [urls, setUrls] = useState<Record<string, string | null>>({});
  const visibleTokens = tokens.slice(0, 3);
  const key = visibleTokens.map((t) => t.imageId).join(',');

  useEffect(() => {
    let cancelled = false;
    visibleTokens.forEach((token) => {
      getImageUrl(token.imageId)
        .then((url) => {
          if (cancelled) return;
          setUrls((prev) => ({ ...prev, [token.imageId]: url ?? null }));
        })
        .catch(() => {
          if (cancelled) return;
          setUrls((prev) => ({ ...prev, [token.imageId]: null }));
        });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (visibleTokens.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1">
      {visibleTokens.map((token, i) => {
        const url = urls[token.imageId];
        if (url) {
          return (
            <button
              type="button"
              key={token.imageId}
              aria-label={`Edit image: ${token.altText}`}
              onClick={(e) => {
                e.stopPropagation();
                onEditImage?.(i, token);
              }}
              className="p-0 bg-transparent border-0 cursor-pointer"
            >
              <img
                src={url}
                alt={token.altText}
                className="max-w-[64px] max-h-[64px] border border-black dark:border-white object-cover"
              />
            </button>
          );
        }
        return (
          <button
            type="button"
            key={token.imageId}
            aria-label={`Edit image: ${token.altText}`}
            onClick={(e) => {
              e.stopPropagation();
              onEditImage?.(i, token);
            }}
            className="p-0 bg-transparent border-0 cursor-pointer"
          >
            <div
              className="w-[64px] h-[64px] border border-black dark:border-white flex items-center justify-center p-1 text-[9px] text-center text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)] overflow-hidden"
              title={token.altText}
            >
              {token.altText}
            </div>
          </button>
        );
      })}
    </div>
  );
};

// Exported for tests: the row is the unit that owns the debounced epigraph save.
export const ChapterRow: React.FC<ChapterRowProps> = ({
  chapter,
  index,
  isFirst,
  isLast,
  onToggleToc,
  onRename,
  onEpigraph,
  onDelete,
  onMergeWithNext,
  onAddBreakAfter,
  onPolishTypography,
  onInsertImageRequest, onInsertNarrativeRequest, onEditImageRequest,
  onEditChapter,
  onOpenEditor,
  parts,
  onAssignPart,
  effectivePart,
  highlighted,
}) => {
  const imageTokens = extractInlineImageTokens(chapter.content);
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState(chapter.title);

  // ── Opening quote (epigraph) ───────────────────────────────────────────────
  // Debounce + reseed live in useEpigraphEditor; rendered output identical.
  const { quote, setQuote, attribution, setAttribution, saveState, flush: flushPendingEpigraph } =
    useEpigraphEditor(chapter.id, chapter.epigraph, onEpigraph);
  const epigraphSaved = saveState === 'saved';
  const savedEpigraphText = (chapter.epigraph ?? '').trim();

  const commitRename = () => {
    const trimmed = editTitle.trim();
    if (trimmed && trimmed !== chapter.title) {
      onRename(chapter.id, trimmed);
    } else {
      setEditTitle(chapter.title);
    }
    setEditing(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') commitRename();
    if (e.key === 'Escape') {
      setEditTitle(chapter.title);
      setEditing(false);
    }
  };

  const wc = countChapterWords(chapter);
  const readingMinutes = Math.ceil(wc / 200);
  const chapterNumber = String(index + 1).padStart(2, '0');

  return (
    <div
      data-testid={`chapter-row-${chapter.id}`}
      className={
        'border border-black dark:border-white bg-white dark:bg-black p-3 flex flex-col gap-2 text-black dark:text-white transition-none' +
        (highlighted ? ' border-2 bg-black text-white dark:bg-white dark:text-black' : '') +
        (effectivePart ? ' ml-4' : '')
      }
    >
      {/* Header row: number chip · title */}
      <div className="flex items-center gap-2 min-w-0">
        <span
          className="shrink-0 inline-flex items-center justify-center min-h-[44px] min-w-[44px] font-mono font-bold text-[13px] px-2 py-1 border border-black dark:border-white"
        >
          {chapterNumber}
        </span>
        {editing ? (
          <input
            autoFocus
            type="text"
            aria-label="Chapter title"
            value={editTitle}
            onChange={(e) => setEditTitle(e.target.value)}
            onBlur={commitRename}
            onKeyDown={handleKeyDown}
            onClick={(e) => e.stopPropagation()}
            className="text-[16px] font-bold text-left flex-1 min-w-0 min-h-[44px] px-2 border border-black dark:border-white rounded-none bg-white dark:bg-black text-black dark:text-white focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
          />
        ) : (
          <button
            onClick={(e) => {
              e.stopPropagation();
              setEditTitle(chapter.title);
              setEditing(true);
            }}
            className="whitespace-normal break-words text-[15px] font-bold text-left flex-1 min-w-0 text-black dark:text-white hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
            title="Click to rename"
          >
            {chapter.title}
          </button>
        )}
      </div>

      {/* Meta line */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-[12px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)] font-mono">
          {wc.toLocaleString()} words{wc > 0 ? ` · ${readingMinutes} min read` : ''}
        </span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleToc(chapter.id, chapter.includeInToc === false);
          }}
          className="text-[12px] font-bold px-2 py-0.5 border border-black dark:border-white"
        >
          {chapter.includeInToc !== false ? 'In contents ✓' : 'Not in contents'}
        </button>
        {effectivePart && (
          <span className="text-[12px] font-bold text-black dark:text-white px-2 py-0.5 border border-black dark:border-white bg-[rgba(0,0,0,0.05)] dark:bg-[rgba(255,255,255,0.05)]">
            Part {effectivePart.number}
          </span>
        )}
        {imageTokens.length > 0 && (
          <ChapterImageThumbnails
            tokens={imageTokens}
            onEditImage={(index, token) => onEditImageRequest(chapter, index, token)}
          />
        )}
      </div>

      {/* Quote line */}
      <div className="flex items-start gap-2">
        {savedEpigraphText ? (
          <div className="flex-1 min-w-0">
            <p className="text-[13px] italic">{quote}</p>
            {attribution.trim() && <p className="text-[12px] opacity-60">— {attribution}</p>}
          </div>
        ) : (
          <span className="flex-1 text-[13px] opacity-60">No opening quote</span>
        )}
      </div>

      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onEditChapter(chapter);
        }}
        className="w-full h-10 px-4 flex items-center justify-center gap-2 rounded-none border border-black bg-white text-black font-bold text-[14px] hover:opacity-60 transition-transform active:scale-[0.99] active:bg-neutral-200 dark:border-white dark:bg-black dark:text-white dark:active:bg-neutral-800 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
      >
        Edit chapter…
      </button>
    </div>
  );
};

// ─── Part Divider Card ───────────────────────────────────────────────────────

interface PartDividerCardProps {
  part: BookPart;
  isFirst: boolean;
  isLast: boolean;
  chapterCount: number;
  onRename: (id: string, title: string) => void;
  onEditSubtitle: (id: string, subtitle: string) => void;
  onMoveUp: (id: string) => void;
  onMoveDown: (id: string) => void;
  onDeleteRequest: (part: BookPart) => void;
}

const PartDividerCard: React.FC<PartDividerCardProps> = ({
  part,
  isFirst,
  isLast,
  chapterCount,
  onRename,
  onEditSubtitle,
  onMoveUp,
  onMoveDown,
  onDeleteRequest,
}) => {
  const [editingTitle, setEditingTitle] = useState(false);
  const [editTitle, setEditTitle] = useState(part.title);
  const [editingSubtitle, setEditingSubtitle] = useState(false);
  const [editSubtitle, setEditSubtitle] = useState(part.subtitle ?? '');
  const isCommittingTitleRef = useRef(false);
  const isCommittingSubtitleRef = useRef(false);

  const btnClass =
    'min-h-[44px] min-w-[44px] px-2 text-[12px] font-bold border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black active:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white transition-none disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-inherit disabled:cursor-not-allowed';

  const inputClass =
    'min-h-[44px] px-2 border border-black dark:border-white rounded-none bg-white dark:bg-black text-black dark:text-white text-[16px] font-bold transition-none focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white';

  const commitTitle = () => {
    if (isCommittingTitleRef.current) return;
    isCommittingTitleRef.current = true;
    
    const trimmed = editTitle.trim();
    if (!trimmed) {
      setEditTitle(part.title);
      setEditingTitle(false);
      return;
    }
    if (trimmed !== part.title.trim()) onRename(part.id, trimmed);
    setEditingTitle(false);
  };

  const commitSubtitle = () => {
    if (isCommittingSubtitleRef.current) return;
    isCommittingSubtitleRef.current = true;
    
    const trimmed = editSubtitle.trim();
    if (trimmed !== (part.subtitle ?? '').trim()) onEditSubtitle(part.id, trimmed);
    setEditingSubtitle(false);
  };

  return (
    <div
      data-testid={`part-divider-${part.id}`}
      className="border-2 border-black dark:border-white bg-[#F4F4F4] dark:bg-[#1A1A1A] p-3 flex flex-col gap-2 text-black dark:text-white"
    >
      <div className="text-[12px] font-mono font-bold">// PART {part.number}</div>
      {editingTitle ? (
        <input
          autoFocus
          value={editTitle}
          onChange={(e) => setEditTitle(e.target.value)}
          onBlur={commitTitle}
          onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
            if (e.key === 'Enter') commitTitle();
            else if (e.key === 'Escape') {
              isCommittingTitleRef.current = false;
              setEditTitle(part.title);
              setEditingTitle(false);
            }
          }}
          className={inputClass}
          aria-label={`Part ${part.number} title`}
        />
      ) : (
        <button
          type="button"
          title="Click to rename"
          onClick={() => {
            isCommittingTitleRef.current = false;
            setEditTitle(part.title);
            setEditingTitle(true);
          }}
          className="truncate text-[15px] font-bold text-left transition-none focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
        >
          {part.title.trim() || 'Untitled'}
        </button>
      )}
      {editingSubtitle ? (
        <input
          autoFocus
          value={editSubtitle}
          placeholder="Subtitle (optional)"
          onChange={(e) => setEditSubtitle(e.target.value)}
          onBlur={commitSubtitle}
          onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
            if (e.key === 'Enter') commitSubtitle();
            else if (e.key === 'Escape') {
              isCommittingSubtitleRef.current = false;
              setEditSubtitle(part.subtitle ?? '');
              setEditingSubtitle(false);
            }
          }}
          className={inputClass}
          aria-label={`Part ${part.number} subtitle`}
        />
      ) : (
        <button
          type="button"
          onClick={() => {
            isCommittingSubtitleRef.current = false;
            setEditSubtitle(part.subtitle ?? '');
            setEditingSubtitle(true);
          }}
          className="text-[13px] text-left opacity-60 transition-none focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
        >
          {(part.subtitle ?? '').trim() ? part.subtitle : 'Add subtitle'}
        </button>
      )}
      <div className="text-[12px] font-mono opacity-60">
        {chapterCount} chapter{chapterCount === 1 ? '' : 's'}
      </div>
      <div className="flex flex-wrap gap-1">
        <button
          type="button"
          onClick={() => {
            isCommittingTitleRef.current = false;
            setEditTitle(part.title);
            setEditingTitle(true);
          }}
          className={btnClass}
        >
          Rename
        </button>
        <button type="button" onClick={() => onDeleteRequest(part)} className={btnClass}>
          Delete Part
        </button>
        <button
          type="button"
          disabled={isFirst}
          onClick={() => onMoveUp(part.id)}
          aria-label={`Move Part ${part.number} up`}
          className={btnClass}
        >
          ↑
        </button>
        <button
          type="button"
          disabled={isLast}
          onClick={() => onMoveDown(part.id)}
          aria-label={`Move Part ${part.number} down`}
          className={btnClass}
        >
          ↓
        </button>
      </div>
    </div>
  );
};

// ─── Delete Part Modal ───────────────────────────────────────────────────────

interface DeletePartModalProps {
  part: BookPart;
  chapterCount: number;
  onKeep: () => void;
  onDeleteAll: () => void;
  onClose: () => void;
}

const DeletePartModal: React.FC<DeletePartModalProps> = ({
  part,
  chapterCount,
  onKeep,
  onDeleteAll,
  onClose,
}) => {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const primaryClass =
    'w-full border border-black dark:border-white bg-black dark:bg-white text-white dark:text-black text-[15px] font-bold px-4 py-3 hover:opacity-60 transition-none focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white';
  const secondaryClass =
    'w-full border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white text-[15px] font-bold px-4 py-3 hover:opacity-60 transition-none focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white';
  const closeClass =
    'min-h-[44px] min-w-[44px] flex items-center justify-center text-[16px] font-bold leading-none border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black active:opacity-60 transition-none focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white';

  return (
    <div
      role="presentation"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[rgba(0,0,0,0.4)]"
      onClick={(e: React.MouseEvent<HTMLDivElement>) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Delete Part ${part.number}`}
        className="w-full max-w-[480px] max-h-[80dvh] flex flex-col overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)] bg-white dark:bg-black border border-black dark:border-white text-black dark:text-white"
      >
        <div className="p-4 border-b border-black dark:border-white flex items-center justify-between gap-2">
          <h2 className="text-[16px] font-bold">Delete Part {part.number}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className={closeClass}>
            ×
          </button>
        </div>
        <div className="p-4 flex flex-col gap-3 overflow-y-auto">
          <p className="text-[15px] font-bold">
            Delete "{part.title.trim() || 'Untitled'}"?
          </p>
          <p className="text-[15px] opacity-60">
            {chapterCount > 0
              ? `${chapterCount} chapter${chapterCount === 1 ? '' : 's'} assigned to this part.`
              : 'No chapters are assigned to this part.'}
          </p>
        </div>
        <div className="p-4 border-t border-black dark:border-white flex flex-col gap-2">
          <button type="button" onClick={onKeep} className={primaryClass}>
            Keep chapters as standalone
          </button>
          {chapterCount > 0 ? (
            <button type="button" onClick={onDeleteAll} className={secondaryClass}>
              Delete all chapters in part
            </button>
          ) : null}
          <button type="button" onClick={onClose} className={secondaryClass}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};

// ─── ChaptersPanel ───────────────────────────────────────────────────────────

const ChaptersPanel: React.FC<{ onEnterSplitMode?: (chapterId: string) => void }> = ({
  onEnterSplitMode,
}) => {
  const state = useAppState();
  const dispatch = useAppDispatch();
  const [polishTarget, setPolishTarget] = useState<Chapter | null>(null);
  const [imageTarget, setImageTarget] = useState<Chapter | null>(null);
  const [narrativeTarget, setNarrativeTarget] = useState<Chapter | null>(null);
  const [editTarget, setEditTarget] = useState<{ chapter: Chapter; index: number; token: InlineImageToken } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BookPart | null>(null);
  const [sheetChapterId, setSheetChapterId] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [lastAction, setLastAction] = useState<{
    description: string;
    snapshot: Chapter[];
    rawTextSnapshot: string;
  } | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const highlightTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (highlightTimeout.current !== null) clearTimeout(highlightTimeout.current);
    };
  }, []);

  const chapters: Chapter[] = [...(state.chapters ?? [])].sort((a, b) => a.order - b.order);
  const chaptersRef = useRef(chapters);
  // Written in a layout effect so the ref only ever holds committed state —
  // a render-time write could leave it pointing at a discarded render's list.
  React.useLayoutEffect(() => {
    chaptersRef.current = chapters;
  }, [chapters]);
  const parts: BookPart[] = [...(state.parts ?? [])].sort((a, b) => a.order - b.order);
  const sequence = readingSequence(state);

  const captureAction = useCallback(
    (description: string) => {
      setLastAction({
        description,
        snapshot: cloneChapters(chapters),
        rawTextSnapshot: state.rawText,
      });
    },
    [chapters, state.rawText]
  );

  const flashRow = useCallback((id: string) => {
    if (highlightTimeout.current !== null) clearTimeout(highlightTimeout.current);
    setHighlightedId(id);
    highlightTimeout.current = setTimeout(() => {
      setHighlightedId(null);
      highlightTimeout.current = null;
    }, 150);
  }, []);

  const handleUndoAction = useCallback(() => {
    if (!lastAction) return;
    dispatch({ type: 'SET_CHAPTERS', payload: lastAction.snapshot });
    dispatch({ type: 'SET_RAW_TEXT', payload: lastAction.rawTextSnapshot });
    toast.success(`Undid ${lastAction.description}`);
    setLastAction(null);
  }, [lastAction, dispatch]);

  const handleMoveUp = useCallback(
    (id: string) => {
      const idx = chapters.findIndex((c) => c.id === id);
      if (idx <= 0) return;
      const moved = chapters[idx];
      if (!moved) return;
      captureAction(`Moved "${moved.title}" up`);
      const swapped = swapChapters(chapters, idx - 1, idx);
      dispatch({ type: 'REORDER_CHAPTERS', payload: { newOrder: swapped.map((c) => c.id) } });
      flashRow(moved.id);
    },
    [chapters, dispatch, captureAction, flashRow]
  );

  const handleMoveDown = useCallback(
    (id: string) => {
      const idx = chapters.findIndex((c) => c.id === id);
      if (idx < 0 || idx >= chapters.length - 1) return;
      const moved = chapters[idx];
      if (!moved) return;
      captureAction(`Moved "${moved.title}" down`);
      const swapped = swapChapters(chapters, idx, idx + 1);
      dispatch({ type: 'REORDER_CHAPTERS', payload: { newOrder: swapped.map((c) => c.id) } });
      flashRow(moved.id);
    },
    [chapters, dispatch, captureAction, flashRow]
  );

  const handleAddPart = useCallback(() => {
    dispatch({ type: 'ADD_PART', payload: { title: `Part ${parts.length + 1}` } });
  }, [parts.length, dispatch]);

  const handleUpdatePartTitle = useCallback(
    (id: string, title: string) => {
      dispatch({ type: 'UPDATE_PART', payload: { id, patch: { title } } });
    },
    [dispatch]
  );

  const handleUpdatePartSubtitle = useCallback(
    (id: string, subtitle: string) => {
      dispatch({ type: 'UPDATE_PART', payload: { id, patch: { subtitle } } });
    },
    [dispatch]
  );

  const handleMovePartUp = useCallback(
    (id: string) => {
      const idx = parts.findIndex((p) => p.id === id);
      if (idx <= 0) return;
      const ids = parts.map((p) => p.id);
      const tmp = ids[idx - 1];
      ids[idx - 1] = ids[idx] as string;
      ids[idx] = tmp as string;
      dispatch({ type: 'REORDER_PARTS', payload: { newOrder: ids } });
    },
    [parts, dispatch]
  );

  const handleMovePartDown = useCallback(
    (id: string) => {
      const idx = parts.findIndex((p) => p.id === id);
      if (idx < 0 || idx >= parts.length - 1) return;
      const ids = parts.map((p) => p.id);
      const tmp = ids[idx];
      ids[idx] = ids[idx + 1] as string;
      ids[idx + 1] = tmp as string;
      dispatch({ type: 'REORDER_PARTS', payload: { newOrder: ids } });
    },
    [parts, dispatch]
  );

  const handleAssignPart = useCallback(
    (chapterId: string, partId: string | null) => {
      dispatch({ type: 'ASSIGN_CHAPTER_PART', payload: { chapterId, partId } });
    },
    [dispatch]
  );

  const handleConfirmDeletePart = useCallback(
    (keep: boolean) => {
      if (!deleteTarget) return;
      const live = parts.find((p) => p.id === deleteTarget.id);
      if (!live) {
        setDeleteTarget(null);
        return;
      }
      dispatch({ type: 'DELETE_PART', payload: { id: live.id, deleteChapters: !keep } });
      toast.success(
        keep ? 'Deleted part, chapters kept as standalone' : 'Deleted part and its chapters',
      );
      setDeleteTarget(null);
    },
    [deleteTarget, parts, dispatch]
  );

  const handleToggleToc = useCallback(
    (id: string, includeInToc: boolean) => {
      dispatch({ type: 'UPDATE_CHAPTER', payload: { id, includeInToc } });
    },
    [dispatch]
  );

  const handleRename = useCallback(
    (id: string, title: string) => {
      // No-op when unchanged. Reads and serializes the live list because a
      // blur on removal calls the old fiber's onRename, whose closure holds
      // pre-rename chapters. Compared trimmed: headings cannot keep edge
      // whitespace through serialize → detect.
      const live = chaptersRef.current;
      const current = live.find((c) => c.id === id);
      if (!current || current.title.trim() === title.trim()) return;
      const updated = live.map((c) => (c.id === id ? { ...c, title } : c));
      dispatch({ type: 'UPDATE_CHAPTER', payload: { id, title } });
      dispatch({ type: 'SET_RAW_TEXT', payload: serializeChaptersToMarkdown(updated) });
    },
    [dispatch]
  );

  const handleInsertImage = useCallback(
    (chapter: Chapter, token: string) => {
      const live = chapters.find((c) => c.id === chapter.id);
      if (!live) {
        setImageTarget(null);
        return;
      }
      const newContent = appendImageTokenToChapter(live.content, token);
      const insertedId = parseInlineImageToken(token.trim())?.imageId;
      logger.info('MEDIA', 'Chapter image token appended', { chapterId: live.id, hasToken: insertedId !== undefined && extractInlineImageTokens(newContent).some((t) => t.imageId === insertedId) });
      const updated = chapters.map((c) => (c.id === live.id ? { ...c, content: newContent } : c));
      dispatch({ type: 'UPDATE_CHAPTER', payload: { id: live.id, content: newContent } });
      dispatch({ type: 'SET_RAW_TEXT', payload: serializeChaptersToMarkdown(updated) });
      setImageTarget(null);
    },
    [chapters, dispatch]
  );

  const handleInsertNarrative = useCallback(
    (chapter: Chapter, snippet: string) => {
      const live = chapters.find((c) => c.id === chapter.id);
      if (!live) {
        setNarrativeTarget(null);
        return;
      }
      const newContent = live.content.replace(/\s+$/, '') + snippet;
      const updated = chapters.map((c) => (c.id === live.id ? { ...c, content: newContent } : c));
      dispatch({ type: 'UPDATE_CHAPTER', payload: { id: live.id, content: newContent } });
      dispatch({ type: 'SET_RAW_TEXT', payload: serializeChaptersToMarkdown(updated) });
      setNarrativeTarget(null);
    },
    [chapters, dispatch]
  );

  const handleEpigraph = useCallback(
    (id: string, value: string) => {
      const current = chaptersRef.current;
      const live = current.find((c) => c.id === id);
      if (!live) return;
      if ((live.epigraph ?? '') === value) return;
      const updated = current.map((c) => (c.id === live.id ? { ...c, epigraph: value } : c));
      dispatch({ type: 'UPDATE_CHAPTER', payload: { id: live.id, epigraph: value } });
      dispatch({ type: 'SET_RAW_TEXT', payload: serializeChaptersToMarkdown(updated) });
    },
    [dispatch]
  );

  const handleEditImage = useCallback(
    (chapter: Chapter, index: number, token: InlineImageToken) => {
      setEditTarget({ chapter, index, token });
    },
    []
  );

  const handleRemoveImage = useCallback(
    async (target: { chapter: Chapter; index: number; token: InlineImageToken }, oldImageId: string): Promise<boolean> => {
      const ok = await removeChapterImageToken({
        state,
        dispatch,
        chapterId: target.chapter.id,
        index: target.index,
        token: target.token,
        oldImageId,
      });
      if (!ok) {
        toast.error('Could not remove that image — it may have changed. Try again.');
        return false;
      }
      setEditTarget(null);
      return true;
    },
    [state, dispatch],
  );

  const handleReplaceImage = useCallback(
    async (target: { chapter: Chapter; index: number; token: InlineImageToken }, newToken: string, oldImageId: string): Promise<boolean> => {
      const ok = await replaceChapterImageToken({
        state,
        dispatch,
        chapterId: target.chapter.id,
        index: target.index,
        token: target.token,
        newToken,
        oldImageId,
      });
      if (!ok) {
        toast.error('Could not replace that image — it may have changed. Try again.');
        return false;
      }
      setEditTarget(null);
      return true;
    },
    [state, dispatch]
  );

  const handleDelete = useCallback(
    (id: string) => {
      const target = chapters.find((c) => c.id === id);
      if (!target) return;
      captureAction(`Deleted "${target.title}"`);
      dispatch({ type: 'DELETE_CHAPTER', payload: { id } });
    },
    [chapters, dispatch, captureAction]
  );

  const handleMergeWithNext = useCallback(
    (id: string) => {
      const idx = chapters.findIndex((c) => c.id === id);
      if (idx < 0 || idx >= chapters.length - 1) return;
      const current = chapters[idx];
      const next = chapters[idx + 1];
      if (!current || !next) return;
      captureAction(`Merged "${current.title}" with next`);
      const mergedContent = current.content + '\n\n' + next.content;
      dispatch({
        type: 'UPDATE_CHAPTER',
        payload: { id: current.id, content: mergedContent },
      });
      dispatch({ type: 'DELETE_CHAPTER', payload: { id: next.id } });
    },
    [chapters, dispatch, captureAction]
  );

  const handleAddBreakAfter = useCallback(
    (id: string) => {
      const idx = chapters.findIndex((c) => c.id === id);
      const chapter = chapters[idx];
      if (!chapter) return;
      const newOrder = chapter.order + 0.5;
      const newChapter: Chapter = {
        id: crypto.randomUUID(),
        title: 'New Chapter',
        content: '',
        order: newOrder,
      };
      dispatch({ type: 'ADD_CHAPTER', payload: newChapter });
    },
    [chapters, dispatch]
  );

  const handlePolishTypography = useCallback(
    (id: string) => {
      const chapter = chapters.find((c) => c.id === id);
      if (!chapter) return;
      setPolishTarget(chapter);
    },
    [chapters]
  );

  const handleConfirmPolish = useCallback(() => {
    const chapter = polishTarget;
    if (!chapter) return;
    const { text, changes } = cleanTypographicText(chapter.content);
    dispatch({ type: 'UPDATE_CHAPTER', payload: { id: chapter.id, content: text } });
    toast.success(`Polished "${chapter.title}": ${changes} substitutions made.`);
    setPolishTarget(null);
  }, [polishTarget, dispatch]);

  const handleOpenEditor = useCallback(() => {
    dispatch({ type: 'SET_ACTIVE_PANEL', payload: { panel: 'manuscript' } });
  }, [dispatch]);

  const handleOpenSheet = useCallback((chapter: Chapter) => {
    setSheetChapterId(chapter.id);
  }, []);

  const totalWords = countBookWords(chapters);

  const handleNewChapterAtBottom = useCallback(() => {
    if (chapters.length === 0) {
      const newChapter: Chapter = {
        id: crypto.randomUUID(),
        title: 'New Chapter',
        content: '',
        order: 0,
      };
      dispatch({ type: 'ADD_CHAPTER', payload: newChapter });
      return;
    }
    const last = chapters[chapters.length - 1];
    if (!last) return;
    handleAddBreakAfter(last.id);
  }, [chapters, dispatch, handleAddBreakAfter]);

  return (
    <div className="flex flex-col h-full w-full max-w-[480px] mx-auto p-4 gap-4 bg-white dark:bg-black text-black dark:text-white">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[18px] font-bold text-black dark:text-white">Chapters</h2>
          <div className="flex items-center gap-2 relative">
            <span className="text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
              {chapters.length} chapter{chapters.length === 1 ? '' : 's'} · {totalWords.toLocaleString()} words
            </span>
            <button
              type="button"
              aria-label="Chapters help"
              onClick={() => setHelpOpen((v) => !v)}
              className="h-6 w-6 flex items-center justify-center text-[13px] font-bold border border-black dark:border-white hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
            >
              ?
            </button>
            {helpOpen && (
              <div
                role="dialog"
                aria-label="Chapters help"
                className="absolute right-0 top-full mt-1 z-40 w-[260px] border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white p-3 text-[13px]"
              >
                <p>
                  Chapters are auto-detected from your manuscript. Rename, reorder, merge, split, or delete
                  any of them.
                </p>
              </div>
            )}
          </div>
          {lastAction !== null && (
            <button
              onClick={handleUndoAction}
              className="min-h-[44px] px-2 text-[12px] font-bold border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black active:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
            >
              Undo: {lastAction.description}
            </button>
          )}
        </div>
      </div>

      {chapters.length === 0 && parts.length === 0 ? (
        <div className="flex-1 flex items-center justify-center border border-black dark:border-white bg-white dark:bg-black p-4 text-[14px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)] text-center">
          No chapters yet. Paste or upload your manuscript in the Write tab.
        </div>
      ) : (
        <div className="flex flex-col gap-2 overflow-y-auto flex-1">
          {sequence
            .filter((item) => item.kind === 'part' || item.kind === 'chapter')
            .map((item) =>
              item.kind === 'part' ? (
                <PartDividerCard
                  key={item.part.id}
                  part={item.part}
                  isFirst={parts.findIndex((p) => p.id === item.part.id) === 0}
                  isLast={parts.findIndex((p) => p.id === item.part.id) === parts.length - 1}
                  chapterCount={sequence.filter((s) => s.kind === 'chapter' && s.effectivePart?.id === item.part.id).length}
                  onRename={handleUpdatePartTitle}
                  onEditSubtitle={handleUpdatePartSubtitle}
                  onMoveUp={handleMovePartUp}
                  onMoveDown={handleMovePartDown}
                  onDeleteRequest={setDeleteTarget}
                />
              ) : (
                <ChapterRow
                  key={item.chapter.id}
                  chapter={item.chapter}
                  index={chapters.findIndex((c) => c.id === item.chapter.id)}
                  isFirst={chapters.findIndex((c) => c.id === item.chapter.id) === 0}
                  isLast={chapters.findIndex((c) => c.id === item.chapter.id) === chapters.length - 1}
                  parts={parts}
                  onAssignPart={handleAssignPart}
                  onToggleToc={handleToggleToc}
                  onRename={handleRename}
                  onEpigraph={handleEpigraph}
                  onDelete={handleDelete}
                  onMergeWithNext={handleMergeWithNext}
                  onAddBreakAfter={handleAddBreakAfter}
                  onPolishTypography={handlePolishTypography}
                  onInsertImageRequest={setImageTarget}
                  onInsertNarrativeRequest={setNarrativeTarget}
                  onEditImageRequest={handleEditImage}
                  onEditChapter={handleOpenSheet}
                  onOpenEditor={handleOpenEditor}
                  effectivePart={item.effectivePart ?? null}
                  highlighted={item.chapter.id === highlightedId}
                />
              ),
            )}
        </div>
      )}

      <button
        type="button"
        onClick={handleNewChapterAtBottom}
        className="h-9 px-3 text-[13px] font-bold border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
      >
        + New chapter
      </button>

      {sheetChapterId !== null && (
        <ChapterSheet
          chapterId={sheetChapterId}
          chapters={chapters}
          parts={parts}
          onClose={() => {
            setSheetChapterId(null);
          }}
          onRename={handleRename}
          onAssignPart={handleAssignPart}
          onAddPart={handleAddPart}
          onToggleToc={handleToggleToc}
          onEpigraph={handleEpigraph}
          onPolishTypography={handlePolishTypography}
          onSplitRequest={(chapter) => {
            // Step 8/9: the sheet's Split chapter… enters split mode in the
            // editor (App owns splitMode state).
            if (onEnterSplitMode) onEnterSplitMode(chapter.id);
          }}
          onMergeWithNext={handleMergeWithNext}
          onMoveUp={handleMoveUp}
          onMoveDown={handleMoveDown}
          isFirst={chapters.findIndex((c) => c.id === sheetChapterId) === 0}
          isLast={chapters.findIndex((c) => c.id === sheetChapterId) === chapters.length - 1}
          onDelete={handleDelete}
        />
      )}

      {imageTarget !== null && (
        <InsertImageModal
          chapterTitle={imageTarget.title}
          onClose={() => setImageTarget(null)}
          onInsert={(token) => handleInsertImage(imageTarget, token)}
        />
      )}
      {narrativeTarget !== null && (
        <InsertNarrativeModal
          chapterTitle={narrativeTarget.title}
          onClose={() => setNarrativeTarget(null)}
          onInsert={(snippet) => handleInsertNarrative(narrativeTarget, snippet)}
        />
      )}
      {editTarget !== null && (
        <InsertImageModal
          chapterTitle={editTarget.chapter.title}
          onClose={() => setEditTarget(null)}
          onInsert={() => {}}
          existing={{ token: editTarget.token, index: editTarget.index }}
          onReplace={(newToken, oldImageId) => handleReplaceImage(editTarget, newToken, oldImageId)}
          onRemove={(oldImageId) => handleRemoveImage(editTarget, oldImageId)}
        />
      )}

      {polishTarget !== null && (
        <PolishConfirmModal
          chapterTitle={polishTarget.title}
          onConfirm={handleConfirmPolish}
          onCancel={() => setPolishTarget(null)}
        />
      )}
      {deleteTarget !== null && (
        <DeletePartModal
          part={deleteTarget}
          chapterCount={chapters.filter((c) => c.partId === deleteTarget.id).length}
          onKeep={() => handleConfirmDeletePart(true)}
          onDeleteAll={() => handleConfirmDeletePart(false)}
          onClose={() => setDeleteTarget(null)}
        />
      )}
    </div>
  );
};

export default ChaptersPanel;