import { describe, it, expect } from 'vitest';
import {
  replaceInlineImageTokenAt,
  formatInlineImageToken,
  extractInlineImageTokens,
} from '../dovepress/markdownInline';

const tokenOne = formatInlineImageToken({
  imageId: 'img-1',
  altText: 'Diagram',
  caption: 'First',
  alignment: 'center',
});

const tokenTwo = formatInlineImageToken({
  imageId: 'img-2',
  altText: 'Replacement',
  caption: 'Second',
  alignment: 'left',
});

const before = 'Intro paragraph before.\n\n';
const between = '\n\nA paragraph between the two images.\n\n';
const after = '\n\nClosing paragraph after.';
const twoTokenContent = `${before}${tokenOne}${between}${tokenOne}${after}`;

describe('replaceInlineImageTokenAt (r18 item 2)', () => {
  it('replaces only the nth occurrence', () => {
    const result = replaceInlineImageTokenAt(twoTokenContent, 1, 'img-1', tokenTwo);

    expect(result).not.toBeNull();
    const updated = result as string;

    // The new token lands exactly once, and the identical original token survives once.
    expect(updated.split(tokenTwo).length - 1).toBe(1);
    expect(updated.split(tokenOne).length - 1).toBe(1);

    // Splitting on the new token exposes the untouched prefix (which still ends with
    // the first, byte-identical token) and the untouched suffix.
    const aroundReplacement = updated.split(tokenTwo);
    expect(aroundReplacement).toHaveLength(2);
    expect(aroundReplacement[0]).toBe(`${before}${tokenOne}${between}`);
    expect(aroundReplacement[1]).toBe(after);
  });

  it('returns null on imageId mismatch', () => {
    const result = replaceInlineImageTokenAt(twoTokenContent, 0, 'img-wrong', tokenTwo);

    expect(result).toBeNull();
  });

  it('returns null on out-of-range index', () => {
    expect(replaceInlineImageTokenAt(twoTokenContent, 2, 'img-1', tokenTwo)).toBeNull();
    expect(replaceInlineImageTokenAt(twoTokenContent, -1, 'img-1', tokenTwo)).toBeNull();
  });

  it('does not touch surrounding whitespace', () => {
    const leading = '    ';
    const trailingSpaces = '   ';
    const content = `Paragraph one.\n\n${leading}${tokenOne}${trailingSpaces}\n\nParagraph two.\n`;
    const expected = `Paragraph one.\n\n${leading}${tokenTwo}${trailingSpaces}\n\nParagraph two.\n`;

    const result = replaceInlineImageTokenAt(content, 0, 'img-1', tokenTwo);

    expect(result).toBe(expected);
  });

  it('agrees with extractInlineImageTokens on occurrence order', () => {
    const firstToken = formatInlineImageToken({
      imageId: 'img-a',
      altText: 'Alpha image',
      alignment: 'center',
    });
    const middleToken = formatInlineImageToken({
      imageId: 'img-b',
      altText: 'Beta image',
      alignment: 'center',
    });
    const lastToken = formatInlineImageToken({
      imageId: 'img-c',
      altText: 'Gamma image',
      alignment: 'center',
    });
    const replacementToken = formatInlineImageToken({
      imageId: 'img-b',
      altText: 'Beta image updated',
      alignment: 'right',
    });

    const content =
      `Alpha.\n\n${firstToken}\n\nBeta.\n\n${middleToken}\n\nGamma.\n\n${lastToken}\n\nDelta.`;

    expect(extractInlineImageTokens(content).map((token) => token.imageId)).toEqual([
      'img-a',
      'img-b',
      'img-c',
    ]);

    const result = replaceInlineImageTokenAt(content, 1, 'img-b', replacementToken);

    expect(result).toBe(
      `Alpha.\n\n${firstToken}\n\nBeta.\n\n${replacementToken}\n\nGamma.\n\n${lastToken}\n\nDelta.`,
    );
    expect(extractInlineImageTokens(result as string).map((token) => token.imageId)).toEqual([
      'img-a',
      'img-b',
      'img-c',
    ]);
  });
});