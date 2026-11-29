import React, { useState, useCallback, useEffect, useRef } from 'react';
import { hapticAction, hapticTap } from '../haptics';
import { useAppState, useAppDispatch } from '../store';
import type { Chapter, BookPart, InlineImageToken } from '../types';
import { toast } from 'sonner';
import { readingSequence } from '../frontMatter';
import { cleanTypographicText } from '../typographyCleaner';
import { serializeChaptersToMarkdown } from '../chapterFormat';
import { extractInlineImageTokens, appendImageTokenToChapter, parseInlineImageToken } from '../markdownInline';
import { getImageUrl } from '../imageStorage';
import { logger } from '../logger';
import PolishConfirmModal from '../components/PolishConfirmModal';
import InsertImageModal from '../components/InsertImageModal';
import { InsertNarrativeModal } from '../components/InsertNarrativeModal';
import { replaceChapterImageToken, removeChapterImageToken } from '../imageEdit';
import { joinEpigraph, splitEpigraph } from '../narrativeInsert';

function wordCount(text: string): number {
  if (!text.trim()) return 0;
  return text.trim().split(/\s+/).length;
}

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

interface SplitModalProps {
  chapter: Chapter;
  onClose: () => void;
  onSplit: (chapterId: string, offset: number, newTitle: string) => void;
}

