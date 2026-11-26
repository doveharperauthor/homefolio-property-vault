// DovePress typography cleaner: ellipses, dashes, smart quotes, spacing (pure, client-side).
import { INLINE_IMAGE_PATTERN } from './markdownInline';

const BREAK_LINES = new Set(['*', '**', '***', '* * *', '#', '##', '###', '---', '----', '❧']);
const URL_RE = /\[[^\]]*\]\(([^)\s]+)\)|https?:\/\/\S+/g; // md destination or bare URL
const TOKEN_RE = /!\[(?:[^\]\\]|\\.)+\]\(image:[A-Za-z0-9_-]+(?:\s+"(?:[^"\\]|\\.)*")?\)(?:\{align=[A-Za-z0-9_-]+\})?/g;
const PLACEHOLDER_RE = /\u0001(\d+)\u0001/g;
const DIALECT = /(?:^|(?<=\s))'(?=(?:90s|tis|em|cause|til)\b)/g;

export function cleanTypographicText(input: string): { text: string; changes: number } {
  let changes = 0;
  const lines = input.split('\n').map((raw) => {
    const line = raw.replace(/[ \t]+$/, ''); // trailing whitespace always goes
    if (BREAK_LINES.has(line.trim())) return line; // scene break / heading-only: untouched
    if (INLINE_IMAGE_PATTERN.test(line)) return line; // whole-line image token: untouched
    const urls: string[] = [];
    const stash = (url: string): string => `\u0001${urls.push(url) - 1}\u0001`;
    let s = line.replace(TOKEN_RE, (m: string) => stash(m));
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
    return s.replace(PLACEHOLDER_RE, (_m: string, i: string) => urls[Number(i)] ?? '');
  });
  return { text: lines.join('\n'), changes };
}
