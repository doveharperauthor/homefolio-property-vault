import type { FormattedSpan, TextStyle, ImageAlignment, InlineImageToken } from './types';

const word = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}]/u.test(c);
const styleOf = (n: number): TextStyle => (n >= 3 ? 'bolditalic' : n === 2 ? 'bold' : 'italic');

const mix = (a: TextStyle, b: TextStyle): TextStyle => {
  if (a === 'code' || b === 'code') return 'code';
  const bold = a.includes('bold') || b.includes('bold');
  const ital = a.includes('italic') || b.includes('italic');
  return bold ? (ital ? 'bolditalic' : 'bold') : ital ? 'italic' : 'normal';
};

// append, merging with previous span when style+url match
function push(out: FormattedSpan[], s: FormattedSpan): void {
  const last = out[out.length - 1];
  if (last && last.style === s.style && last.url === s.url) last.text += s.text;
  else out.push(s);
}

// index of a closing backtick run of exactly `n` backticks at or after `from`, or -1
function findCodeClose(text: string, from: number, n: number): number {
  let j = from;
  while (j < text.length) {
    if (text[j] !== '`') { j++; continue; }
    let m = 1;
    while (text[j + m] === '`') m++;
    if (m === n) return j;
    j += m;
  }
  return -1;
}

// longest-first search for a closing run of `c` with valid (non-space-edged) content
function findClose(text: string, from: number, c: string, run: number): { len: number; at: number } | null {
  for (let len = Math.min(run, 3); len >= 1; len--) {
    let j = from;
    while (j < text.length) {
      if (text[j] === '\\') { j += 2; continue; }
      if (text[j] === '`') {
        // a code span hides its content from emphasis matching
        let n = 1;
        while (text[j + n] === '`') n++;
        const k = findCodeClose(text, j + n, n);
        j = k === -1 ? j + n : k + n;
        continue;
      }
      if (text[j] !== c) { j++; continue; }
      let n = 1;
      while (text[j + n] === c) n++;
      const inner = text.slice(from, j);
      const intra = c === '_' && word(text[j - 1]) && word(text[j + n]);
      if (n >= len && inner.length > 0 && !/^\s|\s$/.test(inner) && !intra) return { len, at: j };
      j += n;
    }
  }
  return null;
}

function scan(text: string, base: TextStyle, out: FormattedSpan[]): void {
  let buf = '';
  let i = 0;
  const flush = (): void => { if (buf) { push(out, { text: buf, style: base }); buf = ''; } };
  while (i < text.length) {
    const c = text[i]!;
    // escaped markers are literal
    if (c === '\\' && (text[i + 1] === '*' || text[i + 1] === '_' || text[i + 1] === '#' || text[i + 1] === '`')) { buf += text[i + 1]!; i += 2; continue; }
    // bare URLs
    if (c === 'h' && !word(text[i - 1]) && /^https?:\/\//.test(text.slice(i))) {
      let j = i;
      while (j < text.length && !/\s/.test(text[j]!)) j++;
      let end = j;
      while (end > i && '.,;:!?)'.includes(text[end - 1]!)) end--;
      if (end > i + 7) {
        const url = text.slice(i, end);
        flush();
        push(out, { text: url, style: base, url });
        i = end;
        continue;
      }
    }
    // backtick run: code span with literal content; the closer must be a run of the same length
    if (c === '`') {
      let run = 1;
      while (text[i + run] === '`') run++;
      const close = findCodeClose(text, i + run, run);
      if (close !== -1) {
        flush();
        push(out, { text: text.slice(i + run, close), style: mix(base, 'code') });
        i = close + run;
        continue;
      }
      buf += text.slice(i, i + run); // unmatched: literal
      i += run;
      continue;
    }
    if (c === '*' || c === '_') {
      let run = 1;
      while (text[i + run] === c) run++;
      const intra = c === '_' && word(text[i - 1]) && word(text[i + run]);
      const m = intra ? null : findClose(text, i + run, c, run);
      if (m) {
        buf += text.slice(i, i + run - m.len); // leftover opener chars stay literal
        flush();
        scan(text.slice(i + run, m.at), mix(base, styleOf(m.len)), out);
        i = m.at + m.len;
        continue;
      }
      buf += text.slice(i, i + run); // unmatched / intraword: literal
      i += run;
      continue;
    }
    buf += c;
    i++;
  }
  flush();
}

export function parseInlineFormatting(text: string): FormattedSpan[] {
  const out: FormattedSpan[] = [];
  scan(text, 'normal', out);
  return out;
}

// escape text outside generated tags (XHTML-safe)
const escHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function markdownToHtmlInline(text: string): string {
  return parseInlineFormatting(text)
    .map((s) => {
      const body = escHtml(s.text);
      if (s.style === 'code') return `<code>${body}</code>`;
      const core = s.url !== undefined ? `<a href="${escHtml(s.url)}">${body}</a>` : body;
      const b = s.style.includes('bold');
      const i = s.style.includes('italic');
      return `${b ? '<strong>' : ''}${i ? '<em>' : ''}${core}${i ? '</em>' : ''}${b ? '</strong>' : ''}`;
    })
    .join('');
}

// look-alikes -> canonical Unicode (never ASCII)
const uniMap: Record<string, string> = {
  '\u201A': '\u2018', '\u201B': '\u2019', '\u201E': '\u201C', '\u201F': '\u201D',
  '\u2015': '\u2014', '\u2012': '\u2013', '\u22EF': '\u2026',
  '\u2007': '\u00A0', '\u202F': '\u00A0',
};

