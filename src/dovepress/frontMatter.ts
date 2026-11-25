import type { AppState, BookPart, BookSettings, Chapter, CustomField, FrontMatter, SeriesSettings, SharedFrontMatter } from './types';

export const EMPTY_SHARED: SharedFrontMatter = {
  author: '',
  penName: '',
  copyrightText: '',
  aboutAuthor: '',
  customFields: [],
};

export function activeSeries(state: AppState): SeriesSettings | null {
  const book = state.books.find((b) => b.id === state.activeBookId);
  if (!book?.seriesId) return null;
  return state.series.find((s) => s.id === book.seriesId) ?? null;
}

/** Book front matter with empty fields filled from the series; series custom fields come first. */
export function effectiveFrontMatter(state: AppState): FrontMatter {
  const fm = state.frontMatter;
  const shared = activeSeries(state)?.frontMatter;
  if (!shared) return fm;
  const pick = (a: string, b: string) => (a.trim() ? a : b);
  return {
    ...fm,
    author: pick(fm.author, shared.author),
    penName: pick(fm.penName, shared.penName),
    copyrightText: pick(fm.copyrightText, shared.copyrightText),
    aboutAuthor: pick(fm.aboutAuthor, shared.aboutAuthor),
    customFields: [...shared.customFields, ...(fm.customFields ?? [])],
  };
}

export function withEffectiveFrontMatter(state: AppState): AppState {
  return { ...state, frontMatter: effectiveFrontMatter(state) };
}

export const CHAPTERS_MARKER = '__chapters__';

export interface MatterPage {
  id: string;
  label: string;
  value: string;
  kind: 'copyright' | 'dedication' | 'custom';
  placement: 'front' | 'back';
}

/** Every optional page of the book (built-ins only when filled in), with its default placement. */
export function matterPages(fm: FrontMatter, includeEmpty = false): MatterPage[] {
  const pages: MatterPage[] = [];
  const keep = (v: string | undefined) => includeEmpty || (v ?? '').trim() !== '';
  if ((fm.copyrightText ?? '').trim()) pages.push({ id: 'copyright', label: 'Copyright page', value: fm.copyrightText, kind: 'copyright', placement: 'front' });
  if ((fm.dedication ?? '').trim()) pages.push({ id: 'dedication', label: 'Dedication', value: fm.dedication, kind: 'dedication', placement: 'front' });
  for (const f of fm.customFields ?? []) {
    if (keep(f.value)) pages.push({ id: f.id, label: f.label, value: f.value, kind: 'custom', placement: f.placement ?? 'front' });
  }
  if ((fm.aboutAuthor ?? '').trim()) pages.push({ id: 'about', label: 'About the Author', value: fm.aboutAuthor, kind: 'custom', placement: 'back' });
  return pages;
}

/** Full order of page ids with CHAPTERS_MARKER; unknown saved ids dropped, new pages slotted by placement. */
export function resolveOrder(pages: MatterPage[], saved: string[] | undefined): string[] {
  const ids = new Set(pages.map((p) => p.id));
  const order = (saved ?? []).filter((id) => id === CHAPTERS_MARKER || ids.has(id));
  if (!order.includes(CHAPTERS_MARKER)) order.push(CHAPTERS_MARKER);
  for (const p of pages) {
    if (order.includes(p.id)) continue;
    if (p.placement === 'front') order.splice(order.indexOf(CHAPTERS_MARKER), 0, p.id);
    else order.push(p.id);
  }
  return order;
}

/** Pages split into front and back matter in the author's chosen order. */
export function orderedMatter(fm: FrontMatter): { front: MatterPage[]; back: MatterPage[] } {
  const pages = matterPages(fm);
  const byId = new Map(pages.map((p) => [p.id, p]));
  const order = resolveOrder(pages, fm.pageOrder);
  const cut = order.indexOf(CHAPTERS_MARKER);
  const get = (ids: string[]) => ids.map((id) => byId.get(id)).filter((p): p is MatterPage => !!p);
  return { front: get(order.slice(0, cut)), back: get(order.slice(cut + 1)) };
}

function bookTitle(book: BookSettings): string {
  return book.title.trim() || 'Untitled';
}

/** Series books in reading order: seriesPosition ascending (nulls last), then title. */
export function sortSeriesBooks(books: BookSettings[]): BookSettings[] {
  return [...books].sort((a, b) => {
    const ap = a.seriesPosition;
    const bp = b.seriesPosition;
    if (ap == null && bp == null) return bookTitle(a).localeCompare(bookTitle(b));
    if (ap == null) return 1;
    if (bp == null) return -1;
    if (ap !== bp) return ap - bp;
    return bookTitle(a).localeCompare(bookTitle(b));
  });
}

/**
 * The optional "Also in This Series" back-matter page.
 * Only when the active book is in a series with the flag on and at least one other book.
 * Plain-text lines: "Book <n> — <title>", with "Now Reading" on the active book and
 * "Coming soon" on the single next book by seriesPosition.
 */
export function seriesPage(state: AppState): MatterPage | null {
  const series = activeSeries(state);
  if (!series || !series.includeSeriesPage) return null;
  const active = state.books.find((b) => b.id === state.activeBookId);
  if (!active) return null;
  const books = state.books.filter((b) => b.seriesId === series.id);
  if (!books.some((b) => b.id !== active.id)) return null;

  const sorted = sortSeriesBooks(books);

  let next: BookSettings | null = null;
  if (active.seriesPosition != null) {
    next =
      sorted.find(
        (b) => b.id !== active.id && b.seriesPosition != null && b.seriesPosition > (active.seriesPosition as number),
      ) ?? null;
  }

  const lines = sorted.map((b, i) => {
    const n = b.seriesPosition ?? i + 1;
    const base = `Book ${n} — ${bookTitle(b)}`;
    if (b.id === active.id) return `${base} — Now Reading`;
    if (next && b.id === next.id) return `${base} — Coming soon`;
    return base;
  });

  return {
    id: 'series-page',
    label: 'Also in This Series',
    value: lines.join('\n'),
    kind: 'custom',
    placement: 'back',
  };
}

