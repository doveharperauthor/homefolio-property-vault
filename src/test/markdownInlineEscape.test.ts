import { describe, it, expect } from 'vitest';
import { parseInlineFormatting } from '../dovepress/markdownInline';

interface SegmentLike {
  text: string;
  bold?: boolean;
  italic?: boolean;
}

function parse(input: string): SegmentLike[] {
  return parseInlineFormatting(input) as unknown as SegmentLike[];
}

function plainText(segments: SegmentLike[]): string {
  return segments.map((s) => s.text).join('');
}

describe('parseInlineFormatting: escaped hash', () => {
  it('turns an escaped \\# into a literal # inside surrounding text', () => {
    const segments = parse('a \\# b');

    expect(plainText(segments)).toBe('a # b');
  });

  it('turns a leading escaped \\#tag into plain #tag with no bold or italic segments', () => {
    const segments = parse('\\#tag');

    expect(plainText(segments)).toBe('#tag');
    expect(segments.every((s) => !s.bold && !s.italic)).toBe(true);
  });

  it('leaves an unescaped #hashtag as plain text without throwing', () => {
    const segments = parse('#hashtag');

    expect(plainText(segments)).toBe('#hashtag');
    expect(segments.every((s) => !s.bold && !s.italic)).toBe(true);
  });
});
