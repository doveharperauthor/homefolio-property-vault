import type React from 'react';
import type { AppState, Chapter, InlineImageToken } from './types';
import type { AppAction } from './store';
import { replaceInlineImageTokenAt } from './markdownInline';
import { serializeChaptersToMarkdown } from './chapterFormat';
import { collectReferencedImageIds } from './imageReferences';
import { deleteImageRecord } from './imageStorage';
import { logger } from './logger';

export interface ReplaceChapterImageArgs {
  state: AppState;
  dispatch: React.Dispatch<AppAction>;
  chapterId: string;
  index: number;
  token: InlineImageToken;
  newToken: string;
  oldImageId: string;
}

/**
 * Swap one inline image token in place and clean up the old record.
 * Returns false (changing nothing) when the chapter is missing or the
 * token at `index` does not match `token.imageId`. Returns true on success.
 * The old record is deleted only when nothing references it any more;
 * a failed delete is logged and never fails the replace.
 */
export async function replaceChapterImageToken(args: ReplaceChapterImageArgs): Promise<boolean> {
  const { state, dispatch, chapterId, index, token, newToken, oldImageId } = args;
  const live = state.chapters.find((c: Chapter) => c.id === chapterId);
  if (!live) return false;
  const newContent = replaceInlineImageTokenAt(live.content, index, token.imageId, newToken);
  if (newContent === null) return false;
  const updated = state.chapters.map((c: Chapter) =>
    c.id === live.id ? { ...c, content: newContent } : c,
  );
  dispatch({ type: 'UPDATE_CHAPTER', payload: { id: live.id, content: newContent } });
  dispatch({ type: 'SET_RAW_TEXT', payload: serializeChaptersToMarkdown(updated) });
  const updatedState: AppState = { ...state, chapters: updated };
  if (!collectReferencedImageIds(updatedState).has(oldImageId)) {
    try {
      await deleteImageRecord(oldImageId);
    } catch (err) {
      logger.warn('STORAGE', 'Failed to delete replaced image record', {
        id: oldImageId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return true;
}

export type RemoveChapterImageArgs = Omit<ReplaceChapterImageArgs, 'newToken'>;

/**
 * Remove one inline image token and clean up the old record.
 * Returns false (changing nothing) when the chapter is missing or the
 * token at `index` does not match `token.imageId`. Returns true on success.
 * The old record is deleted only when nothing references it any more;
 * a failed delete is logged and never fails the remove.
 */
export async function removeChapterImageToken(args: RemoveChapterImageArgs): Promise<boolean> {
  const { state, dispatch, chapterId, index, token, oldImageId } = args;
  const live = state.chapters.find((c: Chapter) => c.id === chapterId);
  if (!live) return false;
  const removed = replaceInlineImageTokenAt(live.content, index, token.imageId, '');
  if (removed === null) return false;
  // Collapse the blank run the removal leaves behind — but only when the
  // chapter had no such run already, so pre-existing spacing elsewhere in
  // the chapter is never silently rewritten.
  const newContent = /\n{3,}/.test(live.content)
    ? removed
    : removed.replace(/\n{3,}/g, '\n\n');
  const updated = state.chapters.map((c: Chapter) =>
    c.id === live.id ? { ...c, content: newContent } : c,
  );
  dispatch({ type: 'UPDATE_CHAPTER', payload: { id: live.id, content: newContent } });
  dispatch({ type: 'SET_RAW_TEXT', payload: serializeChaptersToMarkdown(updated) });
  const updatedState: AppState = { ...state, chapters: updated };
  if (!collectReferencedImageIds(updatedState).has(oldImageId)) {
    try {
      await deleteImageRecord(oldImageId);
    } catch (err) {
      logger.warn('STORAGE', 'Failed to delete removed image record', {
        id: oldImageId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return true;
}
