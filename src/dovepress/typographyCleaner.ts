// DovePress typography cleaner: ellipses, dashes, smart quotes, spacing (pure, client-side).
import { INLINE_IMAGE_PATTERN } from './markdownInline';
import { fenceOpenRun, isFenceCloseLine } from './chapterDetector';

const BREAK_LINES = new Set(['*', '**', '***', '* * *', '#', '##', '###', '---', '----', '❧']);
const URL_RE = /\[[^\]]*\]\(([^)\s]+)\)|https?:\/\/\S+/g; // md destination or bare URL
const TOKEN_RE = /!\[(?:[^\]\\]|\\.)+\]\(image:[A-Za-z0-9_-]+(?:\s+"(?:[^"\\]|\\.)*")?\)(?:\{align=[A-Za-z0-9_-]+\})?/g;
const PLACEHOLDER_RE = /\u0001(\d+)\u0001/g;
const DIALECT = /(?:^|(?<=\s))'(?=(?:90s|tis|em|cause|til)\b)/g;
// Inline code span: a run of N backticks, content, then a run of exactly N backticks.
// Opener mirrors markdownInline scan(): a backtick right after `\` is escaped
// (backslash is never itself escaped, so no parity counting); a run may start
// right after an escaped backtick. Closer is NOT escape-aware, matching findCodeClose.
const CODE_SPAN_RE = /(?<!\\)(?<!(?<!\\)`)(`+)(?!`)(.+?)(?<!`)\1(?!`)/g;

// Mirrors NARRATIVE_FENCES / matchNarrativeFence in narrativeBlocks.ts (not exported there).
const NARRATIVE_FENCES = ['verse', 'letter', 'chat'];
function matchNarrativeFence(trimmedLine: string): string | null {
  for (const language of NARRATIVE_FENCES) {
    if (trimmedLine === '```' + language) return language;
  }
  return null;
}
// Mirrors isClosingFence in narrativeBlocks.ts.
function isClosingFence(trimmedLine: string): boolean {
  return trimmedLine === '```';
}
// Mirrors the closing probe in parseContentBlocks: the first bare ``` closes; another narrative
// opener first, or EOF, means unclosed (renderer then treats the opener as ordinary text).
function findNarrativeClose(lines: readonly string[], openIndex: number): number {
  for (let k = openIndex + 1; k < lines.length; k++) {
    const t = (lines[k] ?? '').trim();
    if (matchNarrativeFence(t) !== null) return -1;
    if (isClosingFence(t)) return k;
  }
  return -1;
}
// Index of the last line (inclusive) of the code region opened at openIndex.
// Close rule matches findFenceClose. Where findFenceClose gives up (an info opener whose run is
// >= the current run), the renderer opens a new fence on that line, so we keep protecting and
// adopt its run; we then close where the renderer closes. No closer: region runs to end of input.
function codeRegionEnd(lines: readonly string[], openIndex: number, openRun: number): number {
  let run = openRun;
  for (let k = openIndex + 1; k < lines.length; k++) {
    const t = (lines[k] ?? '').trim();
    if (isFenceCloseLine(t, run)) return k;
    const r = fenceOpenRun(t);
    if (r >= run && t.length > r) run = r;
  }
  return lines.length - 1;
}

