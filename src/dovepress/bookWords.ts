// Canonical "words in my book" count, shared by every word-count display.
// A word is a whitespace-separated token with at least one letter or digit,
// counted in chapter titles, subtitles, epigraphs, body text and footnotes.
// Not counted: image markdown (alt and caption included), link targets,
// fence lines, the generated "> Footnotes" label, list numbers, and tokens
// that are only markdown syntax (#, >, *, scene breaks, dashes).

export interface WordCountChapter {
  title?: string;
  subtitle?: string;
  epigraph?: string;
  content?: string;
}

const IMAGE = /!\[[^\]]*\]\([^)\s]*(?:\s+"(?:[^"\\]|\\.)*")?\)(?:\{[^}]*\})?/g;
const LINK = /\[([^\]]*)\]\([^)]*\)/g;
const FENCE_LINE = /^\s*(?:`{3,}|~{3,})/;
const FOOTNOTES_LABEL = /^\s*>\s*Footnotes\s*$/;
const LIST_NUMBER = /^(\s*(?:>\s*)*)\d{1,9}[.)]\s+/;
const HAS_WORD = /[\p{L}\p{N}]/u;

export function countTextWords(text: string | undefined): number {
  if (!text) return 0;
  let count = 0;
  for (const raw of text.split(/\r?\n/)) {
    if (FENCE_LINE.test(raw) || FOOTNOTES_LABEL.test(raw)) continue;
    const line = raw.replace(IMAGE, ' ').replace(LINK, '$1').replace(LIST_NUMBER, '$1');
    for (const token of line.split(/\s+/)) {
      if (HAS_WORD.test(token)) count += 1;
    }
  }
  return count;
}

export function countChapterWords(chapter: WordCountChapter): number {
  return (
    countTextWords(chapter.title) +
    countTextWords(chapter.subtitle) +
    countTextWords(chapter.epigraph) +
    countTextWords(chapter.content)
  );
}

export function countBookWords(chapters: ReadonlyArray<WordCountChapter>): number {
  return chapters.reduce((sum, chapter) => sum + countChapterWords(chapter), 0);
}
