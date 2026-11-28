import { describe, it, expect } from 'vitest';
import { parseContentBlocks, splitIntoNarrativeBlocks } from '../dovepress/narrativeBlocks';
import type { NarrativeBlock } from '../dovepress/narrativeBlocks';

function parse(content: string): NarrativeBlock[] {
  return parseContentBlocks(content);
}

function first(content: string): NarrativeBlock {
  const block = parseContentBlocks(content)[0];
  if (!block) throw new Error('expected at least one block');
  return block;
}

describe('parseContentBlocks', () => {
  it('parses a verse fence into a verse block with the right lines and two stanzas', () => {
    const content = [
      '```verse',
      'Roses are red',
      'Violets are blue',
      '',
      'Sugar is sweet',
      'And so are you',
      '```',
    ].join('\n');

    const block = first(content);
    expect(block.kind).toBe('verse');
    if (block.kind !== 'verse') throw new Error('expected a verse block');

    expect(block.lines).toEqual([
      'Roses are red',
      'Violets are blue',
      'Sugar is sweet',
      'And so are you',
    ]);
    expect(block.stanzas).toEqual([
      ['Roses are red', 'Violets are blue'],
      ['Sugar is sweet', 'And so are you'],
    ]);
  });

  it('drops trailing blank lines inside a verse fence so no phantom lines or stanzas appear', () => {
    const content = [
      '```verse',
      'First line',
      'Second line',
      '',
      '',
      '',
      '```',
    ].join('\n');

    const block = first(content);
    expect(block.kind).toBe('verse');
    if (block.kind !== 'verse') throw new Error('expected a verse block');

    expect(block.lines).toEqual(['First line', 'Second line']);
    expect(block.stanzas).toEqual([['First line', 'Second line']]);
  });

  it('parses a letter fence into a letter block with paragraphs split on blank lines', () => {
    const content = [
      '```letter',
      'Dear Anne,',
      '',
      'Thank you for the book.',
      '```',
    ].join('\n');

    const block = first(content);
    expect(block.kind).toBe('letter');
    if (block.kind !== 'letter') throw new Error('expected a letter block');

    expect(block.paragraphs).toEqual(['Dear Anne,', 'Thank you for the book.']);
    expect(block.text).toContain('Dear Anne,');
    expect(block.text).toContain('Thank you for the book.');
  });

  it('parses chat lines into left, right and neutral messages while keeping consecutive senders separate', () => {
    const content = [
      '```chat',
      '< Hello there',
      '> Hi back',
      '< k',
      '> ok',
      '< First',
      '< Second',
      'Just hanging out',
      '```',
    ].join('\n');

    const block = first(content);
    expect(block.kind).toBe('chat');
    if (block.kind !== 'chat') throw new Error('expected a chat block');

    expect(block.messages).toEqual([
      { sender: 'left', text: 'Hello there' },
      { sender: 'right', text: 'Hi back' },
      { sender: 'left', text: 'k' },
      { sender: 'right', text: 'ok' },
      { sender: 'left', text: 'First' },
      { sender: 'left', text: 'Second' },
      { sender: 'neutral', text: 'Just hanging out' },
    ]);
  });

  it('parses blockquotes, moving a trailing attribution line out of the text but keeping a non-final one', () => {
    const plain = parse(['> First line of the quote', '> Second line of the quote'].join('\n'));
    const quoted = plain[0];
    if (!quoted) throw new Error('expected a blockquote block');
    expect(quoted.kind).toBe('blockquote');
    if (quoted.kind !== 'blockquote') throw new Error('expected a blockquote block');
    expect(quoted.text).toContain('First line of the quote');
    expect(quoted.text).toContain('Second line of the quote');
    expect(quoted.text).not.toContain('>');
    expect(quoted.attribution).toBeUndefined();

    const attributed = first(['> Some wise words', '> -- Author, Source'].join('\n'));
    expect(attributed.kind).toBe('blockquote');
    if (attributed.kind !== 'blockquote') throw new Error('expected a blockquote block');
    expect(attributed.text).toBe('Some wise words');
    expect(attributed.attribution).toBe('Author, Source');
    expect(attributed.attribution).not.toContain('--');

    const inline = first(
      ['> Line one', '> -- not an attribution', '> Line three'].join('\n'),
    );
    expect(inline.kind).toBe('blockquote');
    if (inline.kind !== 'blockquote') throw new Error('expected a blockquote block');
    expect(inline.text).toContain('-- not an attribution');
    expect(inline.text).toContain('Line three');
    expect(inline.attribution).toBeUndefined();
  });

  it('parses an image token line into an image block with the token fields', () => {
    const content = '![Alt](image:abc123 "Cap"){align=center}';

    const block = first(content);
    expect(block.kind).toBe('image');
    if (block.kind !== 'image') throw new Error('expected an image block');

    const serialized = JSON.stringify(block.token);
    expect(serialized).toContain('abc123');
    expect(serialized).toContain('Alt');
    expect(serialized).toContain('Cap');
    expect(serialized).toContain('center');
  });

  it('splits an own-line image token out of a paragraph with no blank lines around it', () => {
    const content = [
      'First body',
      '![Own line](image:img-1){align=center}',
      'More text',
    ].join('\n');
    const blocks = parse(content);
    expect(blocks.map((b) => b.kind)).toEqual(['paragraph', 'image', 'paragraph']);
    const middle = blocks[1];
    if (!middle || middle.kind !== 'image') throw new Error('expected an image block');
    expect(middle.token.imageId).toBe('img-1');
    const last = blocks[2];
    if (!last || last.kind !== 'paragraph') throw new Error('expected a paragraph block');
    expect(last.text).toBe('More text');
  });

  it('parses ***, * * * and --- lines as scene breaks', () => {
    expect(parse('***')).toEqual([{ kind: 'scene-break' }]);
    expect(parse('* * *')).toEqual([{ kind: 'scene-break' }]);
    expect(parse('---')).toEqual([{ kind: 'scene-break' }]);
  });
});

