// @ts-nocheck -- imported DovePress code; type-clean under its original tsconfig, not the template strict flags.
import { Chapter } from './types';
import mammoth from 'mammoth';

// ---------------------------------------------------------------------------
// Chapter heading regex
// ---------------------------------------------------------------------------
const HEADING_RE =
  /^(chapter\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|[ivxlcdm]+)|prologue|epilogue|part\s+(one|two|three|four|five|\d+)|interlude|preface|introduction|afterword|acknowledgements?|dedication)/i;

// ---------------------------------------------------------------------------
// Scene-break regex
// ---------------------------------------------------------------------------
const SCENE_BREAK_LINE_RE = /^(\s*(\*\s*){1,3}\s*|\s*#{1,3}\s*|\s*-{3,}\s*)$/;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function makeId(): string {
  return 'ch-' + Date.now() + Math.random();
}

// ---------------------------------------------------------------------------
// detectChapters
// ---------------------------------------------------------------------------
export function detectChapters(text: string): Chapter[] {
  const lines = text.split('\n');

  // Collect segments: each segment = { heading, lines[] }
  const segments: Array<{ heading: string; lines: string[] }> = [];
  let current: { heading: string; lines: string[] } | null = null;

  for (const line of lines) {
    // A label line like "Dedication:" is not a chapter heading.
    if (HEADING_RE.test(line.trim()) && !line.trim().endsWith(':')) {
      // Save previous segment
      if (current !== null) {
        segments.push(current);
      }
      current = { heading: line.trim(), lines: [] };
    } else {
      if (current === null) {
        // Text before first heading
        current = { heading: '', lines: [] };
      }
      current.lines.push(line);
    }
  }
  // Push final segment
  if (current !== null) {
    segments.push(current);
  }

  // Fallback: no headings found
  if (segments.length === 0 || (segments.length === 1 && segments[0].heading === '')) {
    return [
      {
        id: makeId(),
        title: 'Chapter One',
        content: text,
        order: 0,
      },
    ];
  }

  const chapters: Chapter[] = [];
  let order = 0;
  // Text before the first heading (a dedication, epigraph, or title line)
  // is not a chapter — fold it into the first real chapter so the table
  // of contents stays clean and no text is lost.
  let pendingPreHeading = '';

  for (const seg of segments) {
    if (seg.heading === '') {
      const contentStr = seg.lines.join('\n').trim();
      if (contentStr) pendingPreHeading = contentStr;
      continue;
    }
    const body = (pendingPreHeading ? pendingPreHeading + '\n\n' : '') + seg.lines.join('\n').trim();
    pendingPreHeading = '';
    chapters.push({
      id: makeId(),
      title: seg.heading,
      content: body,
      order: order++,
    });
  }
  // Only pre-heading text and nothing else: keep it as a single chapter.
  if (chapters.length === 0 && pendingPreHeading) {
    chapters.push({
      id: makeId(),
      title: 'Chapter One',
      content: pendingPreHeading,
      order: order++,
    });
  }

  return chapters;
}

// ---------------------------------------------------------------------------
// parseDocx
// ---------------------------------------------------------------------------
export async function parseDocx(file: File): Promise<string> {
  const arrayBuffer = await file.arrayBuffer();
  const result = await mammoth.extractRawText({ arrayBuffer });
  return result.value;
}

// ---------------------------------------------------------------------------
// parseTextFile
// ---------------------------------------------------------------------------
export function parseTextFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      resolve((e.target?.result as string) ?? '');
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

// ---------------------------------------------------------------------------
// detectSceneBreaks
// ---------------------------------------------------------------------------
export function detectSceneBreaks(text: string): number[] {
  const offsets: number[] = [];
  const lines = text.split('\n');
  let charOffset = 0;

  for (const line of lines) {
    if (SCENE_BREAK_LINE_RE.test(line)) {
      offsets.push(charOffset);
    }
    charOffset += line.length + 1; // +1 for the '\n'
  }

  return offsets;
}
