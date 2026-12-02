import type { AppState } from './types';
import { extractInlineImageTokens } from './markdownInline';
import { orderedMatter, withEffectiveFrontMatter } from './frontMatter';

/** Every image id the book references: chapters, cover, all themes' ornaments, all matter pages, custom fields. */
export function collectReferencedImageIds(state: AppState): Set<string> {
  const ids = new Set<string>();
  // Defensive against partial states (tests and restores pass sparse objects):
  // a missing chapters/themes/frontMatter simply contributes nothing.
  for (const chapter of state.chapters ?? []) {
    for (const token of extractInlineImageTokens(chapter.content)) {
      ids.add(token.imageId);
    }
    if (chapter.headingImageId) ids.add(chapter.headingImageId);
  }
  if (state.cover?.imageId) ids.add(state.cover.imageId);
  for (const theme of state.themes ?? []) {
    if (theme.sceneBreakImageId) {
      ids.add(theme.sceneBreakImageId);
    }
    if (theme.chapterHeadingImageId) ids.add(theme.chapterHeadingImageId);
  }
  // Series shared front matter (SeriesSettings.frontMatter) is merged into
  // the book's front matter at export time by withEffectiveFrontMatter —
  // series custom fields come first. Collect from the EFFECTIVE front
  // matter so an image on a shared series page is not pruned as unused
  // (and is not left out of the .dovepress backup, which shares this
  // collector). Partial states in tests may lack books/series, in which
  // case the merge cannot run — fall back to the book's own front matter.
  let fm = state.frontMatter;
  try {
    const effective = withEffectiveFrontMatter(state);
    if (effective.frontMatter) fm = effective.frontMatter;
  } catch {
    fm = state.frontMatter;
  }
  if (fm) {
    const { front, back } = orderedMatter(fm);
    // Only custom matter pages can carry images (copyright/dedication pages
    // render as plain text, matching the EPUB harvest in buildEpub).
    for (const page of [...front, ...back]) {
      if (page.kind !== 'custom') continue;
      for (const token of extractInlineImageTokens(page.value)) {
        ids.add(token.imageId);
      }
    }
    for (const field of fm.customFields ?? []) {
      for (const token of extractInlineImageTokens(field.value)) {
        ids.add(token.imageId);
      }
    }
  }
  return ids;
}