export function normalizeImportedText(text: string): string {
  let s = text.replace(/[\u00AD\u200B]/g, '');
  s = s.replace(/[\u201A\u201B\u201E\u201F\u2015\u2012\u22EF\u2007\u202F]/g, (c) => uniMap[c] ?? c);
  s = s.replace(/(^|\n\n)(\t+)/g, (_m, p: string, tabs: string) => p + '  '.repeat(tabs.length));
  return s.replace(/\t/g, ' ');
}

export function parseSubheadLine(line: string): { level: 2 | 3; text: string } | null {
  const m = /^(#{2,3}) (.+)$/.exec(line.trim());
  if (!m) return null;
  const text = (m[2] ?? '').trim();
  if (!text) return null;
  return { level: m[1] === '##' ? 2 : 3, text };
}

// ─── Inline image tokens ─────────────────────────────────────────────────────
//
// Canonical token shape: ![alt](image:id "caption"){align=x}
// - alt: required, any chars except `]`
// - id: [A-Za-z0-9_-]+
// - "caption" part: optional; inner content allows escaped quotes (\") so a
//   literal double quote in a caption can round-trip through format/parse.
// - {align=...} part: optional on parse (defaults to 'center'); an unknown
//   align value is a parse failure (null), never silently coerced.
// The `image:` scheme is what distinguishes this from an ordinary markdown
// image (`![alt](http://...)`) or a plain link (`[text](url)`), both of
// which must NOT match.

const ALIGN_VALUES: ReadonlySet<ImageAlignment> = new Set(['left', 'center', 'right', 'full']);

export const INLINE_IMAGE_PATTERN: RegExp =
  /^\s*!\[((?:[^\]\\]|\\.)+)\]\(image:([A-Za-z0-9_-]+)(?:\s+"((?:[^"\\]|\\.)*)")?\)(?:\{align=([A-Za-z0-9_-]+)\})?\s*$/;

function unescapeCaption(raw: string): string {
  return raw.replace(/\\(.)/g, '$1');
}

function escapeCaption(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function unescapeAltText(raw: string): string {
  return raw.replace(/\\(.)/g, '$1');
}

function escapeAltText(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/\]/g, '\\]');
}

export function parseInlineImageToken(text: string): InlineImageToken | null {
  const match = INLINE_IMAGE_PATTERN.exec(text.trim());
  if (!match) return null;
  const [, rawAltText, imageId, rawCaption, rawAlign] = match;
  if (rawAltText === undefined || rawAltText.length === 0) return null;
  if (imageId === undefined) return null;

  let alignment: ImageAlignment = 'center';
  if (rawAlign !== undefined) {
    if (!ALIGN_VALUES.has(rawAlign as ImageAlignment)) return null;
    alignment = rawAlign as ImageAlignment;
  }

  const altText = unescapeAltText(rawAltText);
  const caption = rawCaption !== undefined ? unescapeCaption(rawCaption) : undefined;

  return {
    imageId,
    altText,
    ...(caption !== undefined ? { caption } : {}),
    alignment,
  };
}

// Split chapter text into render blocks: blank-line-separated paragraphs,
// AND any single line that (trimmed) parses as a standalone image token is
// split out into its own block, even with no blank line around it. A token
// buried mid-sentence (other text on the same line) stays part of that line.
export function splitContentBlocks(content: string): string[] {
  const paragraphs = content.split(/\n\s*\n/);
  const blocks: string[] = [];
  for (const paragraph of paragraphs) {
    const lines = paragraph.split('\n');
    let buf: string[] = [];
    const flushBuf = (): void => {
      // Drop whitespace-only blocks: splitParagraphs (the old input) filtered
      // empties, and an empty block would render as a stray empty <p>.
      if (buf.length > 0 && buf.join('\n').trim().length > 0) {
        blocks.push(buf.join('\n'));
      }
      buf = [];
    };
    for (const line of lines) {
      if (parseInlineImageToken(line.trim())) {
        flushBuf();
        blocks.push(line);
      } else {
        buf.push(line);
      }
    }
    flushBuf();
  }
  return blocks;
}

export function extractInlineImageTokens(content: string): InlineImageToken[] {
  const blocks = splitContentBlocks(content);
  const tokens: InlineImageToken[] = [];
  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    const token = parseInlineImageToken(trimmed);
    if (token) tokens.push(token);
  }
  return tokens;
}

export function formatInlineImageToken(token: InlineImageToken): string {
  const captionPart = token.caption && token.caption.length > 0 ? ` "${escapeCaption(token.caption)}"` : '';
  return `![${escapeAltText(token.altText)}](image:${token.imageId}${captionPart}){align=${token.alignment}}`;
}

export function appendImageTokenToChapter(content: string, token: string): string {
  const trimmedContent = content.replace(/\s+$/, '');
  if (trimmedContent.length === 0) return token;
  return `${trimmedContent}\n\n${token}`;
}

export function replaceInlineImageTokenAt(
  content: string,
  index: number,
  expectedImageId: string,
  newToken: string,
): string | null {
  if (!Number.isInteger(index) || index < 0) return null;

  let offset = 0;
  let occurrence = 0;

  while (offset <= content.length) {
    const newlineIndex = content.indexOf('\n', offset);
    const lineEnd = newlineIndex === -1 ? content.length : newlineIndex;
    const rawLine = content.slice(offset, lineEnd);
    const line = rawLine.replace(/\r$/, '');
    const parsedToken = parseInlineImageToken(line.trim());

    if (parsedToken) {
      if (occurrence === index) {
        if (parsedToken.imageId !== expectedImageId) return null;
        const start = offset + (line.length - line.trimStart().length);
        const end = offset + line.trimEnd().length;
        return content.slice(0, start) + newToken + content.slice(end);
      }
      occurrence += 1;
    }

    if (newlineIndex === -1) break;
    offset = newlineIndex + 1;
  }

  return null;
}