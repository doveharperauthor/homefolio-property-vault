import type { Chapter } from './types';

// Copies the metadata that detectChapters cannot see (it is not encoded in the
// text) from a state chapter onto a freshly derived one. The state chapter's id
// is kept so references to it (parts, heading images, history) stay valid.
// Optional keys are only copied when defined, so absent stays absent; a null
// partId means "no part" and is preserved.
function inheritMetadata(derived: Chapter, match: Chapter): Chapter {
  return {
    ...derived,
    id: match.id,
    ...(match.partId !== undefined ? { partId: match.partId } : {}),
    ...(match.headingImageId !== undefined ? { headingImageId: match.headingImageId } : {}),
    ...(match.headingImagePlacement !== undefined
      ? { headingImagePlacement: match.headingImagePlacement }
      : {}),
    ...(match.includeInToc !== undefined ? { includeInToc: match.includeInToc } : {}),
  };
}

const ANCHOR_LENGTH = 40;

function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

// The first 40 characters of a chapter's content with whitespace collapsed.
// A chapter with empty content has no anchor.
function contentAnchor(chapter: Chapter): string | undefined {
  const normalized = normalizeWhitespace(chapter.content);
  return normalized === '' ? undefined : normalized.slice(0, ANCHOR_LENGTH);
}

// State chapters that a merge could not place but whose text is still in the
// manuscript, keyed by the array that merge returned. Retyping a heading passes
// through an empty `# ` line, which folds that chapter's body into the chapter
// before it for one keystroke. The next merge runs against the returned array,
// finds the dropped chapter here, and gives its metadata back by content anchor.
const retiredChapters = new WeakMap<readonly Chapter[], Chapter[]>();

/**
 * Merges chapters derived from the manuscript text with the chapters currently
 * in state.
 *
 * Matching runs in this order, and each state chapter is used at most once:
 * 1. Same trimmed title and the same occurrence number among chapters sharing
 *    that title.
 * 2. Same content anchor. Candidates are unclaimed state chapters plus chapters
 *    the previous merge dropped (see retiredChapters). Covers a heading being
 *    retyped while its body stays the same.
 * 3. When both lists have the same length, the state chapter at the same index
 *    (covers a title being edited in place).
 * Anything still unmatched starts clean.
 */
export function mergeDerivedChapterMetadata(derived: Chapter[], previous: Chapter[]): Chapter[] {
  const previousByTitle = new Map<string, Chapter[]>();
  for (const chapter of previous) {
    const key = chapter.title.trim();
    const group = previousByTitle.get(key);
    if (group) group.push(chapter);
    else previousByTitle.set(key, [chapter]);
  }

  const seen = new Map<string, number>();
  const titleMatches = derived.map((chapter) => {
    const key = chapter.title.trim();
    const occurrence = seen.get(key) ?? 0;
    seen.set(key, occurrence + 1);
    return previousByTitle.get(key)?.[occurrence];
  });

  // The index fallback runs after all title matches are known, and skips a state
  // chapter that a title match already took, so two chapters never share an id.
  const claimed = new Set<Chapter>();
  for (const match of titleMatches) {
    if (match) claimed.add(match);
  }
  const sameCount = derived.length === previous.length;

  const anchorCandidates = [
    ...previous.filter((chapter) => !claimed.has(chapter)),
    ...(retiredChapters.get(previous) ?? []),
  ];
  const anchorMatches = derived.map((chapter, i) => {
    if (titleMatches[i]) return undefined;
    const anchor = contentAnchor(chapter);
    if (anchor === undefined) return undefined;
    const candidate = anchorCandidates.find((c) => !claimed.has(c) && contentAnchor(c) === anchor);
    if (candidate) claimed.add(candidate);
    return candidate;
  });

  const result = derived.map((chapter, i) => {
    let match = titleMatches[i] ?? anchorMatches[i];
    if (!match && sameCount) {
      const candidate = previous[i];
      if (candidate && !claimed.has(candidate)) {
        match = candidate;
        claimed.add(candidate);
      }
    }
    return match ? inheritMetadata(chapter, match) : chapter;
  });

  const manuscriptText = normalizeWhitespace(derived.map((chapter) => chapter.content).join(' '));
  const retired = anchorCandidates.filter((chapter) => {
    if (claimed.has(chapter)) return false;
    const anchor = contentAnchor(chapter);
    return anchor !== undefined && manuscriptText.includes(anchor);
  });
  if (retired.length > 0) retiredChapters.set(result, retired);

  return result;
}
