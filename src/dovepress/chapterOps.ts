import type { AppState, Chapter } from './types';
import type { AppAction } from './store';
import { serializeChaptersToMarkdown } from './chapterFormat';

export interface SplitChapterResult {
  action: AppAction;
  newChapterId: string;
  /** Full manuscript text after the split (chapters serialized). */
  rawText: string;
}

/**
 * Pure core of a chapter split: slice the chapter at the offset, new
 * chapter takes the tail with order + 0.5. Returns ONE SPLIT_CHAPTER action
 * so the whole split is a single undo step (the old handleSplit dispatched
 * UPDATE_CHAPTER + ADD_CHAPTER, two history entries). The action also
 * carries the serialized post-split rawText, so chapters and manuscript
 * stay in sync in that one dispatch — a separate SET_RAW_TEXT would open
 * a second, debounced undo entry whose base state is post-split.
 */
export function splitChapter(
  state: AppState,
  chapterId: string,
  offset: number,
  title: string,
): SplitChapterResult | null {
  const chapter = state.chapters.find((c) => c.id === chapterId);
  if (!chapter) return null;

  const beforeContent = chapter.content.slice(0, offset).trimEnd();
  const afterContent = chapter.content.slice(offset).trimStart();
  const newChapter: Chapter = {
    id: crypto.randomUUID(),
    title,
    content: afterContent,
    order: chapter.order + 0.5,
  };

  const updated = [
    ...state.chapters.map((ch) => (ch.id === chapterId ? { ...ch, content: beforeContent } : ch)),
    newChapter,
  ].sort((a, b) => a.order - b.order);

  return {
    action: {
      type: 'SPLIT_CHAPTER',
      payload: { chapterId: chapter.id, beforeContent, newChapter, rawText: serializeChaptersToMarkdown(updated) },
    },
    newChapterId: newChapter.id,
    rawText: serializeChaptersToMarkdown(updated),
  };
}
