// Pure helpers that build narrative snippets (poem, letter, text messages, quote, scene break)
// in the fence formats parsed by narrativeBlocks.ts, plus cursor insertion and fence checks.

export type FenceKind = 'verse' | 'letter' | 'chat';

const wrapFence = (kind: FenceKind, body: string): string =>
  '\n\n```' + kind + '\n' + body + '\n```\n\n';

const oneLine = (s: string): string => s.replace(/\s*[\r\n]+\s*/g, ' ').trim();

export function buildVerseSnippet(lines: string[]): string {
  const out = [...lines];
  while (out.length > 0 && (out[out.length - 1] ?? '').trim() === '') out.pop();
  if (out.length === 0) return '';
  return wrapFence('verse', out.join('\n'));
}

export function buildLetterSnippet(greeting: string, body: string, signOff: string): string {
  const b = body.trim();
  if (!b) return '';
  const parts: string[] = [];
  if (greeting.trim()) parts.push(greeting.trim());
  parts.push(b);
  if (signOff.trim()) parts.push(signOff.trim());
  return wrapFence('letter', parts.join('\n\n'));
}

export function buildChatSnippet(messages: Array<{ speaker: string; text: string }>): string {
  const rows: string[] = [];
  for (const m of messages) {
    const text = oneLine(m.text);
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
    if (l === '```verse' || l === '```letter' || l === '```chat') {
      if (open) result.push(open);
      open = { kind: l.slice(3) as FenceKind, line: i + 1 };
    } else if (l === '```') {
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

export function joinEpigraph(quote: string, attribution: string): string {
  const q = oneLine(quote);
  if (!q) return '';
  const a = oneLine(attribution);
  return a ? `"${q}" — ${a}` : `"${q}"`;
}
