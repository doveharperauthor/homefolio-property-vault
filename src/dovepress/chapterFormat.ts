/**
 * Pure helpers for chapter numbering / heading text.
 * No React, no imports, no side effects.
 */

/**
 * Structural subset of `Chapter` used by the serializer.
 * Declared locally so this module keeps its "no imports" rule.
 */
interface MarkdownChapter {
  id?: string;
  title: string;
  content: string;
  order?: number;
  epigraph?: string;
  subtitle?: string;
}

/**
 * Serialize chapters back to the manuscript markdown the detector understands.
 * Array order is used as-is (callers pass sorted chapters).
 * Content is emitted verbatim — no trimming, no reflow.
 */
export function serializeChaptersToMarkdown(chapters: MarkdownChapter[]): string {
  const blocks: string[] = [];
  for (const chapter of chapters) {
    let block = '# ' + chapter.title;
    if (chapter.epigraph) block += '\n> ' + chapter.epigraph;
    if (chapter.subtitle) block += '\n*' + chapter.subtitle + '*';
    if (chapter.content !== '') block += '\n\n' + chapter.content;
    blocks.push(block);
  }
  return blocks.join('\n\n');
}

export type ChapterNumberFormat =
  | 'arabic'
  | 'words-upper'
  | 'words-title'
  | 'roman'
  | 'title-only';

const ONES: readonly string[] = [
  'Zero',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];

const TENS: readonly string[] = [
  '',
  '',
  'Twenty',
  'Thirty',
  'Forty',
  'Fifty',
  'Sixty',
  'Seventy',
  'Eighty',
  'Ninety',
];

const WORD_VALUES: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

const ROMAN_PAIRS: ReadonlyArray<readonly [number, string]> = [
  [1000, 'M'],
  [900, 'CM'],
  [500, 'D'],
  [400, 'CD'],
  [100, 'C'],
  [90, 'XC'],
  [50, 'L'],
  [40, 'XL'],
  [10, 'X'],
  [9, 'IX'],
  [5, 'V'],
  [4, 'IV'],
  [1, 'I'],
];

const ROMAN_LETTERS: Record<string, number> = {
  I: 1,
  V: 5,
  X: 10,
  L: 50,
  C: 100,
  D: 500,
  M: 1000,
};

const SPECIAL_FIRST_WORDS: ReadonlySet<string> = new Set([
  'prologue',
  'epilogue',
  'part',
  'interlude',
  'preface',
  'introduction',
  'afterword',
  'acknowledgement',
  'acknowledgements',
  'dedication',
]);

/** 1..99 -> title-case English words; anything else -> String(n). */
export function numberToWords(n: number): string {
  if (!Number.isInteger(n) || n < 1 || n > 99) return String(n);
  if (n < 20) return ONES[n] ?? String(n);
  const tens = TENS[Math.floor(n / 10)] ?? '';
  const rem = n % 10;
  if (rem === 0) return tens;
  return `${tens}-${ONES[rem] ?? String(rem)}`;
}

/** 1..3999 -> uppercase roman numerals; anything else -> String(n). */
export function toRoman(n: number): string {
  if (!Number.isInteger(n) || n < 1 || n > 3999) return String(n);
  let rem = n;
  let out = '';
  for (const pair of ROMAN_PAIRS) {
    const value = pair[0];
    const symbol = pair[1];
    while (rem >= value) {
      out += symbol;
      rem -= value;
    }
  }
  return out;
}

/** Returns the label line for a chapter number, or null for 'title-only'. */
export function formatChapterNumber(
  n: number,
  format: ChapterNumberFormat,
): string | null {
  switch (format) {
    case 'arabic':
      return `Chapter ${n}`;
    case 'words-upper':
      return `CHAPTER ${numberToWords(n).toUpperCase()}`;
    case 'words-title':
      return `Chapter ${numberToWords(n)}`;
    case 'roman':
      return `Chapter ${toRoman(n)}`;
    case 'title-only':
      return null;
    default:
      return `Chapter ${n}`;
  }
}

/** True when the whole first word marks a non-numbered special section. */
function isSpecialSectionTitle(title: string): boolean {
  const match = /^\s*([A-Za-z]+)/.exec(title);
  if (!match) return false;
  const word = match[1];
  if (word === undefined) return false;
  return SPECIAL_FIRST_WORDS.has(word.toLowerCase());
}

function wordsToNumber(token: string): number | null {
  const parts = token.toLowerCase().split('-');
  if (parts.length === 1) {
    const only = parts[0];
    if (only === undefined) return null;
    return WORD_VALUES[only] ?? null;
  }
  if (parts.length === 2) {
    const head = parts[0];
    const tail = parts[1];
    if (head === undefined || tail === undefined) return null;
    const tens = WORD_VALUES[head];
    const ones = WORD_VALUES[tail];
    if (tens === undefined || ones === undefined) return null;
    if (tens < 20 || tens % 10 !== 0) return null;
    if (ones < 1 || ones > 9) return null;
    return tens + ones;
  }
  return null;
}

