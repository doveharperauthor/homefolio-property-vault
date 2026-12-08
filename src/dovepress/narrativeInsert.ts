// Pure helpers that build narrative snippets (poem, letter, text messages, quote, scene break)
// in the fence formats parsed by narrativeBlocks.ts, plus cursor insertion and fence checks.

import { fencedLineFlags, isChapterHeadingLine } from './chapterDetector';

export type FenceKind = 'verse' | 'letter' | 'chat';

const wrapFence = (kind: FenceKind, body: string): string =>
  '\n\n```' + kind + '\n' + body + '\n```\n\n';

const oneLine = (s: string): string => s.replace(/\s*[\r\n]+\s*/g, ' ').trim();

// A body line that looks like a fence would close the block early when parsed.
// Prefixing a zero-width space keeps it invisible but defeats the fence test.
const ZWSP = '\u200B';
const escapeFence = (line: string): string => (/^\s*```/.test(line) ? ZWSP + line : line);

export function buildVerseSnippet(lines: string[]): string {
  const out = [...lines];
  while (out.length > 0 && (out[out.length - 1] ?? '').trim() === '') out.pop();
  if (out.length === 0) return '';
  return wrapFence('verse', out.map(escapeFence).join('\n'));
}

export function buildLetterSnippet(greeting: string, body: string, signOff: string): string {
  const b = body.replace(/\r\n?/g, '\n').trim();
  if (!b) return '';
  const parts: string[] = [];
  if (greeting.trim()) parts.push(greeting.trim());
  parts.push(b);
  if (signOff.trim()) parts.push(signOff.trim());
  return wrapFence('letter', parts.join('\n\n').split('\n').map(escapeFence).join('\n'));
}

export function buildChatSnippet(messages: Array<{ speaker: string; text: string }>): string {
  const rows: string[] = [];
  for (const m of messages) {
    const text = escapeFence(oneLine(m.text));
    if (!text) continue;
    rows.push(m.speaker === 'left' ? '< ' + text : m.speaker === 'right' ? '> ' + text : text);
  }
  if (rows.length === 0) return '';
  return wrapFence('chat', rows.join('\n'));
}

export function buildQuoteSnippet(quote: string, attribution: string): string {
  const q = quote.trim();
  if (!q) return '';
  const lines = q.split(/\r?\n/).map((l) => '> ' + l);
  const a = oneLine(attribution);
  if (a) lines.push('— ' + a);
  return '\n\n' + lines.join('\n') + '\n\n';
}

export function buildSceneBreakSnippet(): string {
  return '\n\n***\n\n';
}

export function insertAtCursor(
  text: string,
  cursor: number,
  snippet: string,
): { text: string; cursorAfter: number } {
  const pos = Math.max(0, Math.min(text.length, Number.isFinite(cursor) ? cursor : text.length));
  return {
    text: text.slice(0, pos) + snippet + text.slice(pos),
    cursorAfter: pos + snippet.length,
  };
}

export function findUnclosedFences(content: string): Array<{ kind: FenceKind; line: number }> {
  const result: Array<{ kind: FenceKind; line: number }> = [];
  let open: { kind: FenceKind; line: number } | null = null;
  const lines = content.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = (lines[i] ?? '').replace(/\r$/, '');
    const t = l.trim();
    if (/^```(verse|letter|chat)$/.test(t)) {
      if (open) result.push(open);
      open = { kind: t.slice(3) as FenceKind, line: i + 1 };
    } else if (t === '```') {
      open = null;
    }
  }
  if (open) result.push(open);
  return result;
}

export function unclosedFenceWarning(kind: FenceKind): string {
  if (kind === 'verse') return 'This poem has no ending line. Fix it?';
  if (kind === 'letter') return 'This letter has no ending line. Fix it?';
  return 'These text messages have no ending line. Fix it?';
}

export function splitEpigraph(value: string): { quote: string; attribution: string } {
  const v = value.trim();
  if (v.startsWith('"')) {
    const idx = v.lastIndexOf('" — ');
    if (idx > 0) {
      return { quote: v.slice(1, idx), attribution: v.slice(idx + 4).trim() };
    }
    if (v.length >= 2 && v.endsWith('"')) return { quote: v.slice(1, -1), attribution: '' };
    return { quote: v.slice(1), attribution: '' };
  }
  const idx = v.lastIndexOf(' — ');
  if (idx > 0) return { quote: v.slice(0, idx).trim(), attribution: v.slice(idx + 3).trim() };
  return { quote: v, attribution: '' };
}

// Start offsets (in the original string) of every chapter heading line.
// Text is split on '\n' only, so a trailing '\r' stays part of the offsets.
function headingLineStarts(text: string): number[] {
  const starts: number[] = [];
  const lines = text.split('\n');
  const fenced = fencedLineFlags(lines);
  let offset = 0;
  lines.forEach((line, i) => {
    if (!fenced[i] && isChapterHeadingLine(line)) starts.push(offset);
    offset += line.length + 1;
  });
  return starts;
}

function clampCursor(text: string, cursor: number): number {
  return Math.max(0, Math.min(text.length, Number.isFinite(cursor) ? cursor : text.length));
}

// Index of the chapter the cursor is in. A cursor exactly at the start of a heading line
// belongs to that heading's chapter; front matter belongs to chapter one (0).
// Returns -1 when the text has no heading lines.
export function chapterIndexAtCursor(text: string, cursor: number): number {
  const starts = headingLineStarts(text);
  if (starts.length === 0) return -1;
  const c = clampCursor(text, cursor);
  let count = 0;
  for (const s of starts) {
    if (s <= c) count++;
  }
  return Math.max(0, count - 1);
}

// Character span of the cursor's chapter, including its heading line and the epigraph under it.
// The first chapter starts at 0 (so it also covers any front matter before its heading).
export function chapterSpanAtCursor(text: string, cursor: number): { start: number; end: number } {
  const starts = headingLineStarts(text);
  const idx = chapterIndexAtCursor(text, cursor);
  if (idx < 0) return { start: 0, end: text.length };
  const start = idx === 0 ? 0 : (starts[idx] ?? 0);
  const end = starts[idx + 1] ?? text.length;
  return { start, end };
}

export function joinEpigraph(quote: string, attribution: string): string {
  const q = oneLine(quote);
  if (!q) return '';
  const a = oneLine(attribution);
  return a ? `"${q}" — ${a}` : `"${q}"`;
}
