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

/** Custom fields with content, plus About the Author, each become their own page. */
export function customPages(state: AppState): CustomField[] {
  const fm = state.frontMatter;
  const pages = (fm.customFields ?? []).filter((f) => f.value.trim());
  if (fm.aboutAuthor.trim()) pages.push({ id: 'about', label: 'About the Author', value: fm.aboutAuthor });
  return pages;
}
