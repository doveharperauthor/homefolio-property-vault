import type { AppState } from './types';
import { extractInlineImageTokens } from './markdownInline';
import { orderedMatter } from './frontMatter';

/** Every image id the book references: chapters, cover, all themes' ornaments, all matter pages, custom fields. */
export function collectReferencedImageIds(state: AppState): Set<string> {
  const ids = new Set<string>();
  // Defensive against partial states (tests and restores pass sparse objects):
  // a missing chapters/themes/frontMatter simply contributes nothing.
  for (const chapter of state.chapters ?? []) {
    for (const token of extractInlineImageTokens(chapter.content)) {
      ids.add(token.imageId);
    }
  }
  if (state.cover?.imageId) ids.add(state.cover.imageId);
  for (const theme of state.themes ?? []) {
    if (theme.sceneBreakType === 'image' && theme.sceneBreakImageId) {
      ids.add(theme.sceneBreakImageId);
    }
  }
  if (state.frontMatter) {
    const { front, back } = orderedMatter(state.frontMatter);
    // Only custom matter pages can carry images (copyright/dedication pages
    // render as plain text, matching the EPUB harvest in buildEpub).
    for (const page of [...front, ...back]) {
      if (page.kind !== 'custom') continue;
      for (const token of extractInlineImageTokens(page.value)) {
        ids.add(token.imageId);
      }
    }
    for (const field of state.frontMatter.customFields ?? []) {
      for (const token of extractInlineImageTokens(field.value)) {
        ids.add(token.imageId);
      }
    }
  }
  return ids;
}
