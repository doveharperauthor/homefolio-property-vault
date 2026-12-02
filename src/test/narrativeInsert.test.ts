import { describe, it, expect } from 'vitest';
import {
  buildVerseSnippet,
  buildLetterSnippet,
  buildChatSnippet,
  buildQuoteSnippet,
  buildSceneBreakSnippet,
  chapterIndexAtCursor,
  chapterSpanAtCursor,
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
  it('escapes a fence-like line so it cannot close the block early', () => {
    const snippet = buildVerseSnippet(['first line', '```', 'last line']);
    expect(snippet).toContain('​```');
    expect(findUnclosedFences(snippet)).toEqual([]);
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
  it('normalises Windows line endings in the body', () => {
    const out = buildLetterSnippet('', 'Line one\r\nLine two\r\n', '');
    expect(out).not.toContain('\r');
    expect(out).toContain('Line one\nLine two');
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
  it('never emits a bare speaker line for an empty row', () => {
    const out = buildChatSnippet([
      { speaker: 'left', text: '' },
      { speaker: 'right', text: 'yo' },
      { speaker: 'left', text: '  ' },
    ]);
    expect(out.split('\n')).not.toContain('< ');
    expect(out.split('\n')).not.toContain('> ');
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
  it('recognises a trailing-space opener and closer', () => {
    expect(findUnclosedFences('before\n\n```verse \nline one\n``` \n\nafter')).toEqual([]);
  });
  it('still reports a trailing-space opener with no closer', () => {
    expect(findUnclosedFences('```verse \nline one')).toEqual([{ kind: 'verse', line: 1 }]);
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

const CURSOR_DOC =
  'Front matter\n\n' +
  'Chapter One\n"Epigraph one"\nBody one.\n\n' +
  'Chapter Two\n"Epigraph two"\nBody two mentions Chapter Three here.\n\n' +
  'Chapter Three\n"Epigraph three"\nBody three.\n';

describe('chapterIndexAtCursor', () => {
  it('returns 0 for a cursor in front matter', () => {
    expect(chapterIndexAtCursor(CURSOR_DOC, 3)).toBe(0);
  });

  it('returns 1 for a cursor inside chapter two', () => {
    const pos = CURSOR_DOC.indexOf('Body two');
    expect(chapterIndexAtCursor(CURSOR_DOC, pos)).toBe(1);
  });

  it('returns the heading index for a cursor exactly at a heading line start', () => {
    const two = CURSOR_DOC.indexOf('\nChapter Two\n') + 1;
    const three = CURSOR_DOC.indexOf('\nChapter Three\n') + 1;
    const one = CURSOR_DOC.indexOf('Chapter One');
    expect(chapterIndexAtCursor(CURSOR_DOC, one)).toBe(0);
    expect(chapterIndexAtCursor(CURSOR_DOC, two)).toBe(1);
    expect(chapterIndexAtCursor(CURSOR_DOC, three)).toBe(2);
    expect(chapterIndexAtCursor(CURSOR_DOC, two - 1)).toBe(0);
  });

  it('returns -1 when there are no headings', () => {
    expect(chapterIndexAtCursor('just some text\nmore text', 5)).toBe(-1);
    expect(chapterIndexAtCursor('', 0)).toBe(-1);
  });

  it('returns the last chapter index for a cursor at the very end', () => {
    expect(chapterIndexAtCursor(CURSOR_DOC, CURSOR_DOC.length)).toBe(2);
    expect(chapterIndexAtCursor(CURSOR_DOC, CURSOR_DOC.length + 100)).toBe(2);
  });

  it('handles CRLF text', () => {
    const crlf = CURSOR_DOC.replace(/\n/g, '\r\n');
    const pos = crlf.indexOf('Body two');
    expect(chapterIndexAtCursor(crlf, pos)).toBe(1);
  });
});

describe('chapterSpanAtCursor', () => {
  it('spans chapter two from its heading to chapter three heading', () => {
    const two = CURSOR_DOC.indexOf('\nChapter Two\n') + 1;
    const three = CURSOR_DOC.indexOf('\nChapter Three\n') + 1;
    const span = chapterSpanAtCursor(CURSOR_DOC, CURSOR_DOC.indexOf('Body two'));
    expect(span).toEqual({ start: two, end: three });
  });

  it('spans the last chapter to the end of the text', () => {
    const three = CURSOR_DOC.indexOf('\nChapter Three\n') + 1;
    const span = chapterSpanAtCursor(CURSOR_DOC, CURSOR_DOC.length);
    expect(span).toEqual({ start: three, end: CURSOR_DOC.length });
  });

  it('chapter one starts at 0 and includes the heading and epigraph lines', () => {
    const doc = 'Chapter One\n"Epigraph one"\nBody one.\n\nChapter Two\n"Epigraph two"\nBody two.\n';
    const span = chapterSpanAtCursor(doc, 2);
    expect(span.start).toBe(0);
    expect(span.end).toBe(doc.indexOf('Chapter Two'));
    const slice = doc.slice(span.start, span.end);
    expect(slice).toContain('Chapter One');
    expect(slice).toContain('"Epigraph one"');
    expect(slice).not.toContain('Chapter Two');
  });

  it('a body line mentioning a chapter title does not start a new span', () => {
    const three = CURSOR_DOC.indexOf('\nChapter Three\n') + 1;
    const mention = CURSOR_DOC.indexOf('Body two mentions');
    const span = chapterSpanAtCursor(CURSOR_DOC, mention);
    expect(span.end).toBe(three);
    expect(span.end).toBeGreaterThan(mention + 'Body two mentions Chapter Three here.'.length);
  });

  it('agrees with chapterIndexAtCursor on the chapter it selects', () => {
    const two = CURSOR_DOC.indexOf('\nChapter Two\n') + 1;
    expect(chapterIndexAtCursor(CURSOR_DOC, two)).toBe(1);
    expect(chapterSpanAtCursor(CURSOR_DOC, two).start).toBe(two);
  });

  it('returns the whole text when there are no headings', () => {
    const text = 'no headings here\nat all';
    const span = chapterSpanAtCursor(text, 4);
    expect(span).toEqual({ start: 0, end: text.length });
    expect(text.slice(span.start, span.end)).toBe(text);
  });
});
