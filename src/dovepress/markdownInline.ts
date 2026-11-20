import type { FormattedSpan, TextStyle } from './types';

const word = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}]/u.test(c);
const styleOf = (n: number): TextStyle => (n >= 3 ? 'bolditalic' : n === 2 ? 'bold' : 'italic');

const mix = (a: TextStyle, b: TextStyle): TextStyle => {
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

// longest-first search for a closing run of `c` with valid (non-space-edged) content
function findClose(text: string, from: number, c: string, run: number): { len: number; at: number } | null {
  for (let len = Math.min(run, 3); len >= 1; len--) {
    let j = from;
    while (j < text.length) {
      if (text[j] === '\\') { j += 2; continue; }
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
    if (c === '\\' && (text[i + 1] === '*' || text[i + 1] === '_')) { buf += text[i + 1]!; i += 2; continue; }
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