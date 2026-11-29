import { describe, it, expect } from 'vitest';
import {
  buildVerseSnippet,
  buildLetterSnippet,
  buildChatSnippet,
  buildQuoteSnippet,
  buildSceneBreakSnippet,
  insertAtCursor,
  findUnclosedFences,
  unclosedFenceWarning,
  splitEpigraph,
  joinEpigraph,
} from '../dovepress/narrativeInsert';

describe('buildVerseSnippet', () => {
  it('keeps stanza breaks and trims trailing blanks', () => {
    expect(buildVerseSnippet(['a', 'b', '', 'c', '', '  '])).toBe('\n\n```verse\na\nb\n\nc\n```\n\n');
  });
  it('returns "" for empty input', () => {
    expect(buildVerseSnippet([])).toBe('');
    expect(buildVerseSnippet(['', '  '])).toBe('');
  });
});

describe('buildLetterSnippet', () => {
  it('emits all parts', () => {
    expect(buildLetterSnippet('Dear Sam,', 'Hello.', 'Yours,\nAnn')).toBe(
      '\n\n```letter\nDear Sam,\n\nHello.\n\nYours,\nAnn\n```\n\n',
    );
  });
  it('works without greeting and sign-off', () => {
    expect(buildLetterSnippet('', 'Hello.', ' ')).toBe('\n\n```letter\nHello.\n```\n\n');
  });
  it('returns "" for blank body', () => {
    expect(buildLetterSnippet('Dear Sam,', '  \n ', 'Ann')).toBe('');
  });
});

describe('buildChatSnippet', () => {
  it('prefixes left, right and neutral', () => {
    expect(
      buildChatSnippet([
        { speaker: 'left', text: 'hi' },
        { speaker: 'right', text: 'hey' },
        { speaker: '', text: 'later' },
      ]),
    ).toBe('\n\n```chat\n< hi\n> hey\nlater\n```\n\n');
  });
  it('drops blank rows', () => {
    expect(
      buildChatSnippet([
        { speaker: 'left', text: '  ' },
        { speaker: 'right', text: 'yo' },
      ]),
    ).toBe('\n\n```chat\n> yo\n```\n\n');
  });
  it('returns "" when all rows are blank', () => {
    expect(buildChatSnippet([{ speaker: 'left', text: '' }])).toBe('');
    expect(buildChatSnippet([])).toBe('');
  });
});

describe('buildQuoteSnippet', () => {
  it('emits quote without attribution', () => {
    expect(buildQuoteSnippet('Line one\nLine two', '')).toBe('\n\n> Line one\n> Line two\n\n');
  });
  it('emits attribution line', () => {
    expect(buildQuoteSnippet('Words', 'Someone')).toBe('\n\n> Words\n— Someone\n\n');
  });
  it('returns "" for blank quote', () => {
    expect(buildQuoteSnippet('  ', 'Someone')).toBe('');
  });
});

describe('buildSceneBreakSnippet', () => {
  it('is exactly the plain form', () => {
    expect(buildSceneBreakSnippet()).toBe('\n\n***\n\n');
  });
});

describe('insertAtCursor', () => {
  it('inserts at start, middle and end', () => {
    expect(insertAtCursor('abcd', 0, 'X')).toEqual({ text: 'Xabcd', cursorAfter: 1 });
    expect(insertAtCursor('abcd', 2, 'XY')).toEqual({ text: 'abXYcd', cursorAfter: 4 });
    expect(insertAtCursor('abcd', 4, 'X')).toEqual({ text: 'abcdX', cursorAfter: 5 });
  });
  it('clamps out-of-range cursors', () => {
    expect(insertAtCursor('abcd', -5, 'X')).toEqual({ text: 'Xabcd', cursorAfter: 1 });
    expect(insertAtCursor('abcd', 99, 'X')).toEqual({ text: 'abcdX', cursorAfter: 5 });
  });
});

describe('findUnclosedFences', () => {
  it('does not report a closed fence', () => {
    expect(findUnclosedFences('a\n```verse\nx\n```\nb')).toEqual([]);
  });
  it('reports an unclosed fence at the end with its line number', () => {
    expect(findUnclosedFences('a\nb\n```letter\nDear')).toEqual([{ kind: 'letter', line: 3 }]);
  });
  it('a second opener before a closer makes the first unclosed', () => {
    expect(findUnclosedFences('```verse\nx\n```chat\n< hi\n```')).toEqual([{ kind: 'verse', line: 1 }]);
  });
  it('judges the second fence on its own', () => {
    expect(findUnclosedFences('```verse\nx\n```chat\n< hi')).toEqual([
      { kind: 'verse', line: 1 },
      { kind: 'chat', line: 3 },
    ]);
  });
  it('an unclosed fence followed by a later fence closer stays unclosed', () => {
    expect(findUnclosedFences('```verse\nx\n```letter\nDear\n```\ntext')).toEqual([
      { kind: 'verse', line: 1 },
    ]);
  });
});

describe('unclosedFenceWarning', () => {
  it('returns the exact messages', () => {
    expect(unclosedFenceWarning('verse')).toBe('This poem has no ending line. Fix it?');
    expect(unclosedFenceWarning('letter')).toBe('This letter has no ending line. Fix it?');
    expect(unclosedFenceWarning('chat')).toBe('These text messages have no ending line. Fix it?');
  });
});

describe('epigraph split/join', () => {
  it('round-trips with attribution', () => {
    const v = joinEpigraph('Be kind.', 'Anon');
    expect(v).toBe('"Be kind." — Anon');
    expect(splitEpigraph(v)).toEqual({ quote: 'Be kind.', attribution: 'Anon' });
  });
  it('round-trips without attribution', () => {
    const v = joinEpigraph('Be kind.', '');
    expect(v).toBe('"Be kind."');
    expect(splitEpigraph(v)).toEqual({ quote: 'Be kind.', attribution: '' });
  });
  it('strips newlines', () => {
    expect(joinEpigraph('a\nb', 'c\r\nd')).toBe('"a b" — c d');
  });
  it('returns "" for empty quote', () => {
    expect(joinEpigraph('  ', 'Anon')).toBe('');
  });
});