export function cleanTypographicText(input: string): { text: string; changes: number } {
  let changes = 0;
  const polish = (line: string): string => {
    if (BREAK_LINES.has(line.trim())) return line; // scene break / heading-only: untouched
    if (INLINE_IMAGE_PATTERN.test(line)) return line; // whole-line image token: untouched
    const urls: string[] = [];
    const stash = (url: string): string => `\u0001${urls.push(url) - 1}\u0001`;
    let s = line.replace(CODE_SPAN_RE, (m: string) => stash(m));
    s = s.replace(TOKEN_RE, (m: string) => stash(m));
    s = s.replace(URL_RE, (m: string, dest?: string) =>
      dest === undefined ? stash(m) : `${m.slice(0, m.length - dest.length - 1)}${stash(dest)})`,
    );
    // 1: ellipses
    s = s.replace(/\. \. \./g, () => { changes += 5; return '…'; });
    s = s.replace(/\.{3}/g, () => { changes += 3; return '…'; });
    // 2: em dashes
    s = s.replace(/-{2,3}/g, (m: string) => { changes += m.length; return '—'; });
    s = s.replace(/(?<=\S) - (?=\S)/g, (m: string, off: number, str: string) => {
      if (/\d/.test(str[off - 1] ?? '') && /\d/.test(str[off + 3] ?? '')) return m; // rule 3 claims it
      changes += 3; return '—';
    });
    // 3: en dashes between digits
    s = s.replace(/(\d+)\s*-\s*(\d+)/g, (m: string, a: string, b: string) => {
      changes += m.length - a.length - b.length; return `${a}–${b}`;
    });
    // 4: apostrophes only (contraction, possessive, dialect) — never an opening quote
    s = s.replace(/(?<=\w)'(?=\w)/g, () => { changes += 1; return '’'; });
    s = s.replace(/(?<=\w)'(?!\w)/g, () => { changes += 1; return '’'; });
    s = s.replace(DIALECT, () => { changes += 1; return '’'; });
    // 5 + 6: remaining straight quotes
    const smart = (re: RegExp, open: string, close: string): void => {
      s = s.replace(re, (_m: string, off: number, str: string) => {
        const prev = off > 0 ? (str[off - 1] ?? '') : '';
        const next = str[off + 1] ?? '';
        changes += 1;
        const isOpen = (off === 0 || /[\s—*_]/u.test(prev)) && next !== '' && !/\s/.test(next);
        return isOpen ? open : close;
      });
    };
    smart(/"/g, '“', '”');
    smart(/'/g, '‘', '’');
    // 7: collapse interior runs; leading whitespace and the marker's single space survive
    const lead = /^[ \t]*/.exec(s)?.[0] ?? '';
    s = lead + s.slice(lead.length).replace(/[ \t]{2,}/g, (run: string) => { changes += run.length; return ' '; });
    // Restore recursively: a stashed URL or image token may itself contain a code-span placeholder.
    // A nested placeholder always points at an earlier entry, so entry k resolves only indices < k.
    // This stops a literal \u0001N\u0001 in user text from recursing forever. Top level keeps the
    // old single-pass result for out-of-range indices.
    const restore = (t: string, limit: number, top: boolean): string =>
      t.replace(PLACEHOLDER_RE, (m: string, i: string) => {
        const k = Number(i);
        if (k < limit) return restore(urls[k] ?? '', k, false);
        return top ? '' : m;
      });
    return restore(s, urls.length, true);
  };

  const lines = input.split('\n').map((raw: string) => raw.replace(/[ \t]+$/, '')); // trailing whitespace always goes
  const out: string[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? '';
    const trimmed = line.trim();
    if (matchNarrativeFence(trimmed) !== null) {
      const close = findNarrativeClose(lines, index);
      out.push(line); // opener unchanged; polish() is a no-op on it either way
      if (close === -1) {
        index += 1; // renderer: unclosed opener is ordinary text, parsing continues line by line
        continue;
      }
      for (let k = index + 1; k < close; k++) out.push(polish(lines[k] ?? ''));
      out.push(lines[close] ?? '');
      index = close + 1;
      continue;
    }
    const run = fenceOpenRun(trimmed);
    if (run > 0) {
      const end = codeRegionEnd(lines, index, run);
      for (let k = index; k <= end; k++) out.push(lines[k] ?? ''); // opener, body, closer: no changes
      index = end + 1;
      continue;
    }
    out.push(polish(line));
    index += 1;
  }
  return { text: out.join('\n'), changes };
}
