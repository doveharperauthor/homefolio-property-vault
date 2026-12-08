// Proofing paginator: pure arithmetic, no DOM reads, no layout.
// Blocks are atomic and never split across pages. Chapter heading /
// epigraph / banner reserve lines on the chapter's first page only.
import { parseContentBlocks } from './narrativeBlocks';
import type { NarrativeBlock } from './narrativeBlocks';
import type { ThemeSettings } from './types';
import type { ReadingItem } from './frontMatter';
import { resolveHeadingImage } from './themes';

export interface ProofPage {
  sequenceIndex: number;
  kind: 'chapter' | 'other';
  blockStart: number;
  blockEnd: number;
  chapterTitle: string;
  isBlank?: boolean;
}

export interface LineMetrics {
  charsPerLine: number;
  linesPerPage: number;
  paragraphIndent: boolean;
}

export interface PaginateChapterOptions {
  hasEpigraph?: boolean;
  hasBanner?: boolean;
}

function wrappedLines(text: string, charsPerLine: number): number {
  return Math.max(1, Math.ceil(text.length / charsPerLine));
}

export function estimateBlockLines(block: NarrativeBlock, metrics: LineMetrics): number {
  const { charsPerLine, paragraphIndent } = metrics;
  switch (block.kind) {
    case 'paragraph': {
      const lines = wrappedLines(block.text, charsPerLine) + (paragraphIndent ? 0 : 1);
      return lines + (block.subhead ? 2 : 0);
    }
    case 'blockquote':
      return wrappedLines(block.text, charsPerLine) + (paragraphIndent ? 0 : 1);
    case 'code':
      return (
        block.text.split('\n').reduce((sum, line) => sum + wrappedLines(line, charsPerLine), 0) + 1
      );
    case 'verse':
      return (
        block.lines.reduce((sum, line) => sum + wrappedLines(line, charsPerLine), 0) + 1
      );
    case 'letter':
      return (
        block.paragraphs.reduce((sum, para) => sum + wrappedLines(para, charsPerLine), 0) + 1
      );
    case 'chat':
      return (
        block.messages.reduce((sum, msg) => sum + wrappedLines(msg.text, charsPerLine), 0) + 1
      );
    case 'scene-break':
      return 2;
    case 'image':
      return 12;
    default:
      return 1;
  }
}

export function paginateChapter(
  content: string,
  theme: ThemeSettings,
  contentWidthPx: number,
  contentHeightPx: number,
  options: PaginateChapterOptions = {},
): { start: number; end: number }[] {
  const blocks = parseContentBlocks(content);

  if (blocks.length === 0) {
    return [{ start: 0, end: 0 }];
  }

  const charWidth = theme.bodyFontSize * 0.5;
  const charsPerLine = Math.max(10, Math.floor(contentWidthPx / charWidth));
  const lineHeightPx = theme.bodyFontSize * theme.lineSpacing;
  const linesPerPage = Math.max(1, Math.floor(contentHeightPx / lineHeightPx));

  const metrics: LineMetrics = {
    charsPerLine,
    linesPerPage,
    paragraphIndent: !!theme.paragraphIndent,
  };

  const firstPageReserve = 4 + (options.hasEpigraph ? 2 : 0) + (options.hasBanner ? 8 : 0);

  const pages: { start: number; end: number }[] = [];
  let pageStart = 0;
  let isFirstPage = true;
  let used = 0;
  let count = 0;

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (!block) continue;
    const lines = estimateBlockLines(block, metrics);
    const reserve = isFirstPage ? firstPageReserve : 0;
    const budget = Math.max(1, linesPerPage - reserve);

    if (count > 0 && used + lines > budget) {
      pages.push({ start: pageStart, end: i });
      pageStart = i;
      isFirstPage = false;
      used = 0;
      count = 0;
    }

    used += lines;
    count += 1;
  }

  pages.push({ start: pageStart, end: blocks.length });

  return pages;
}

function otherItemTitle(item: ReadingItem): string {
  if (item.kind === 'chapter') return item.chapter.title;
  if (item.kind === 'title') return 'Title page';
  if (item.kind === 'half-title') return 'Half-title page';
  if (item.kind === 'part') return `Part ${item.part.number}: ${item.part.title.trim() || 'Untitled'}`;
  return item.page.label;
}

export function paginateSequence(
  items: ReadingItem[],
  theme: ThemeSettings,
  pageWidth: number,
  pageHeight: number,
): ProofPage[] {
  const pages: ProofPage[] = [];

  for (let seq = 0; seq < items.length; seq++) {
    const item = items[seq];
    if (!item) continue;

    if (item.kind !== 'chapter') {
      pages.push({
        sequenceIndex: seq,
        kind: 'other',
        blockStart: 0,
        blockEnd: -1,
        chapterTitle: otherItemTitle(item),
      });
      continue;
    }

    const chapter = item.chapter;
    const chapterPages = paginateChapter(chapter.content ?? '', theme, pageWidth, pageHeight, {
      hasEpigraph: !!(chapter.epigraph ?? '').trim(),
      hasBanner: resolveHeadingImage(chapter, theme) !== null,
    });

    const firstPageGlobalNumber = pages.length + 1;
    if (theme.rectoChapterStarts && firstPageGlobalNumber % 2 === 0) {
      pages.push({
        sequenceIndex: seq,
        kind: 'other',
        blockStart: 0,
        blockEnd: -1,
        chapterTitle: '',
        isBlank: true,
      });
    }

    for (const range of chapterPages) {
      pages.push({
        sequenceIndex: seq,
        kind: 'chapter',
        blockStart: range.start,
        blockEnd: range.end,
        chapterTitle: chapter.title,
      });
    }
  }

  return pages;
}
