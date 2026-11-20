import type { AppState, CustomField, FrontMatter, SeriesSettings, SharedFrontMatter } from './types';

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
  const keep = (v: string) => includeEmpty || v.trim() !== '';
  if (fm.copyrightText.trim()) pages.push({ id: 'copyright', label: 'Copyright page', value: fm.copyrightText, kind: 'copyright', placement: 'front' });
  if (fm.dedication.trim()) pages.push({ id: 'dedication', label: 'Dedication', value: fm.dedication, kind: 'dedication', placement: 'front' });
  for (const f of fm.customFields ?? []) {
    if (keep(f.value)) pages.push({ id: f.id, label: f.label, value: f.value, kind: 'custom', placement: f.placement ?? 'front' });
  }
  if (fm.aboutAuthor.trim()) pages.push({ id: 'about', label: 'About the Author', value: fm.aboutAuthor, kind: 'custom', placement: 'back' });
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
