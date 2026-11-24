import React, { useState, useCallback, useEffect, useRef } from 'react';
import { hapticAction, hapticTap } from '../haptics';
import { useAppState, useAppDispatch } from '../store';
import type { Chapter } from '../types';
import { toast } from 'sonner';
import { cleanTypographicText } from '../typographyCleaner';
import { serializeChaptersToMarkdown } from '../chapterFormat';
import PolishConfirmModal from '../components/PolishConfirmModal';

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
  onDelete: (id: string) => void;
  onMergeWithNext: (id: string) => void;
  onAddBreakAfter: (id: string) => void;
  onPolishTypography: (id: string) => void;
  onSplitRequest: (chapter: Chapter) => void;
  highlighted: boolean;
}

const ChapterRow: React.FC<ChapterRowProps> = ({
  chapter,
  index,
  isFirst,
  isLast,
  onMoveUp,
  onMoveDown,
  onToggleToc,
  onRename,
  onDelete,
  onMergeWithNext,
  onAddBreakAfter,
  onPolishTypography,
  onSplitRequest,
  highlighted,
}) => {
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState(chapter.title);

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
        (highlighted ? ' border-2 bg-black text-white dark:bg-white dark:text-black' : '')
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
        <div className="flex flex-wrap items-center gap-1">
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

      {chapters.length === 0 ? (
        <div className="flex-1 flex items-center justify-center border border-black dark:border-white bg-white dark:bg-black p-4 text-[14px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)] text-center">
          No chapters yet. Paste or upload your manuscript in the Manuscript tab.
        </div>
      ) : (
        <div className="flex flex-col gap-2 overflow-y-auto flex-1">
          {chapters.map((chapter, idx) => (
            <ChapterRow
              key={chapter.id}
              chapter={chapter}
              index={idx}
              isFirst={idx === 0}
              isLast={idx === chapters.length - 1}
              onMoveUp={handleMoveUp}
              onMoveDown={handleMoveDown}
              onToggleToc={handleToggleToc}
              onRename={handleRename}
              onDelete={handleDelete}
              onMergeWithNext={handleMergeWithNext}
              onAddBreakAfter={handleAddBreakAfter}
              onPolishTypography={handlePolishTypography}
              onSplitRequest={setSplitTarget}
              highlighted={chapter.id === highlightedId}
            />
          ))}
        </div>
      )}

      {splitTarget !== null && (
        <SplitModal
          chapter={splitTarget}
          onClose={() => setSplitTarget(null)}
          onSplit={handleSplit}
        />
      )}

      {polishTarget !== null && (
        <PolishConfirmModal
          chapterTitle={polishTarget.title}
          onConfirm={handleConfirmPolish}
          onCancel={() => setPolishTarget(null)}
        />
      )}
    </div>
  );
};

export default ChaptersPanel;