const SplitModal: React.FC<SplitModalProps> = ({ chapter, onClose, onSplit }) => {
  const [offset, setOffset] = useState<number>(0);
  const [newTitle, setNewTitle] = useState('');

  const handleTextClick = useCallback(
    (e: React.MouseEvent<HTMLTextAreaElement>) => {
      const target = e.target as HTMLTextAreaElement;
      setOffset(target.selectionStart ?? 0);
    },
    []
  );

  const wordsBefore = wordCount(chapter.content.slice(0, offset));

  const handleConfirm = () => {
    if (offset <= 0 || offset >= chapter.content.length) {
      alert('Please click inside the text to choose a split point.');
      return;
    }
    void hapticAction();
    onSplit(chapter.id, offset, newTitle.trim() || 'New Chapter');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[rgba(0,0,0,0.4)]">
      <div className="w-full max-w-[480px] max-h-[80vh] flex flex-col bg-white dark:bg-black border border-black dark:border-white text-black dark:text-white">
        <div className="p-4 border-b border-black dark:border-white flex flex-col gap-3">
          <div className="flex items-start justify-between gap-3">
            <h3 className="text-[16px] font-bold text-black dark:text-white">Split chapter</h3>
            <button
              onClick={onClose}
              className="shrink-0 w-10 h-10 border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white text-[18px] font-bold leading-none hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
              aria-label="Close"
            >
              &times;
            </button>
          </div>
          <p className="text-[15px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">Title: {chapter.title}</p>
        </div>

        <div className="p-4 flex flex-col gap-3 overflow-hidden flex-1">
          <p className="text-[15px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
            Click in the text below to choose where to split. The split will occur at the selected
            position.
          </p>
          <textarea
            className="flex-1 w-full border border-black dark:border-white rounded-none bg-white dark:bg-black text-black dark:text-white p-4 text-[15px] font-mono resize-none overflow-y-auto focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
            value={chapter.content}
            readOnly
            onClick={handleTextClick}
            style={{ minHeight: '200px' }}
          />
          <div className="flex flex-col gap-1">
            <p className="text-[15px] text-black dark:text-white">
              Split word: <span className="font-bold">{wordsBefore.toLocaleString()}</span>
            </p>
            <p className="text-[15px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">Character: {offset}</p>
          </div>
          <div className="flex flex-col gap-2">
            <label className="text-[15px] font-bold text-black dark:text-white" htmlFor="split-title">
              Title for new chapter
            </label>
            <input
              id="split-title"
              type="text"
              className="w-full border border-black dark:border-white rounded-none bg-white dark:bg-black text-black dark:text-white p-4 text-[15px] focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
              placeholder="New Chapter"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
            />
          </div>
        </div>

        <div className="p-4 border-t border-black dark:border-white flex flex-col gap-2">
          <button
            onClick={handleConfirm}
            className="w-full border border-black dark:border-white bg-black dark:bg-white text-white dark:text-black text-[15px] font-bold px-4 py-3 hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
          >
            Split at word {wordsBefore.toLocaleString()}
          </button>
          <button
            onClick={onClose}
            className="w-full border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white text-[15px] font-bold px-4 py-3 hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};

// ─── Chapter Row ─────────────────────────────────────────────────────────────

interface ChapterRowProps {
  chapter: Chapter;
  index: number;
  isFirst: boolean;
  isLast: boolean;
  onMoveUp: (id: string) => void;
  onMoveDown: (id: string) => void;
  onToggleToc: (id: string, include: boolean) => void;
  onRename: (id: string, title: string) => void;
  onEpigraph: (id: string, value: string) => void;
  onDelete: (id: string) => void;
  onMergeWithNext: (id: string) => void;
  onAddBreakAfter: (id: string) => void;
  onPolishTypography: (id: string) => void;
  onSplitRequest: (chapter: Chapter) => void;
  onInsertImageRequest: (chapter: Chapter) => void;
  onInsertNarrativeRequest: (chapter: Chapter) => void;
  onEditImageRequest: (chapter: Chapter, index: number, token: InlineImageToken) => void;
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
              onClick={() => onEditImage?.(i, token)}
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
            onClick={() => onEditImage?.(i, token)}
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
  onMoveUp,
  onMoveDown,
  onToggleToc,
  onRename,
  onEpigraph,
  onDelete,
  onMergeWithNext,
  onAddBreakAfter,
  onPolishTypography,
  onSplitRequest,
  onInsertImageRequest, onInsertNarrativeRequest, onEditImageRequest,
  parts,
  onAssignPart,
  effectivePart,
  highlighted,
}) => {
  const imageTokens = extractInlineImageTokens(chapter.content);
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState(chapter.title);

  // ── Opening quote (epigraph) ───────────────────────────────────────────────
  const [quote, setQuote] = useState<string>(
    () => splitEpigraph(chapter.epigraph ?? '').quote
  );
  const [attribution, setAttribution] = useState<string>(
    () => splitEpigraph(chapter.epigraph ?? '').attribution
  );
  const [epigraphSaved, setEpigraphSaved] = useState(false);
  const saveTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const tickTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingEpigraphRef = React.useRef<{ id: string; quote: string; attribution: string } | null>(null);
  const savedEpigraphText = (chapter.epigraph ?? '').trim();

  const flushPendingEpigraph = () => {
    const pending = pendingEpigraphRef.current;
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    if (pending) {
      pendingEpigraphRef.current = null;
      onEpigraph(pending.id, joinEpigraph(pending.quote, pending.attribution));
    }
  };

  React.useEffect(() => {
    // Flush any pending save for the previous chapter first: switching rows
    // within the debounce window would otherwise let the next keystroke
    // overwrite the pending ref and lose the previous chapter's quote.
    flushPendingEpigraph();
    const parsed = splitEpigraph(chapter.epigraph ?? '');
    setQuote(parsed.quote);
    setAttribution(parsed.attribution);
  }, [chapter.id]);

  React.useEffect(() => {
    if (saveTimer.current !== null) return;
    if (joinEpigraph(quote, attribution) === chapter.epigraph) return;
    const parsed = splitEpigraph(chapter.epigraph ?? '');
    setQuote(parsed.quote);
    setAttribution(parsed.attribution);
  }, [chapter.epigraph]);

  React.useEffect(
    () => () => {
      flushPendingEpigraph();
      if (tickTimer.current) clearTimeout(tickTimer.current);
    },
    []
  );

  const scheduleEpigraphSave = (nextQuote: string, nextAttribution: string) => {
    pendingEpigraphRef.current = { id: chapter.id, quote: nextQuote, attribution: nextAttribution };
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null;
      pendingEpigraphRef.current = null;
      onEpigraph(chapter.id, joinEpigraph(nextQuote, nextAttribution));
      setEpigraphSaved(true);
      if (tickTimer.current) clearTimeout(tickTimer.current);
      tickTimer.current = setTimeout(() => setEpigraphSaved(false), 2000);
    }, 300);
  };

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

  const handleDeleteClick = () => {
    if (window.confirm(`Delete chapter "${chapter.title}"? This cannot be undone.`)) {
      onDelete(chapter.id);
    }
  };

  const wc = wordCount(chapter.content);
  const readingMinutes = Math.max(1, Math.ceil(wc / 250));

  return (
    <div
      data-testid={`chapter-row-${chapter.id}`}
      className={
        'border border-black dark:border-white bg-white dark:bg-black p-3 flex flex-col gap-2 text-black dark:text-white transition-none' +
        (highlighted ? ' border-2 bg-black text-white dark:bg-white dark:text-black' : '') +
        (effectivePart ? ' ml-4' : '')
      }
    >
      {/* Header row: index · title / inline edit · reorder */}
      <div className="flex items-center gap-2 min-w-0">
        <span className="text-[12px] font-mono font-bold text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
          #{index + 1}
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
            className="truncate text-[15px] font-bold text-left flex-1 min-w-0 h-8 px-2 border border-black dark:border-white rounded-none bg-white dark:bg-black text-black dark:text-white focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
          />
        ) : (
          <button
            onClick={() => {
              setEditTitle(chapter.title);
              setEditing(true);
            }}
            className="truncate text-[15px] font-bold text-left flex-1 min-w-0 text-black dark:text-white hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
            title="Click to rename"
          >
            {chapter.title}
          </button>
        )}
        <div className="flex items-center border border-black dark:border-white shrink-0">
          <button
            disabled={isFirst}
            onClick={() => { void hapticTap(); onMoveUp(chapter.id); }}
            className="w-8 h-8 flex items-center justify-center font-bold border-r border-black dark:border-white hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-inherit disabled:cursor-not-allowed focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
            title="Move up"
            aria-label={`Move ${chapter.title} up`}
          >
            ↑
          </button>
          <button
            disabled={isLast}
            onClick={() => { void hapticTap(); onMoveDown(chapter.id); }}
            className="w-8 h-8 flex items-center justify-center font-bold hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-inherit disabled:cursor-not-allowed focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
            title="Move down"
            aria-label={`Move ${chapter.title} down`}
          >
            ↓
          </button>
        </div>
      </div>

      {/* Metadata & action strip */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="text-[12px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)] font-mono">
          {wc.toLocaleString()} words · {readingMinutes} min
        </span>

        <label className="flex items-center gap-1.5 text-[12px] text-black dark:text-white">
          <input
            type="checkbox"
            checked={chapter.includeInToc !== false}
            onChange={(e) => onToggleToc(chapter.id, e.target.checked)}
            className="h-4 w-4 rounded-none border border-black dark:border-white accent-black dark:accent-white"
          />
          <span>Include in table of contents</span>
        </label>
        <label className="flex items-center gap-1.5 text-[12px] text-black dark:text-white">
          <span className="font-mono">Part:</span>
          <select
            value={chapter.partId ?? ''}
            onChange={(e) => onAssignPart(chapter.id, e.target.value === '' ? null : e.target.value)}
            aria-label={`Part for ${chapter.title}`}
            className="h-7 px-1 text-[12px] font-bold border border-black dark:border-white rounded-none bg-white dark:bg-black text-black dark:text-white focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
          >
            <option value="">[No Part]</option>
            {parts.map((p) => (
              <option key={p.id} value={p.id}>
                Part {p.number}: {p.title.trim() || 'Untitled'}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap items-center gap-1">
          {effectivePart && (
            <div className="text-[12px] font-bold text-black dark:text-white px-2 py-1 border border-black dark:border-white bg-[rgba(0,0,0,0.05)] dark:bg-[rgba(255,255,255,0.05)]">
              Part {effectivePart.number}
            </div>
          )}
          <button
            onClick={() => { void hapticAction(); onPolishTypography(chapter.id); }}
            className="h-7 px-2 text-[12px] font-bold border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
            title="Polish chapter typography"
          >
            Polish
          </button>
          <button
            onClick={() => onSplitRequest(chapter)}
            className="h-7 px-2 text-[12px] font-bold border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
          >
            Split
          </button>
          <button
            onClick={() => onInsertImageRequest(chapter)}
            className="h-7 px-2 text-[12px] font-bold border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
          >
            [+ IMAGE]
          </button>
          <button
            onClick={() => onInsertNarrativeRequest(chapter)}
            className="h-7 px-2 text-[12px] font-bold border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
          >
            [+ ELEMENT]
          </button>
          <button
            onClick={handleDeleteClick}
            className="h-7 px-2 text-[12px] font-bold border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
          >
            Delete
          </button>
          <button
            onClick={() => {
              setEditTitle(chapter.title);
              setEditing(true);
            }}
            className="h-7 px-2 text-[12px] font-bold border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
          >
            Rename
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <button
            disabled={isLast}
            onClick={() => onMergeWithNext(chapter.id)}
            className="h-7 px-2 text-[12px] font-bold border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-inherit disabled:cursor-not-allowed focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
            title="Merge with next chapter"
          >
            Merge next
          </button>
          <button
            onClick={() => onAddBreakAfter(chapter.id)}
            className="h-7 px-2 text-[12px] font-bold border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
            title="Add break after"
          >
            Add break
          </button>
        </div>
        {imageTokens.length > 0 && (
          <ChapterImageThumbnails
            tokens={imageTokens}
            onEditImage={(index, token) => onEditImageRequest(chapter, index, token)}
          />
        )}
      </div>

      <div className="mt-3 border-t border-dashed border-gray-300 pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={quote}
            aria-label="Opening quote"
            placeholder="Opening quote (optional)"
            className="min-w-0 flex-1 rounded border border-gray-300 px-2 py-1 text-sm"
            onChange={(e) => {
              const next = e.target.value;
              setQuote(next);
              scheduleEpigraphSave(next, attribution);
            }}
            onBlur={() => flushPendingEpigraph()}
          />
          <input
            type="text"
            value={attribution}
            aria-label="Author / source"
            placeholder="Author / source (optional)"
            className="min-w-0 flex-1 rounded border border-gray-300 px-2 py-1 text-sm"
            onChange={(e) => {
              const next = e.target.value;
              setAttribution(next);
              scheduleEpigraphSave(quote, next);
            }}
            onBlur={() => flushPendingEpigraph()}
          />
          {epigraphSaved && (
            <span className="text-xs text-green-600" role="status">
              Saved ✓
            </span>
          )}
        </div>
        {savedEpigraphText ? (
          <p className="mt-2 text-center text-sm italic text-gray-600">{savedEpigraphText}</p>
        ) : (
          <p className="mt-2 text-center text-sm text-gray-400">No opening quote set.</p>
        )}
      </div>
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
    'h-7 px-2 text-[12px] font-bold border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white transition-none disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-inherit disabled:cursor-not-allowed';

  const inputClass =
    'h-8 px-2 border border-black dark:border-white rounded-none bg-white dark:bg-black text-black dark:text-white text-[15px] font-bold transition-none focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white';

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
    'h-7 w-7 text-[16px] font-bold leading-none border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black transition-none focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white';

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
        className="w-full max-w-[480px] max-h-[80vh] flex flex-col bg-white dark:bg-black border border-black dark:border-white text-black dark:text-white"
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

const ChaptersPanel: React.FC = () => {
  const state = useAppState();
  const dispatch = useAppDispatch();
  const [splitTarget, setSplitTarget] = useState<Chapter | null>(null);
  const [polishTarget, setPolishTarget] = useState<Chapter | null>(null);
  const [imageTarget, setImageTarget] = useState<Chapter | null>(null);
  const [narrativeTarget, setNarrativeTarget] = useState<Chapter | null>(null);
  const [editTarget, setEditTarget] = useState<{ chapter: Chapter; index: number; token: InlineImageToken } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BookPart | null>(null);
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
      const updated = chapters.map((c) => (c.id === id ? { ...c, title } : c));
      dispatch({ type: 'UPDATE_CHAPTER', payload: { id, title } });
      dispatch({ type: 'SET_RAW_TEXT', payload: serializeChaptersToMarkdown(updated) });
    },
    [chapters, dispatch]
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

  const handleSplit = useCallback(
    (chapterId: string, offset: number, newTitle: string) => {
      const chapter = chapters.find((c) => c.id === chapterId);
      if (!chapter) return;
      captureAction(`Split "${chapter.title}"`);
      const beforeContent = chapter.content.slice(0, offset).trimEnd();
      const afterContent = chapter.content.slice(offset).trimStart();

      dispatch({
        type: 'UPDATE_CHAPTER',
        payload: { id: chapter.id, content: beforeContent },
      });

      const newChapter: Chapter = {
        id: crypto.randomUUID(),
        title: newTitle,
        content: afterContent,
        order: chapter.order + 0.5,
      };
      dispatch({ type: 'ADD_CHAPTER', payload: newChapter });
    },
    [chapters, dispatch, captureAction]
  );

  return (
    <div className="flex flex-col h-full w-full max-w-[480px] mx-auto p-4 gap-4 bg-white dark:bg-black text-black dark:text-white">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[22px] font-black tracking-tight leading-none uppercase text-black dark:text-white">Chapters</h2>
          <button
            onClick={handleAddPart}
            className="h-7 px-2 text-[12px] font-bold border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
          >
            [+ ADD PART]
          </button>
          {lastAction !== null && (
            <button
              onClick={handleUndoAction}
              className="h-7 px-2 text-[12px] font-bold border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
            >
              Undo: {lastAction.description}
            </button>
          )}
        </div>
        <p className="text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
          Chapters are auto-detected from your manuscript. Rename, reorder, merge, split, or delete
          any of them.
        </p>
        <p className="text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">Chapters: {chapters.length}</p>
      </div>

      {chapters.length === 0 && parts.length === 0 ? (
        <div className="flex-1 flex items-center justify-center border border-black dark:border-white bg-white dark:bg-black p-4 text-[14px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)] text-center">
          No chapters yet. Paste or upload your manuscript in the Text Editor tab.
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
                  onMoveUp={handleMoveUp}
                  onMoveDown={handleMoveDown}
                  onToggleToc={handleToggleToc}
                  onRename={handleRename}
                  onEpigraph={handleEpigraph}
                  onDelete={handleDelete}
                  onMergeWithNext={handleMergeWithNext}
                  onAddBreakAfter={handleAddBreakAfter}
                  onPolishTypography={handlePolishTypography}
                  onSplitRequest={setSplitTarget}
                  onInsertImageRequest={setImageTarget}
                  onInsertNarrativeRequest={setNarrativeTarget}
                  onEditImageRequest={handleEditImage}
                  effectivePart={item.effectivePart ?? null}
                  highlighted={item.chapter.id === highlightedId}
                />
              ),
            )}
        </div>
      )}

      {splitTarget !== null && (
        <SplitModal
          chapter={splitTarget}
          onClose={() => setSplitTarget(null)}
          onSplit={handleSplit}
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