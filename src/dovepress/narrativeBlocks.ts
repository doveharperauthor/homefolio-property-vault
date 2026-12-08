import type { InlineImageToken } from './types';
import { parseInlineImageToken, parseSubheadLine } from './markdownInline';
import { fenceOpenRun, findFenceClose, isSceneBreakLine } from './chapterDetector';

export type NarrativeBlock =
  | { kind: 'paragraph'; text: string; subhead?: { level: 2 | 3; text: string } | undefined }
  | { kind: 'image'; token: InlineImageToken }
  | { kind: 'scene-break'; text: string }
  | { kind: 'verse'; lines: string[]; stanzas: string[][] }
  | { kind: 'letter'; text: string; paragraphs: string[] }
  | { kind: 'chat'; messages: Array<{ sender: 'left' | 'right' | 'neutral'; text: string }> }
  | { kind: 'blockquote'; text: string; attribution?: string }
  | { kind: 'code'; text: string };

type ChatMessage = { sender: 'left' | 'right' | 'neutral'; text: string };
type NarrativeFence = 'verse' | 'letter' | 'chat';

const NARRATIVE_FENCES: ReadonlyArray<NarrativeFence> = ['verse', 'letter', 'chat'];
const FENCE_MARKER = '```';

function matchNarrativeFence(trimmedLine: string): NarrativeFence | null {
  for (const language of NARRATIVE_FENCES) {
    if (trimmedLine === FENCE_MARKER + language) return language;
  }
  return null;
}

function isClosingFence(trimmedLine: string): boolean {
  return trimmedLine === FENCE_MARKER;
}

export function parseVerseBody(body: string): { lines: string[]; stanzas: string[][] } {
  const trimmedLines = body.split('\n').map((line) => line.replace(/\s+$/, ''));

  let end = trimmedLines.length;
  while (end > 0 && trimmedLines[end - 1] === '') end -= 1;

  const lines: string[] = [];
  const stanzas: string[][] = [];
  let currentStanza: string[] = [];

  for (let i = 0; i < end; i += 1) {
    const line = trimmedLines[i] ?? '';
    if (line === '') {
      if (currentStanza.length > 0) {
        stanzas.push(currentStanza);
        currentStanza = [];
      }
      continue;
    }
    currentStanza.push(line);
    lines.push(line);
  }

  if (currentStanza.length > 0) stanzas.push(currentStanza);

  return { lines, stanzas };
}

export function parseLetterBody(body: string): { text: string; paragraphs: string[] } {
  const lines = body.split('\n');

  let start = 0;
  let end = lines.length;
  while (start < end && lines[start]?.trim() === '') start += 1;
  while (end > start && lines[end - 1]?.trim() === '') end -= 1;

  const text = lines.slice(start, end).join('\n');

  const paragraphs: string[] = [];
  let currentParagraph: string[] = [];

  for (const line of text === '' ? [] : text.split('\n')) {
    if (line.trim() === '') {
      if (currentParagraph.length > 0) {
        paragraphs.push(currentParagraph.join('\n'));
        currentParagraph = [];
      }
      continue;
    }
    currentParagraph.push(line);
  }

  if (currentParagraph.length > 0) paragraphs.push(currentParagraph.join('\n'));

  return { text, paragraphs };
}

export function parseChatBody(body: string): ChatMessage[] {
  const messages: ChatMessage[] = [];

  for (const line of body.split('\n')) {
    if (line.trim() === '') continue;
    if (line.startsWith('< ')) {
      messages.push({ sender: 'left', text: line.slice(2) });
    } else if (line.startsWith('> ')) {
      messages.push({ sender: 'right', text: line.slice(2) });
    } else {
      messages.push({ sender: 'neutral', text: line });
    }
  }

  return messages;
}

function isQuoteLine(line: string): boolean {
  return line.startsWith('> ') || line.trim() === '>';
}

// A quote needs at least one real '> ' line; a lone bare '>' is ordinary text.
function isQuoteRun(lines: string[]): boolean {
  return lines.length > 0 && lines.every(isQuoteLine) && lines.some((line) => line.startsWith('> '));
}

function trimEmptyEdges(lines: string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && (lines[start] ?? '').trim() === '') start += 1;
  while (end > start && (lines[end - 1] ?? '').trim() === '') end -= 1;
  return lines.slice(start, end);
}

function classifySegment(segment: string): NarrativeBlock {
  const imageToken: InlineImageToken | null = parseInlineImageToken(segment.trim());
  if (imageToken) {
    return { kind: 'image', token: imageToken };
  }

  if (isSceneBreakLine(segment)) {
    return { kind: 'scene-break', text: segment.trim() };
  }

  const nonEmptyLines = segment.split('\n').filter((line) => line.trim() !== '');
  if (isQuoteRun(nonEmptyLines)) {
    const quoteLines = trimEmptyEdges(
      nonEmptyLines.map((line) => (line.trim() === '>' ? '' : line.slice(2))),
    );
    const lastLine = quoteLines[quoteLines.length - 1] ?? '';
    if (lastLine.startsWith('--') || lastLine.startsWith('—')) {
      const attribution = lastLine.replace(/^[—–-]+\s*/, '').trim();
      return {
        kind: 'blockquote',
        text: trimEmptyEdges(quoteLines.slice(0, -1)).join('\n'),
        attribution,
      };
    }
    return { kind: 'blockquote', text: quoteLines.join('\n') };
  }

  return { kind: 'paragraph', text: segment };
}