function romanToNumber(token: string): number | null {
  const upper = token.toUpperCase();
  if (!/^[IVXLCDM]+$/.test(upper)) return null;
  let total = 0;
  for (let i = 0; i < upper.length; i += 1) {
    const ch = upper[i];
    if (ch === undefined) return null;
    const value = ROMAN_LETTERS[ch];
    if (value === undefined) return null;
    const nextCh = upper[i + 1];
    const nextValue = nextCh === undefined ? undefined : ROMAN_LETTERS[nextCh];
    if (nextValue !== undefined && nextValue > value) {
      total -= value;
    } else {
      total += value;
    }
  }
  if (total < 1 || total > 3999) return null;
  // Reject non-canonical spellings such as "IIII" or "VX".
  if (toRoman(total) !== upper) return null;
  return total;
}

function parseNumberToken(token: string): number | null {
  if (/^[0-9]+$/.test(token)) {
    const value = Number.parseInt(token, 10);
    return Number.isFinite(value) ? value : null;
  }
  const words = wordsToNumber(token);
  if (words !== null) return words;
  return romanToNumber(token);
}

/**
 * Detects a leading "Chapter <number>" (digits, English words, or roman numerals).
 * `rest` is the remainder with leading separators/whitespace trimmed.
 * Returns null for special section titles or titles without a chapter number.
 */
export function parseChapterTitle(
  title: string,
): { n: number; rest: string } | null {
  if (isSpecialSectionTitle(title)) return null;
  const match = /^\s*chapter\s+([0-9]+|[A-Za-z]+(?:-[A-Za-z]+)?)\b/i.exec(title);
  if (!match) return null;
  const token = match[1];
  if (token === undefined) return null;
  const n = parseNumberToken(token);
  if (n === null) return null;
  const rest = title
    .slice(match.index + match[0].length)
    .replace(/^[\s\-–—:.]+/, '');
  return { n, rest };
}

/** Removes a leading Markdown heading marker (`#` / `##`) plus its space. */
function stripHeadingMarker(title: string): string {
  return title.replace(/^\s*#{1,2}\s*/, '');
}

/** One pass of emphasis-marker removal (matched pairs only; strays stay literal). */
function stripEmphasisMarkers(s: string): string {
  return s
    .replace(/\*\*\*([^*]+)\*\*\*/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/(^|[^\w_])___([^_]+)___(?![\w_])/g, '$1$2')
    .replace(/(^|[^\w_])__([^_]+)__(?![\w_])/g, '$1$2')
    .replace(/(^|[^\w_])_([^_]+)_(?![\w_])/g, '$1$2');
}

/**
 * Plain text for TOC / nav / ncx labels: leading #s removed, inline Markdown
 * markers stripped, backslash escapes honoured, [text](url) reduced to text.
 * `_` inside a word stays literal, as do unmatched stray markers.
 */
export function plainTitle(title: string): string {
  const literals: string[] = [];
  let s = title.replace(/^\s*#+\s*/, '');
  // Protect escaped punctuation so it is never treated as a marker.
  s = s.replace(/\\([\\`*_{}[\]()#+\-.!>~])/g, (_m: string, ch: string) => {
    literals.push(ch);
    return '\u0000' + String(literals.length - 1) + '\u0001';
  });
  s = s.replace(/\[([^\]]*)\]\([^)]*\)/g, (_m: string, text: string) => text);
  for (let pass = 0; pass < 5; pass += 1) {
    const next = stripEmphasisMarkers(s);
    if (next === s) break;
    s = next;
  }
  return s.replace(
    /\u0000(\d+)\u0001/g,
    (_m: string, idx: string) => literals[Number(idx)] ?? '',
  );
}

/**
 * Heading lines for a chapter at 1-based `position` in the sorted chapter list.
 * A leading `#` / `##` is stripped first; inline Markdown in the title is kept.
 */
export function chapterHeadingLines(
  title: string,
  position: number,
  format: ChapterNumberFormat,
): string[] {
  const clean = stripHeadingMarker(title);
  const parsed = parseChapterTitle(clean);
  if (parsed) {
    const num = formatChapterNumber(parsed.n, format);
    if (num === null) return [parsed.rest !== '' ? parsed.rest : clean];
    if (parsed.rest !== '') return [num, parsed.rest];
    return [num];
  }
  if (isSpecialSectionTitle(clean)) return [clean];
  const num = formatChapterNumber(position, format);
  if (num === null) return [clean];
  return [num, clean];
}