import { serializeChaptersToMarkdown } from '../dovepress/chapterFormat';

describe('parseContentBlocks edge cases and round-trip', () => {
  it('keeps plain paragraphs as paragraph blocks with verbatim text', () => {
    const content = [
      'The lantern hissed on the sill.',
      '',
      'She counted the bell, twice.',
    ].join('\n');

    const blocks = parseContentBlocks(content);

    expect(blocks).toEqual([
      { kind: 'paragraph', text: 'The lantern hissed on the sill.' },
      { kind: 'paragraph', text: 'She counted the bell, twice.' },
    ]);
  });

  it('returns an unclosed verse fence and the text after it as paragraph text', () => {
    const content = ['```verse', 'a line with no closing fence'].join('\n');

    const blocks = parseContentBlocks(content);

    expect(blocks.some((block) => block.kind === 'verse')).toBe(false);
    expect(blocks.every((block) => block.kind === 'paragraph')).toBe(true);

    const text = blocks
      .filter((block): block is { kind: 'paragraph'; text: string } => block.kind === 'paragraph')
      .map((block) => block.text)
      .join('\n');

    expect(text).toContain('```verse');
    expect(text).toContain('a line with no closing fence');
  });

  it('returns an unknown python fence as paragraph text', () => {
    const content = ['```python', 'print("hello")', '```'].join('\n');

    const blocks = parseContentBlocks(content);

    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks.every((block) => block.kind === 'paragraph')).toBe(true);

    const text = blocks
      .filter((block): block is { kind: 'paragraph'; text: string } => block.kind === 'paragraph')
      .map((block) => block.text)
      .join('\n');

    expect(text).toContain('```python');
    expect(text).toContain('print("hello")');
  });

  it('parses paragraph, verse, paragraph and chat in order with the right kinds', () => {
    const content = [
      'Opening paragraph.',
      '',
      '```verse',
      'first line',
      'second line',
      '```',
      '',
      'Middle paragraph.',
      '',
      '```chat',
      'Ana: ready?',
      'Bo: almost',
      '```',
    ].join('\n');

    const blocks = parseContentBlocks(content);

    expect(blocks.map((block) => block.kind)).toEqual([
      'paragraph',
      'verse',
      'paragraph',
      'chat',
    ]);
    expect(blocks[0]).toEqual({ kind: 'paragraph', text: 'Opening paragraph.' });
    expect(blocks[2]).toEqual({ kind: 'paragraph', text: 'Middle paragraph.' });
  });

  it('splitIntoNarrativeBlocks returns the same result as parseContentBlocks', () => {
    const content = [
      'One.',
      '',
      '```verse',
      'alpha',
      'beta',
      '```',
      '',
      'Two.',
    ].join('\n');

    expect(splitIntoNarrativeBlocks(content)).toEqual(parseContentBlocks(content));
  });

  it('keeps verse, letter, chat fences and a blockquote byte-for-byte through markdown serialization', () => {
    const verseFence = ['```verse', 'the tide comes in', 'the tide goes out', '```'].join('\n');
    const letterFence = ['```letter', 'Dear Ana,', '', 'We sail at dawn.', '```'].join('\n');
    const chatFence = ['```chat', 'Ana: are you ready', 'Bo: almost', '```'].join('\n');
    const blockquote = ['> We sail at dawn.', '', '> — Bo'].join('\n');

    const chapters = [
      { title: 'Chapter One', content: [verseFence, '', letterFence].join('\n') },
      { title: 'Chapter Two', content: [chatFence, '', blockquote].join('\n') },
    ];

    const markdown = serializeChaptersToMarkdown(chapters);

    expect(markdown).toContain(verseFence);
    expect(markdown).toContain(letterFence);
    expect(markdown).toContain(chatFence);
    expect(markdown).toContain(blockquote);
  });
});