/** Pre-built back matter: "Also by" list grouped by series, standalones last. */
export function createAlsoByAuthorPage(author: string, books: { title: string; series?: string }[]): CustomField {
  const groups = new Map<string, string[]>();
  for (const b of books) {
    const title = b.title.trim();
    if (!title) continue;
    const series = b.series?.trim();
    const key = series ? series : 'Standalone';
    const list = groups.get(key) ?? [];
    list.push(title);
    groups.set(key, list);
  }
  const keys = [...groups.keys()].filter((k) => k !== 'Standalone');
  if (groups.has('Standalone')) keys.push('Standalone');
  const lines: string[] = [];
  for (const key of keys) {
    lines.push(`### ${key}`);
    for (const title of groups.get(key) ?? []) lines.push(`- ${title}`);
    lines.push('');
  }
  return {
    id: 'also-by-author',
    label: 'Also by ' + author,
    placement: 'back',
    value: lines.join('\n').trim(),
  };
}

/** Pre-built back matter: reader magnet / newsletter signup page. */
export function createNewsletterPage(author: string, hookText: string, ctaUrl: string): CustomField {
  const hook = hookText.trim() || 'Sign up for the newsletter to get a free bonus story.';
  const value = [
    '# Free Bonus Story',
    '',
    hook,
    '',
    `Join ${author}'s mailing list and the bonus story is yours — new releases, free reads, and nothing else.`,
    '',
    `[Tap here to get your free book](${ctaUrl})`,
  ].join('\n');
  return {
    id: 'newsletter-magnet',
    label: 'Free Bonus Story',
    placement: 'back',
    value,
  };
}

/** Pre-built back matter: a short, polite ask for a review. */
export function createReviewPromptPage(bookTitle: string, reviewUrl: string): CustomField {
  const title = bookTitle.trim() || 'this book';
  const value = [
    `Thank you for reading ${title}. If you enjoyed it, a quick review would mean the world to me.`,
    '',
    'Independent authors live and die by reader reviews. Even a sentence or two helps other readers find this book, and it helps me keep writing the next one.',
    '',
    `[Leave a review on Amazon](${reviewUrl})`,
  ].join('\n');
  return {
    id: 'review-request',
    label: 'A Note from the Author',
    placement: 'back',
    value,
  };
}

export type ReadingItem =
  | { kind: 'half-title' }
  | { kind: 'title' }
  | { kind: 'matter'; page: MatterPage }
  | { kind: 'part'; part: BookPart }
  | { kind: 'chapter'; chapter: Chapter; effectivePart: BookPart | null };

/** Full preview/export reading order: title, front matter, chapters, back matter, series page last. */
export function readingSequence(state: AppState): ReadingItem[] {
  const fm = effectiveFrontMatter(state);
  const { front, back } = orderedMatter(fm);
  const items: ReadingItem[] = [];
  if (fm.includeHalfTitle) items.push({ kind: 'half-title' });
  items.push({ kind: 'title' });
  for (const page of front) items.push({ kind: 'matter', page });
  const parts = [...(state.parts ?? [])].sort((a, b) => a.order - b.order);
  const chapters = [...(state.chapters ?? [])].sort((a, b) => a.order - b.order);
  // ONE shared linear part/chapter stream. Rules:
  // 1. A part divider is emitted immediately before its first chapter in `order`
  //    order.
  // 2. A chapter's effective part is the divider most recently emitted before it,
  //    so consumers group purely by stream position (raw partId is assignment
  //    only); standalone chapters (partId null) stay top-level.
  // 3. Zero-chapter parts are emitted immediately before the first chapter whose
  //    part has a GREATER `order`, or — when no such chapter exists — at the end
  //    of the chapter stream, before back matter.
  const emittedPartIds = new Set<string>();
  let currentEffectivePart: BookPart | null = null;
  const emitPart = (part: BookPart): void => {
    if (emittedPartIds.has(part.id)) return;
    emittedPartIds.add(part.id);
    currentEffectivePart = part;
    items.push({ kind: 'part', part });
  };
  const zeroChapterParts = parts.filter(
    (part) => !chapters.some((chapter) => (chapter.partId ?? null) === part.id),
  );
  for (const chapter of chapters) {
    const partId = chapter.partId ?? null;
    const part = partId === null ? undefined : parts.find((p) => p.id === partId);
    if (part) {
      // Rule 3: pending zero-chapter parts with a smaller `order` come first.
      for (const zero of zeroChapterParts) {
        if (zero.order < part.order) emitPart(zero);
      }
      // Rule 1: divider immediately before this part's first chapter.
      emitPart(part);
    }
    items.push({ kind: 'chapter', chapter, effectivePart: currentEffectivePart });
  }
  // Rule 3 tail: zero-chapter parts with no qualifying chapter.
  for (const part of zeroChapterParts) emitPart(part);
  for (const page of back) items.push({ kind: 'matter', page });
  const series = seriesPage(state);
  if (series) items.push({ kind: 'matter', page: series });
  return items;
}