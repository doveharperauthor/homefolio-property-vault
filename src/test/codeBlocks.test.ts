// Round 28 D1b — Scrivener code-styled paragraphs import as fenced code
// blocks with literal text; inline code spans become backticks.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseRtfText, parseScrivenerRtf, type ScrivenerRtfContext } from '../dovepress/parsers/rtfParser';
import { parseScrivenerStyles } from '../dovepress/parsers/scrivenerStyles';

const dir = join(process.cwd(), 'src/test/fixtures/realfile');
const toBuf = (s: string | Buffer): ArrayBuffer => {
  const b = typeof s === 'string' ? Buffer.from(s, 'latin1') : s;
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

function makeCtx(resolveStyle: ScrivenerRtfContext['resolveStyle']): ScrivenerRtfContext {
  return { projectTitle: 'Test Project', authorName: 'Tester', comments: new Map(), resolveStyle };
}

// Synthetic: para style 0 and char style 1 resolve to 'code'.
const synth = makeCtx((i, k) => ((k === 'para' && i === 0) || (k === 'char' && i === 1) ? 'code' : 'plain'));
const doc = (body: string) => `{\\rtf1\\ansi\\ansicpg1252\\deff0{\\fonttbl{\\f0 Menlo;}}\\pard ${body}}`;
const scr = (body: string) => parseScrivenerRtf(toBuf(doc(body)), synth).markdown;
const NL = '\\\n'; // RTF "\<newline>"

describe('real fixture workflow-code.rtf', () => {
  const table = parseScrivenerStyles(
    readFileSync(join(dir, 'workflow-styles.xml'), 'utf8'),
    readFileSync(join(dir, 'workflow-code.styles'), 'utf8'),
  );
  const md = parseScrivenerRtf(
    toBuf(readFileSync(join(dir, 'workflow-code.rtf'))),
    makeCtx((i, k) => table.resolve(i, k)),
  ).markdown;

  it('emits one fenced block with literal lines', () => {
    expect(md.match(/```/g)).toHaveLength(2);
    const open = md.indexOf('```text\n') + 8;
    const body = md.slice(open, md.indexOf('\n```', open));
    expect(body.split('\n')).toEqual([
      '# Output "I love Ruby"', 'say = "I love Ruby"', 'puts say', '',
      '# Output "I *LOVE* RUBY"', "say['love'] = \"*love*\"", 'puts say.upcase', '',
      '# Output "I *love* Ruby"', '# five times', '5.times { puts say }',
    ]);
    expect(body).not.toContain('###');
  });

  it('puts the following body paragraph after the fence', () => {
    const after = md.split('```')[2] ?? '';
    expect(after.startsWith('\n\n')).toBe(true);
    expect(after.trim()).not.toBe('');
    expect(md).not.toMatch(/<!?\$Scr_/);
  });
});

describe('synthetic code paragraphs', () => {
  it('keeps asterisks and # literal; italic runs add no markers', () => {
    expect(scr(`<$Scr_Ps::0>{\\i a * b}${NL}# not a heading\\par\n<!$Scr_Ps::0>after`))
      .toBe('```text\na * b\n# not a heading\n```\n\nafter');
  });

  it('preserves blank lines between code lines', () => {
    expect(scr(`<$Scr_Ps::0>a${NL}${NL}b\\par\n<!$Scr_Ps::0>x`)).toBe('```text\na\n\nb\n```\n\nx');
  });

  it('merges code paragraphs separated by \\par', () => {
    expect(scr('<$Scr_Ps::0>a\\par\n<$Scr_Ps::0>b\\par\n<!$Scr_Ps::0>x')).toBe('```text\na\nb\n```\n\nx');
  });

  it('makes two fences when a normal paragraph sits between', () => {
    expect(scr('<$Scr_Ps::0>x = 1\\par\n<!$Scr_Ps::0>middle\\par\n<$Scr_Ps::0>y = 2\\par\n<!$Scr_Ps::0>end'))
      .toBe('```text\nx = 1\n```\n\nmiddle\n\n```text\ny = 2\n```\n\nend');
  });

  it('ends an unterminated run at EOF or at the next Ps marker', () => {
    expect(scr(`<$Scr_Ps::0>a${NL}b`)).toBe('```text\na\nb\n```');
    expect(scr('<$Scr_Ps::0>a\\par\n<$Scr_Ps::9>text')).toBe('```text\na\n```\n\ntext');
  });

  it('wraps inline code spans in backticks unless they contain one', () => {
    expect(scr('use <$Scr_Cs::1>puts<!$Scr_Cs::1> here')).toBe('use `puts` here');
    expect(scr('use <$Scr_Cs::1>a`b<!$Scr_Cs::1> here')).toBe('use a`b here');
  });

  it('leaves plain paragraphs unchanged', () => {
    const body = 'Hello \\b world\\b0 !\\par\n';
    expect(scr(body)).toBe('Hello **world**!');
    expect(parseRtfText(toBuf(doc(body)))).toBe('Hello **world**!');
  });

  it('plain mode emits no fence', () => {
    expect(parseRtfText(toBuf(doc(`<$Scr_Ps::0>a${NL}b\\par\n<!$Scr_Ps::0>x`)))).not.toContain('```');
  });
});

import { parseContentBlocks } from '../dovepress/narrativeBlocks';
import { detectChapters } from '../dovepress/chapterDetector';
import { serializeChaptersToMarkdown } from '../dovepress/chapterFormat';
import { parseInlineFormatting } from '../dovepress/markdownInline';
import type { Chapter } from '../dovepress/types';

const F = '```';
const ch = (title: string, content: string, order: number): Chapter => ({
  id: `c${order}`, title, content, order,
});

describe('parseContentBlocks code fences', () => {
  it('parses a fenced block as literal code', () => {
    const md = ['Before.', '', F + 'ts', '# x', '*y*', '[z]', '', 'after blank', F, '', 'After.'].join('\n');
    expect(parseContentBlocks(md)).toEqual([
      { kind: 'paragraph', text: 'Before.' },
      { kind: 'code', text: '# x\n*y*\n[z]\n\nafter blank' },
      { kind: 'paragraph', text: 'After.' },
    ]);
  });

  it('keeps an unclosed fence as paragraphs with text preserved', () => {
    const md = [F + 'js', 'let a = 1;', '', '# not a heading', '', 'Tail.'].join('\n');
    const blocks = parseContentBlocks(md);
    expect(blocks.every((b) => b.kind === 'paragraph')).toBe(true);
    expect(blocks.map((b) => (b.kind === 'paragraph' ? b.text : '')).join('\n\n')).toBe(md);
  });

  it('still parses narrative fences', () => {
    const blocks = parseContentBlocks([F + 'verse', 'Roses are red', F].join('\n'));
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.kind).toBe('verse');
  });

  it('handles a longer fence around backtick lines', () => {
    const md = ['````', 'a ``` b', '````'].join('\n');
    expect(parseContentBlocks(md)).toEqual([{ kind: 'code', text: 'a ``` b' }]);
  });
});

describe('detectChapters with code fences', () => {
  it('does not split on heading-like lines inside a fence', () => {
    const text = `# Chapter 1\n\nIntro.\n\n${F}\n# Chapter 9\nChapter 9\n${F}\n\nOutro.`;
    const out = detectChapters(text);
    expect(out).toHaveLength(1);
    expect(out[0]?.content).toContain('# Chapter 9\nChapter 9');
  });

  it('still splits on a real heading after a closed fence', () => {
    const text = `# Chapter 1\n\n${F}\n# Chapter 9\n${F}\n\n# Chapter 2\n\nBody.`;
    expect(detectChapters(text).map((c) => c.title)).toEqual(['Chapter 1', 'Chapter 2']);
  });

  it('does not let an unclosed fence swallow later chapters', () => {
    const text = `# Chapter 1\n\n${F}\ncode\n\n# Chapter 2\n\nBody.`;
    expect(detectChapters(text)).toHaveLength(2);
  });

  it('round-trips code at chapter start, middle and end byte-equal', () => {
    const start = `${F}\n# Chapter 9\ncode\n${F}\n\nProse.`;
    const mid = `A.\n\n${F}\n# Chapter 9\n${F}\n\nB.`;
    const end = `Prose.\n\n${F}ts\nChapter 9\n\n# not a heading\n${F}`;
    const out = detectChapters(
      serializeChaptersToMarkdown([ch('One', start, 0), ch('Two', mid, 1), ch('Three', end, 2)]),
    );
    expect(out.map((c) => c.content)).toEqual([start, mid, end]);
  });
});

describe('inline code spans', () => {
  it('keeps span content literal', () => {
    expect(parseInlineFormatting('`a *b* c`')).toEqual([{ text: 'a *b* c', style: 'code' }]);
  });
  it('leaves an unmatched backtick literal', () => {
    expect(parseInlineFormatting('a ` b')).toEqual([{ text: 'a ` b', style: 'normal' }]);
  });
  it('matches the closing run by length', () => {
    expect(parseInlineFormatting('``a ` b``')).toEqual([{ text: 'a ` b', style: 'code' }]);
  });
  it('treats an escaped backtick as literal', () => {
    expect(parseInlineFormatting('\\`a\\`')).toEqual([{ text: '`a`', style: 'normal' }]);
  });
  it('keeps code style inside bold, and ignores * inside code when closing bold', () => {
    expect(parseInlineFormatting('**x `*y*` z**')).toEqual([
      { text: 'x ', style: 'bold' },
      { text: '*y*', style: 'code' },
      { text: ' z', style: 'bold' },
    ]);
  });
});

import { chapterXhtml } from '../dovepress/export';
import { estimateBlockLines } from '../dovepress/paginator';
import { DEFAULT_THEMES } from '../dovepress/themes';
import type { ThemeSettings } from '../dovepress/types';
import type { NarrativeBlock } from '../dovepress/narrativeBlocks';

function render(content: string, overrides: Partial<ThemeSettings> = {}): string {
  const base = DEFAULT_THEMES[0]!;
  const theme: ThemeSettings = { ...base, dropCaps: false, ...overrides };
  const chapter: Chapter = { id: 'c1', title: 'One', content, order: 0 };
  return chapterXhtml(chapter, theme, 0, new Map(), null);
}

describe('code blocks in EPUB XHTML', () => {
  it('renders a fence as an escaped literal <pre class="code">', () => {
    const html = render('```\n<b>bold</b> and *star* & _under_\n```');
    const inner = /<pre class="code">([\s\S]*?)<\/pre>/.exec(html)?.[1] ?? '';
    expect(inner).toContain('&lt;b&gt;bold&lt;/b&gt;');
    expect(inner).toContain('*star*');
    expect(inner).toContain('_under_');
    expect(inner).toContain(' &amp; ');
    expect(inner).not.toContain('<em>');
    expect(inner).not.toContain('<b>');
  });

  it('leaves the first/dropcap slot to the first real paragraph after a leading code block', () => {
    const content = '```\nconst a = 1;\n```\n\nFirst real paragraph.\n\nSecond.';
    const plain = render(content);
    expect(plain).toContain('<p class="first">First real paragraph.</p>');
    expect(plain).toContain('<p>Second.</p>');
    const dropped = render(content, { dropCaps: true });
    expect(dropped).toContain('class="first dropcap"');
  });

  it('renders a chapter without fences exactly as before', () => {
    const html = render('Alpha omega.\n\nSecond.\n\n## Head\n\nTail.');
    const expectedBody = [
      '<p class="first">Alpha omega.</p>',
      '<p>Second.</p>',
      '<h2 class="subhead" id="ch1-h1">Head</h2>',
      '<p>Tail.</p>',
    ].join('\n');
    expect(html).toContain(expectedBody);
  });

  it('renders inline code spans as <code> with literal text', () => {
    const html = render('Use `a *b*` here.');
    expect(html).toContain('<code>a *b*</code>');
  });
});

describe('paginator estimateBlockLines for code', () => {
  it('counts at least one line per code line', () => {
    const block: NarrativeBlock = { kind: 'code', text: 'a\nb\nc' };
    expect(estimateBlockLines(block, { charsPerLine: 60, linesPerPage: 30, paragraphIndent: true })).toBeGreaterThanOrEqual(3);
  });
});

import { findFenceClose } from '../dovepress/chapterDetector';

describe('findFenceClose (fix round B)', () => {
  it('pairs with the first bare closer', () => expect(findFenceClose(['```text', 'a', '```'], 0, 3)).toBe(2));
  it('returns -1 at EOF', () => expect(findFenceClose(['```text', 'a'], 0, 3)).toBe(-1));
  it('returns -1 when an info opener comes first', () =>
    expect(findFenceClose(['```text', 'a', '```text', 'b', '```'], 0, 3)).toBe(-1));
  it('treats shorter runs inside a longer fence as content', () => {
    expect(findFenceClose(['````text', '```', 'x', '````'], 0, 4)).toBe(3);
    expect(findFenceClose(['````text', '```js', 'x', '````'], 0, 4)).toBe(3);
  });
});

describe('fix round B', () => {
  const chapter = (n: string, closed = true) =>
    ['# Chapter ' + n, '', '```text', 'code ' + n, ...(closed ? ['```'] : []), '', 'Prose ' + n, ''].join('\n');

  it('a deleted closer does not suppress later chapters', () => {
    const ok = detectChapters(chapter('One') + chapter('Two'));
    const broken = detectChapters(chapter('One', false) + chapter('Two'));
    expect(ok).toHaveLength(2);
    expect(broken).toHaveLength(2);
    expect(broken[1]?.title).toBe('Chapter Two');
    expect(broken[1]?.content).toContain('Prose Two');
  });

  it('keeps a blank line for an empty paragraph between code paragraphs', () => {
    expect(scr('<$Scr_Ps::0>l1\\par \\par <$Scr_Ps::0>l3')).toBe('```text\nl1\n\nl3\n```');
  });

  it('ends a code run at an unmarked prose paragraph', () => {
    expect(scr('<$Scr_Ps::0>code\\par prose text\\par')).toBe('```text\ncode\n```\n\nprose text');
  });

  it('collapses blank runs in prose the same with and without code', () => {
    const prose = scr('a\\par \\par \\par b');
    const mixed = scr('<$Scr_Ps::0>x<!$Scr_Ps::0>\\par a\\par \\par \\par b');
    expect(mixed.endsWith(prose)).toBe(true);
  });

  it('fence opener carries the text info string', () => {
    expect(scr('<$Scr_Ps::0>x')).toMatch(/^```text\n/);
  });

  it('keeps tabs inside code', () => {
    expect(scr('<$Scr_Ps::0>a\\tab b')).toBe('```text\na\tb\n```');
  });
});

describe('inline code spans in ordinary prose (fix round)', () => {
  it('LaTeX-style double-backtick quotes stay literal (no closing backtick run)', () => {
    expect(parseInlineFormatting("He said ``hello'' and left.")).toEqual([
      { text: "He said ``hello'' and left.", style: 'normal' },
    ]);
  });

  it('prose without backticks is unchanged', () => {
    expect(parseInlineFormatting('A *bold* and **strong** line.')).toEqual([
      { text: 'A ', style: 'normal' },
      { text: 'bold', style: 'italic' },
      { text: ' and ', style: 'normal' },
      { text: 'strong', style: 'bold' },
      { text: ' line.', style: 'normal' },
    ]);
  });
});

describe('code run continuation (fix round C)', () => {
  it('keeps a three-paragraph run under one marker pair as one fence', () => {
    const md = scr('<$Scr_Ps::0>a\\par b\\par c<!$Scr_Ps::0>');
    expect(md).toBe('```text\na\nb\nc\n```');
  });

  it('continues a code run when the next paragraph is over 4000 raw chars', () => {
    const pad = '\\u120?'.repeat(1500); // 9000 raw chars
    const md = scr(`<$Scr_Ps::0>a\\par ${pad}\\par c<!$Scr_Ps::0>`);
    expect(md.match(/```/g)).toHaveLength(2);
    expect(md).toContain('\nc\n');
  });

  it('a literal backslash-par in code does not end the run', () => {
    const md = scr(`<$Scr_Ps::0>tex \\\\par more${NL}next<!$Scr_Ps::0>`);
    expect(md).toBe('```text\ntex \\par more\nnext\n```');
  });
});

describe('code run continuation edges (re-check lows)', () => {
  it('a non-code opener after a code paragraph ends the run', () => {
    expect(scr('<$Scr_Ps::0>code\\par <$Scr_Ps::9>prose\\par')).toBe('```text\ncode\n```\n\nprose');
  });

  it('an escaped backslash before a real \\par still breaks the paragraph', () => {
    // RTF: \\ = literal backslash, then \par is a real paragraph break into
    // unmarked prose, so the run ends there.
    expect(scr('<$Scr_Ps::0>a\\\\\\par prose\\par')).toBe('```text\na\\\n```\n\nprose');
  });
});
