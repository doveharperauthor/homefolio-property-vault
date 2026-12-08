/**
 * splitOffset.ts — Step 8 (Chapters redesign, split mode).
 *
 * Pure helpers converting between:
 *   rawOffset     — an index into rawText (the textarea string)
 *   contentOffset — an index into chapter.content
 *
 * The conversion mirrors chapterDetector.ts exactly: it reuses
 * isChapterHeadingLine / stripHeadingMarkers / extractFrontMatter, and a
 * test cross-checks the assembled content against detectChapters output,
 * so any detector drift fails loudly instead of silently mis-splitting.
 *
 * Content model per chapter: content is the concatenation of 1–2 raw
 * pieces — an optional pre-heading prefix (text before the first heading,
 * folded into chapter 1) and the body (rest lines joined with "\n",
 * trimmed). The '\n\n' between prefix and body is INSERTED by the
 * detector, so it has no raw position: content offsets inside it map to
 * the body start, and raw offsets in the heading/epigraph/subtitle gap
 * map to the body start too.
 */

import {
  detectChapters,
  extractFrontMatter,
  fencedLineFlags,
  isChapterHeadingLine,
  stripHeadingMarkers,
} from './chapterDetector';
import type { Chapter } from './types';

export interface RawPiece {
  rawStart: number; // first content char in rawText
  rawEnd: number; // one past the last content char in rawText
  contentStart: number; // where this piece starts in chapter.content
}

export interface ChapterRawMap {
  title: string;
  occurrence: number; // nth chapter with this title (0-based)
  pieces: RawPiece[];
  contentLength: number;
  content: string; // assembled content — must equal detectChapters' content
}

interface RawLine {
  text: string;
  start: number; // index of the line's first char in rawText
  end: number; // one past the line's last char (excludes the '\n')
}

function splitLines(text: string): RawLine[] {
  const parts = text.split('\n');
  const lines: RawLine[] = [];
  let pos = 0;
  for (const part of parts) {
    lines.push({ text: part, start: pos, end: pos + part.length });
    pos += part.length + 1;
  }
  return lines;
}

function firstNonWs(text: string, from: number, to: number): number {
  for (let i = from; i < to; i++) {
    if (/\S/.test(text[i] ?? '')) return i;
  }
  return -1;
}

function lastNonWs(text: string, from: number, to: number): number {
  for (let i = to - 1; i >= from; i--) {
    if (/\S/.test(text[i] ?? '')) return i;
  }
  return -1;
}

/**
 * Raw ranges of one chapter's content pieces, built by walking the raw
 * lines the same way detectChapters walks them.
 */
export function buildChapterRawMaps(rawText: string): ChapterRawMap[] {
  const lines = splitLines(rawText);

  // Segments: same loop as detectChapters.
  interface Segment {
    heading: string;
    lines: RawLine[];
  }
  const segments: Segment[] = [];
  let current: Segment | null = null;
  const fenced = fencedLineFlags(lines.map((l) => l.text));
  lines.forEach((line, i) => {
    const t = line.text.trim();
    if (!fenced[i] && isChapterHeadingLine(line.text)) {
      if (current !== null) segments.push(current);
      current = { heading: stripHeadingMarkers(t), lines: [] };
    } else {
      if (current === null) current = { heading: '', lines: [] };
      current.lines.push(line);
    }
  });
  if (current !== null) segments.push(current);

  // No headings at all: detectChapters folds the whole trimmed text into
  // one fallback chapter ('Chapter 1').
  const headed = segments.filter((s) => s.heading !== '');
  if (headed.length === 0) {
    const trimmed = rawText.trim();
    if (trimmed === '') return [];
    const start = firstNonWs(rawText, 0, rawText.length);
    const end = lastNonWs(rawText, 0, rawText.length);
    return [
      {
        title: 'Chapter 1',
        occurrence: 0,
        pieces: [{ rawStart: start, rawEnd: end + 1, contentStart: 0 }],
        contentLength: trimmed.length,
        content: trimmed,
      },
    ];
  }

  // Text before the first heading folds into the first real chapter.
  let pendingPre: { text: string; rawStart: number; rawEnd: number } | null = null;
  const maps: ChapterRawMap[] = [];
  const titleCounts = new Map<string, number>();

  for (const seg of segments) {
    if (seg.heading === '') {
      const joined = seg.lines.map((l) => l.text).join('\n');
      const contentStr = joined.trim();
      if (contentStr === '') continue;
      const spanStart = seg.lines[0]?.start ?? 0;
      const spanEnd = seg.lines[seg.lines.length - 1]?.end ?? 0;
      const start = firstNonWs(rawText, spanStart, spanEnd);
      const end = lastNonWs(rawText, spanStart, spanEnd);
      pendingPre = { text: contentStr, rawStart: start, rawEnd: end + 1 };
      continue;
    }

    // Mirror detectChapters: front matter is read only from lines before the
    // first fence, so fenced text is never lifted as epigraph or subtitle.
    const segFenced = fencedLineFlags(seg.lines.map((l) => l.text));
    const firstFence = segFenced.indexOf(true);
    const head = firstFence < 0 ? seg.lines : seg.lines.slice(0, firstFence);
    const tail = firstFence < 0 ? [] : seg.lines.slice(firstFence);
    const fm = extractFrontMatter(head.map((l) => l.text));
    // Map the surviving head strings back to their RawLines, in order.
    // extractFrontMatter only drops lines, never reorders or duplicates. Tail
    // lines are appended as-is, so a dropped head line cannot match a tail line.
    const restLines: RawLine[] = [];
    let restIdx = 0;
    for (const line of head) {
      if (restIdx < fm.rest.length && line.text === fm.rest[restIdx]) {
        restLines.push(line);
        restIdx++;
      }
    }
    for (const line of tail) restLines.push(line);

    let bodyText = '';
    let bodyStart = -1;
    let bodyEnd = -1;
    if (restLines.length > 0) {
      const spanStart = restLines[0]?.start ?? 0;
      const spanEnd = restLines[restLines.length - 1]?.end ?? 0;
      bodyStart = firstNonWs(rawText, spanStart, spanEnd);
      bodyEnd = lastNonWs(rawText, spanStart, spanEnd);
      if (bodyStart >= 0 && bodyEnd >= 0) {
        bodyText = rawText.slice(bodyStart, bodyEnd + 1);
      }
    }

    const pieces: RawPiece[] = [];
    let content = '';
    if (pendingPre !== null) {
      pieces.push({ rawStart: pendingPre.rawStart, rawEnd: pendingPre.rawEnd, contentStart: 0 });
      content += pendingPre.text + '\n\n';
      pendingPre = null;
    }
    if (bodyText !== '') {
      pieces.push({ rawStart: bodyStart, rawEnd: bodyEnd + 1, contentStart: content.length });
      content += bodyText;
    }

    const occurrence = titleCounts.get(seg.heading) ?? 0;
    titleCounts.set(seg.heading, occurrence + 1);
    maps.push({
      title: seg.heading,
      occurrence,
      pieces,
      contentLength: content.length,
      content,
    });
  }

  return maps;
}

