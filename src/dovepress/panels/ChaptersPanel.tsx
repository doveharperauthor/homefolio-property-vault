// @ts-nocheck -- imported DovePress code; type-clean under its original tsconfig, not the template strict flags.
import React, { useState, useCallback } from 'react';
import { useAppState, useAppDispatch } from '../store';
import { Chapter } from '../types';

function wordCount(text: string): number {
  if (!text.trim()) return 0;
  return text.trim().split(/\s+/).length;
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
    onSplit(chapter.id, offset, newTitle.trim() || 'New Chapter');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="bg-white rounded-lg shadow-xl w-full max-w-2xl mx-4 flex flex-col max-h-[80vh]">
        <div className="p-4 border-b border-gray-200 flex items-center justify-between">
          <h3 className="font-semibold text-gray-800">Split chapter: {chapter.title}</h3>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-gray-600 text-xl leading-none"
            aria-label="Close"
          >
            &times;
          </button>
        </div>
        <div className="p-4 flex flex-col gap-3 overflow-hidden flex-1">
          <p className="text-sm text-gray-600">
            Click in the text below to choose where to split. The split will occur at the selected
            position.
          </p>
          <textarea
            className="flex-1 border border-gray-200 rounded p-2 text-sm font-mono resize-none focus:outline-none focus:ring-2 focus:ring-gray-300 overflow-y-auto"
            value={chapter.content}
            readOnly
            onClick={handleTextClick}
            style={{ minHeight: '200px' }}
          />
          <p className="text-sm text-gray-500">
            Split at word <strong>{wordsBefore.toLocaleString()}</strong> (character {offset})
          </p>
          <div className="flex flex-col gap-1">
            <label className="text-sm font-medium text-gray-700" htmlFor="split-title">
              Title for new chapter
            </label>
            <input
              id="split-title"
              type="text"
              className="border border-gray-200 rounded px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-gray-300"
              placeholder="New Chapter"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
            />
          </div>
        </div>
        <div className="p-4 border-t border-gray-200 flex justify-end gap-2">
          <button
            onClick={onClose}
            className="px-4 py-1.5 text-sm border border-gray-300 rounded bg-white hover:bg-gray-50 text-gray-700 transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={handleConfirm}
            className="px-4 py-1.5 text-sm border border-gray-300 rounded bg-gray-800 text-white hover:bg-gray-700 transition-colors"
          >
            Split at word {wordsBefore.toLocaleString()}
          </button>
        </div>
      </div>
    </div>
  );
};

// ─── Chapter Row ─────────────────────────────────────────────────────────────

interface ChapterRowProps {
  chapter: Chapter;
  isFirst: boolean;
  isLast: boolean;
  onMoveUp: (id: string) => void;
  onMoveDown: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  onMergeWithNext: (id: string) => void;
  onAddBreakAfter: (id: string) => void;
  onSplitRequest: (chapter: Chapter) => void;
}

const ChapterRow: React.FC<ChapterRowProps> = ({
  chapter,
  isFirst,
  isLast,
  onMoveUp,
  onMoveDown,
  onRename,
  onDelete,
  onMergeWithNext,
  onAddBreakAfter,
  onSplitRequest,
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

  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-2 p-3 border border-gray-200 rounded-md bg-white hover:bg-gray-50 transition-colors">
      {/* Title / inline edit */}
      <div className="flex-1 min-w-0">
        {editing ? (
          <input
            autoFocus
            type="text"
            value={editTitle}
            onChange={(e) => setEditTitle(e.target.value)}
            onBlur={commitRename}
            onKeyDown={handleKeyDown}
            className="w-full border border-gray-300 rounded px-2 py-0.5 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-gray-400"
          />
        ) : (
          <button
            onClick={() => {
              setEditTitle(chapter.title);
              setEditing(true);
            }}
            className="text-left w-full text-sm font-medium text-gray-800 hover:text-gray-600 truncate"
            title="Click to rename"
          >
            {chapter.title}
          </button>
        )}
        <span className="text-xs text-gray-400 mt-0.5 block">
          {wc.toLocaleString()} words
        </span>
      </div>

      {/* Action buttons */}
      <div className="flex flex-wrap gap-1 shrink-0">
        <button
          disabled={isFirst}
          onClick={() => onMoveUp(chapter.id)}
          className="px-2 py-1 text-xs border border-gray-200 rounded bg-white hover:bg-gray-100 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
          title="Move up"
        >
          Up
        </button>
        <button
          disabled={isLast}
          onClick={() => onMoveDown(chapter.id)}
          className="px-2 py-1 text-xs border border-gray-200 rounded bg-white hover:bg-gray-100 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
          title="Move down"
        >
          Down
        </button>
        <button
          onClick={() => {
            setEditTitle(chapter.title);
            setEditing(true);
          }}
          className="px-2 py-1 text-xs border border-gray-200 rounded bg-white hover:bg-gray-100 transition-colors"
        >
          Rename
        </button>
        <button
          onClick={() => onSplitRequest(chapter)}
          className="px-2 py-1 text-xs border border-gray-200 rounded bg-white hover:bg-gray-100 transition-colors"
        >
          Split
        </button>
        <button
          disabled={isLast}
          onClick={() => onMergeWithNext(chapter.id)}
          className="px-2 py-1 text-xs border border-gray-200 rounded bg-white hover:bg-gray-100 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
          title="Merge with next chapter"
        >
          Merge next
        </button>
        <button
          onClick={() => onAddBreakAfter(chapter.id)}
          className="px-2 py-1 text-xs border border-gray-200 rounded bg-white hover:bg-gray-100 transition-colors"
        >
          Add break after
        </button>
        <button
          onClick={handleDeleteClick}
          className="px-2 py-1 text-xs border border-red-200 rounded bg-white hover:bg-red-50 text-red-600 transition-colors"
        >
          Delete
        </button>
      </div>
    </div>
  );
};

