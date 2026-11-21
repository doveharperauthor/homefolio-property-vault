import type { Chapter } from './types';

export interface SearchMatch {
  chapterId: string;
  chapterTitle: string;
  start: number;
  end: number;
  matchedText: string;
}

export interface SearchOptions {
  caseSensitive: boolean;
  wholeWord: boolean;
}

export interface ReplaceResult {
  chapters: Chapter[];
  replacements: number;
  affectedChapterIds: string[];
}

export interface ReplaceOptions extends SearchOptions {
  replaceAll: boolean;
  /** 0-based index into the findInChapters result list; only used when replaceAll is false. */
  targetMatch?: number;
}

interface Hit extends SearchMatch {
  ci: number; // chapter index (robust against duplicate ids)
}

const WORD = /[\p{L}\p{N}_]/u;

// Length-preserving case fold so offsets stay valid (e.g. 'İ' stays 'İ').
function fold(s: string): string {
  let out = '';
  for (const ch of s) {
    const low = ch.toLowerCase();
    out += low.length === ch.length ? low : ch;
  }
  return out;
}

function prevChar(s: string, i: number): string {
  if (i <= 0) return '';
  let cp = s.codePointAt(i - 1);
  if (cp === undefined) return '';
  if (cp >= 0xdc00 && cp <= 0xdfff && i >= 2) cp = s.codePointAt(i - 2) ?? cp;
  return String.fromCodePoint(cp);
}

function nextChar(s: string, i: number): string {
  const cp = s.codePointAt(i);
  return cp === undefined ? '' : String.fromCodePoint(cp);
}

function isWord(ch: string): boolean {
  return ch !== '' && WORD.test(ch);
}

function collect(chapters: Chapter[], query: string, options: SearchOptions): Hit[] {
  if (query === '') return [];
  const needle = options.caseSensitive ? query : fold(query);
  const hits: Hit[] = [];
  chapters.forEach((chapter, ci) => {
    const content = chapter.content ?? '';
    const hay = options.caseSensitive ? content : fold(content);
    let from = 0;
    for (;;) {
      const start = hay.indexOf(needle, from);
      if (start < 0) break;
      const end = start + needle.length;
      from = end; // no overlapping matches
      if (
        options.wholeWord &&
        (isWord(prevChar(content, start)) || isWord(nextChar(content, end)))
      ) {
        continue;
      }
      hits.push({
        ci,
        chapterId: chapter.id,
        chapterTitle: chapter.title,
        start,
        end,
        matchedText: content.slice(start, end),
      });
    }
  });
  return hits;
}

export function findInChapters(
  chapters: Chapter[],
  query: string,
  options: SearchOptions,
): SearchMatch[] {
  return collect(chapters, query, options).map((h) => ({
    chapterId: h.chapterId,
    chapterTitle: h.chapterTitle,
    start: h.start,
    end: h.end,
    matchedText: h.matchedText,
  }));
}

export function replaceInChapters(
  chapters: Chapter[],
  query: string,
  replacement: string,
  options: ReplaceOptions,
): ReplaceResult {
  const unchanged: ReplaceResult = { chapters, replacements: 0, affectedChapterIds: [] };
  if (query === '') return unchanged;
  const hits = collect(chapters, query, options);
  if (hits.length === 0) return unchanged;

  let selected: Hit[];
  if (options.replaceAll) {
    selected = hits;
  } else {
    const t = options.targetMatch;
    if (t === undefined || !Number.isInteger(t) || t < 0 || t >= hits.length) return unchanged;
    const hit = hits[t];
    if (hit === undefined) return unchanged;
    selected = [hit];
  }

  const byChapter = new Map<number, Hit[]>();
  for (const h of selected) {
    const list = byChapter.get(h.ci);
    if (list) list.push(h);
    else byChapter.set(h.ci, [h]);
  }

  const next = chapters.map((chapter, ci) => {
    const list = byChapter.get(ci);
    if (!list) return chapter;
    const content = chapter.content ?? '';
    let out = '';
    let cursor = 0;
    for (const h of list) {
      out += content.slice(cursor, h.start) + replacement; // literal splice
      cursor = h.end;
    }
    out += content.slice(cursor);
    return { ...chapter, content: out };
  });

  const affectedChapterIds = [...byChapter.keys()]
    .sort((a, b) => a - b)
    .map((ci) => chapters[ci]?.id)
    .filter((id): id is string => id !== undefined);

  return { chapters: next, replacements: selected.length, affectedChapterIds };
}