// Display-level unescape for code fence bodies. Removes the backslash from a
// line-start `\#` (our heading-line escape, optionally indented) and from
// Scrivener's placeholder escape `\<$`. Other `\<` (e.g. regex `\<word\>`),
// mid-line `\#`, and `\\<$` are genuine code and left alone, which also keeps
// this idempotent. Stored content is never rewritten. Accepted trade-off: a
// genuine code line starting with `\#` (e.g. LaTeX) also loses its backslash;
// that is the price of repairing books imported before the import-side fix.
function unescapeCodeFenceText(text: string): string {
  return text
    .split('\n')
    .map((line) => line.replace(/^(\s*)\\#/, '$1#'))
    .join('\n')
    .replace(/\\<\$/g, (m: string, offset: number, s: string) => (s[offset - 1] === '\\' ? m : '<$'));
}

function buildFencedBlock(fence: NarrativeFence, body: string): NarrativeBlock {
  switch (fence) {
    case 'verse': {
      const { lines, stanzas } = parseVerseBody(body);
      return { kind: 'verse', lines, stanzas };
    }
    case 'letter': {
      const { text, paragraphs } = parseLetterBody(body);
      return { kind: 'letter', text, paragraphs };
    }
    case 'chat':
      return { kind: 'chat', messages: parseChatBody(body) };
  }
}

export function parseContentBlocks(content: string): NarrativeBlock[] {
  const normalized = content.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const blocks: NarrativeBlock[] = [];
  let buffer: string[] = [];
  let codeFenceOpen = false;
  let segmentInCode = false;

  const flushBuffer = (): void => {
    if (buffer.length === 0) return;
    const segment = buffer.join('\n');
    buffer = [];
    if (segment.trim() === '') return;
    const block = classifySegment(segment);
    if (block.kind === 'paragraph' && !segmentInCode) {
      const segLines = segment.split('\n');
      const sh = parseSubheadLine(segLines[0] ?? '');
      if (sh) {
        blocks.push({ kind: 'paragraph', text: sh.text, subhead: sh });
        const rest = segLines.slice(1).join('\n').trim();
        if (rest !== '') blocks.push(classifySegment(rest));
        return;
      }
    }
    blocks.push(block);
  };

  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? '';
    const trimmedLine = line.trim();
    const fence = matchNarrativeFence(trimmedLine);

    if (fence !== null) {
      let closingIndex = -1;
      for (let probe = index + 1; probe < lines.length; probe += 1) {
        const probeTrimmed = lines[probe]?.trim() ?? '';
        if (matchNarrativeFence(probeTrimmed) !== null) {
          // A new fence opener before any closer: this fence is unclosed.
          // Leave closingIndex at -1 so the unclosed branch runs.
          break;
        }
        if (isClosingFence(probeTrimmed)) {
          closingIndex = probe;
          break;
        }
      }

      if (closingIndex === -1) {
        // No closing fence anywhere in the rest of the chapter: treat the
        // opener line as ordinary text and let normal line-by-line parsing
        // continue. Paragraphs, scene breaks, images, quotes, and any later
        // (unrelated) fences are still recognised individually instead of
        // being swallowed into one block.
        if (buffer.length === 0) segmentInCode = codeFenceOpen;
        buffer.push(line);
        index += 1;
        continue;
      }

      flushBuffer();
      const body = lines.slice(index + 1, closingIndex).join('\n');
      blocks.push(buildFencedBlock(fence, body));
      index = closingIndex + 1;
      continue;
    }

    // A plain ``` fence (optional language tag) with a closer is a code block:
    // the body is literal and never reaches the markdown classifiers. Without
    // a closer the opener falls through as ordinary paragraph text, so an
    // unclosed fence cannot swallow the chapter.
    const openRun = fenceOpenRun(trimmedLine);
    if (openRun > 0) {
      const codeClose = findFenceClose(lines, index, openRun);
      if (codeClose !== -1) {
        flushBuffer();
        blocks.push({ kind: 'code', text: unescapeCodeFenceText(lines.slice(index + 1, codeClose).join('\n')) });
        index = codeClose + 1;
        continue;
      }
    }

    if (trimmedLine === '') {
      flushBuffer();
      index += 1;
      continue;
    }

    // Parity with splitContentBlocks: a single line that (trimmed) parses as
    // a standalone image token is its own block, even with no blank line
    // around it. A token buried mid-sentence stays part of that line.
    const imageToken = parseInlineImageToken(trimmedLine);
    if (imageToken) {
      flushBuffer();
      blocks.push({ kind: 'image', token: imageToken });
      index += 1;
      continue;
    }

    // A quote directly followed by a non-quote line ends the quote: flush it
    // so the following line starts its own block.
    if (isQuoteRun(buffer) && !isQuoteLine(line)) {
      flushBuffer();
    }

    // A real quote line ("> text", not a bare ">") arriving while the buffer
    // holds plain paragraph text ends that paragraph: flush so the quote
    // starts its own block. No flush inside unclosed-fence fallback text
    // (the buffer holds a fence opener): those lines are ordinary text,
    // not a paragraph followed by a quote.
    if (
      line.startsWith('> ') &&
      buffer.length > 0 &&
      !isQuoteRun(buffer) &&
      !buffer.some((buffered) => matchNarrativeFence(buffered.trim()) !== null)
    ) {
      flushBuffer();
    }

    if (buffer.length === 0) segmentInCode = codeFenceOpen;
    buffer.push(line);
    if (trimmedLine.startsWith('```') && matchNarrativeFence(trimmedLine) === null) {
      codeFenceOpen = !codeFenceOpen;
    }
    index += 1;
  }

  flushBuffer();
  return blocks;
}

export function splitIntoNarrativeBlocks(content: string): NarrativeBlock[] {
  return parseContentBlocks(content);
}