/** Occurrence of a state chapter's title among same-title state chapters. */
function stateOccurrence(chapters: Chapter[], id: string): number {
  const title = chapters.find((c) => c.id === id)?.title.trim() ?? '';
  let n = 0;
  for (const c of chapters) {
    if (c.id === id) return n;
    if ((c.title.trim() ?? '') === title) n++;
  }
  return 0;
}

/**
 * Raw map for one state chapter, matched to its live segment by title +
 * occurrence (chapter ids regenerate on every parse, so title + occurrence
 * is the stable key — same rule as ManuscriptPanel's findByTitleOccurrence).
 * Falls back to position when there is exactly one state chapter and one
 * live chapter (the no-headings fallback renames the title).
 */
export function getChapterRawMap(
  rawText: string,
  chapters: Chapter[],
  chapterId: string,
): ChapterRawMap | null {
  const maps = buildChapterRawMaps(rawText);
  if (maps.length === 0) return null;
  const stateChapter = chapters.find((c) => c.id === chapterId);
  if (!stateChapter) return null;
  const occ = stateOccurrence(chapters, chapterId);
  const byTitle = maps.find((m) => m.title === stateChapter.title.trim() && m.occurrence === occ);
  if (byTitle) return byTitle;
  if (chapters.length === 1 && maps.length === 1) return maps[0] as ChapterRawMap;
  // Last resort: the live chapter list from the detector itself.
  const live = detectChapters(rawText);
  const liveIdx = live.findIndex(
    (c, i) =>
      c.title.trim() === stateChapter.title.trim() &&
      live.slice(0, i).filter((d) => d.title.trim() === stateChapter.title.trim()).length === occ,
  );
  if (liveIdx >= 0) return maps[liveIdx] ?? null;
  return null;
}

/** Textarea caret → chapter.content offset for computeSplitPoint. */
export function rawToContentOffset(map: ChapterRawMap, rawOffset: number): number {
  for (const p of map.pieces) {
    if (rawOffset < p.rawStart) return p.contentStart;
    const len = p.rawEnd - p.rawStart;
    if (rawOffset <= p.rawEnd) return p.contentStart + Math.min(rawOffset - p.rawStart, len);
  }
  return map.contentLength;
}

/** computeSplitPoint result → textarea offset for the marker. */
export function contentToRawOffset(map: ChapterRawMap, contentOffset: number): number {
  const c = Math.max(0, Math.min(contentOffset, map.contentLength));
  for (const p of map.pieces) {
    const len = p.rawEnd - p.rawStart;
    if (c < p.contentStart) return p.rawStart;
    if (c < p.contentStart + len) return p.rawStart + (c - p.contentStart);
  }
  const last = map.pieces[map.pieces.length - 1];
  return last ? last.rawEnd : 0;
}