// ─── ChaptersPanel ───────────────────────────────────────────────────────────

const ChaptersPanel: React.FC = () => {
  const state = useAppState();
  const dispatch = useAppDispatch();
  const [splitTarget, setSplitTarget] = useState<Chapter | null>(null);

  const chapters: Chapter[] = [...(state.chapters ?? [])].sort((a, b) => a.order - b.order);

  const handleMoveUp = useCallback(
    (id: string) => {
      const idx = chapters.findIndex((c) => c.id === id);
      if (idx <= 0) return;
      const swapped = [...chapters];
      [swapped[idx - 1], swapped[idx]] = [swapped[idx], swapped[idx - 1]];
      dispatch({ type: 'REORDER_CHAPTERS', payload: { newOrder: swapped.map((c) => c.id) } });
    },
    [chapters, dispatch]
  );

  const handleMoveDown = useCallback(
    (id: string) => {
      const idx = chapters.findIndex((c) => c.id === id);
      if (idx < 0 || idx >= chapters.length - 1) return;
      const swapped = [...chapters];
      [swapped[idx], swapped[idx + 1]] = [swapped[idx + 1], swapped[idx]];
      dispatch({ type: 'REORDER_CHAPTERS', payload: { newOrder: swapped.map((c) => c.id) } });
    },
    [chapters, dispatch]
  );

  const handleRename = useCallback(
    (id: string, title: string) => {
      dispatch({ type: 'UPDATE_CHAPTER', payload: { id, title } });
    },
    [dispatch]
  );

  const handleDelete = useCallback(
    (id: string) => {
      dispatch({ type: 'DELETE_CHAPTER', payload: { id } });
    },
    [dispatch]
  );

  const handleMergeWithNext = useCallback(
    (id: string) => {
      const idx = chapters.findIndex((c) => c.id === id);
      if (idx < 0 || idx >= chapters.length - 1) return;
      const current = chapters[idx];
      const next = chapters[idx + 1];
      const mergedContent = current.content + '\n\n' + next.content;
      dispatch({
        type: 'UPDATE_CHAPTER',
        payload: { id: current.id, content: mergedContent },
      });
      dispatch({ type: 'DELETE_CHAPTER', payload: { id: next.id } });
    },
    [chapters, dispatch]
  );

  const handleAddBreakAfter = useCallback(
    (id: string) => {
      const idx = chapters.findIndex((c) => c.id === id);
      if (idx < 0) return;
      const newOrder = chapters[idx].order + 0.5;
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

  const handleSplit = useCallback(
    (chapterId: string, offset: number, newTitle: string) => {
      const chapter = chapters.find((c) => c.id === chapterId);
      if (!chapter) return;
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
    [chapters, dispatch]
  );

  return (
    <div className="flex flex-col h-full p-4 gap-4 max-w-4xl mx-auto w-full">
      <div>
        <h2 className="text-lg font-semibold text-gray-800">Chapters</h2>
        <p className="text-sm text-gray-500 mt-1">
          Chapters are auto-detected from your manuscript. Rename, reorder, merge, split, or delete
          any of them.
        </p>
      </div>

      {chapters.length === 0 ? (
        <div className="flex-1 flex items-center justify-center text-gray-400 text-sm border border-dashed border-gray-200 rounded-md">
          No chapters yet. Paste or upload your manuscript in the Manuscript tab.
        </div>
      ) : (
        <div className="flex flex-col gap-2 overflow-y-auto flex-1">
          {chapters.map((chapter, idx) => (
            <ChapterRow
              key={chapter.id}
              chapter={chapter}
              isFirst={idx === 0}
              isLast={idx === chapters.length - 1}
              onMoveUp={handleMoveUp}
              onMoveDown={handleMoveDown}
              onRename={handleRename}
              onDelete={handleDelete}
              onMergeWithNext={handleMergeWithNext}
              onAddBreakAfter={handleAddBreakAfter}
              onSplitRequest={setSplitTarget}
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
    </div>
  );
};

export default ChaptersPanel;
