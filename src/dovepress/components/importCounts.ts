// Counts shown in the post-import details popover. They come from the
// committed import (chapter text, parts, warnings), never from the file name.

export interface ImportCounts {
  chapters: number;
  parts: number;
  images: number;
  footnotes: number;
  warnings: number;
}

// The token the importers write into chapter text: ![alt](image:id "cap"){align=x}
const IMAGE_TOKEN = /!\[[^\]]*\]\(image:[A-Za-z0-9_-]+(?:\s+"(?:[^"\\]|\\.)*")?\)/g;
const FENCED_CODE = /^(`{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$/gm;
// Footnote blocks are blockquotes: "> Footnotes" then "> 1. text" entries.
const FOOTNOTES_HEADING = /^>\s*Footnotes\s*$/;
const FOOTNOTE_ENTRY = /^>\s*\d+\.\s+\S/;
const QUOTE_LINE = /^>/;

function countFootnoteEntries(text: string): number {
  let inBlock = false;
  let count = 0;
  for (const line of text.split(/\r?\n/)) {
    if (FOOTNOTES_HEADING.test(line)) {
      inBlock = true;
    } else if (inBlock && FOOTNOTE_ENTRY.test(line)) {
      count += 1;
    } else if (inBlock && !QUOTE_LINE.test(line)) {
      inBlock = false;
    }
  }
  return count;
}

export function countImportDetails(
  chapters: ReadonlyArray<{ content?: string }>,
  parts: ReadonlyArray<unknown> | undefined,
  warnings: ReadonlyArray<unknown> | undefined,
): ImportCounts {
  let images = 0;
  let footnotes = 0;
  for (const chapter of chapters) {
    const text = (chapter.content ?? '').replace(FENCED_CODE, '');
    images += text.match(IMAGE_TOKEN)?.length ?? 0;
    footnotes += countFootnoteEntries(text);
  }
  return {
    chapters: chapters.length,
    parts: parts?.length ?? 0,
    images,
    footnotes,
    warnings: warnings?.length ?? 0,
  };
}
