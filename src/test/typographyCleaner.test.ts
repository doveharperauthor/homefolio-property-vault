import { beforeAll, describe, it, expect } from 'vitest';
import { cleanTypographicText } from '../dovepress/typographyCleaner';
import { parseManuscriptFile } from '../dovepress/chapterDetector';

// jsdom's Blob has no arrayBuffer(); same FileReader shim as
// fileImportAndFormatting.test.ts — parseManuscriptFile reads .txt via
// file.arrayBuffer(), so the option-path tests need it.
function blobToArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

beforeAll(() => {
  const proto = Blob.prototype as unknown as Record<string, unknown>;
  if (typeof proto['arrayBuffer'] !== 'function') {
    Object.defineProperty(Blob.prototype, 'arrayBuffer', {
      writable: true,
      value(this: Blob) {
        return blobToArrayBuffer(this);
      },
    });
  }
});

describe('cleanTypographicText — quotes', () => {
  it('converts straight double quotes contextually', () => {
    expect(cleanTypographicText('"Hello," she said.').text).toBe('“Hello,” she said.');
    expect(cleanTypographicText('She said "hello" to me.').text).toBe('She said “hello” to me.');
    expect(cleanTypographicText('He said--"Hi."').text).toBe('He said—“Hi.”');
  });

  it('nests single quotes inside double quotes', () => {
    expect(cleanTypographicText('"He said \'go\' loudly."').text).toBe('“He said ‘go’ loudly.”');
  });

  it('curls contractions and possessives', () => {
    expect(cleanTypographicText("don't it's author's o'clock").text).toBe('don’t it’s author’s o’clock');
  });

  it.each(["'90s", "'tis", "'em", "'cause", "'til"])('uses U+2019 for leading %s', (word) => {
    const { text } = cleanTypographicText(word);
    expect(text[0]).toBe('’');
    expect(text).toBe('’' + word.slice(1));
    expect(cleanTypographicText(`Bring ${word} here.`).text).toBe(`Bring ’${word.slice(1)} here.`);
  });

  it('keeps emphasis markers while curling apostrophes', () => {
    expect(cleanTypographicText("*don't stop*").text).toBe('*don’t stop*');
  });
});

describe('cleanTypographicText — dashes, ranges, ellipses', () => {
  it('converts double and triple hyphens to em dashes', () => {
    expect(cleanTypographicText('word--word').text).toBe('word—word');
    expect(cleanTypographicText('He said---then left.').text).toBe('He said—then left.');
  });

  it('converts a spaced hyphen between words to an em dash', () => {
    expect(cleanTypographicText('well - known').text).toBe('well—known');
  });

  it('converts number ranges to en dashes', () => {
    expect(cleanTypographicText('10-20').text).toBe('10–20');
    expect(cleanTypographicText('10 - 20').text).toBe('10–20');
    expect(cleanTypographicText('pages 10 - 20 and 30-40').text).toBe('pages 10–20 and 30–40');
  });

  it('converts ellipses', () => {
    expect(cleanTypographicText('Wait... what?').text).toBe('Wait… what?');
    expect(cleanTypographicText('. . .').text).toBe('…');
    expect(cleanTypographicText('Wait . . . what?').text).toBe('Wait … what?');
  });
});

describe('cleanTypographicText — markdown protection', () => {
  it.each(['*italic*', '**bold**', '_under_', '***both***'])('leaves %s intact', (md) => {
    expect(cleanTypographicText(md)).toEqual({ text: md, changes: 0 });
  });

  it('curls quotes inside emphasis without touching markers', () => {
    expect(cleanTypographicText('*"quoted"*').text).toBe('*“quoted”*');
    expect(cleanTypographicText('**"quoted"**').text).toBe('**“quoted”**');
  });

  it('leaves bare URLs byte-identical', () => {
    const url = 'https://example.com/a-b...c';
    expect(cleanTypographicText(url)).toEqual({ text: url, changes: 0 });
    const sentence = `See ${url} now.`;
    expect(cleanTypographicText(sentence).text).toBe(sentence);
  });

  it('leaves markdown link destinations byte-identical', () => {
    const link = '[text](https://example.com/x-y)';
    expect(cleanTypographicText(link)).toEqual({ text: link, changes: 0 });
  });
});

describe('cleanTypographicText — scene breaks', () => {
  it.each(['*', '**', '***', '* * *', '#', '##', '###', '---', '----', '❧'])(
    'passes %s through unchanged',
    (line) => {
      expect(cleanTypographicText(line)).toEqual({ text: line, changes: 0 });
    },
  );

  it.each(['***', '* * *', '---', '----', '❧'])('keeps %s unchanged between text lines', (line) => {
    const doc = `Some text.\n${line}\nMore text.`;
    expect(cleanTypographicText(doc)).toEqual({ text: doc, changes: 0 });
  });
});

describe('cleanTypographicText — spacing', () => {
  it('collapses interior space and tab runs', () => {
    expect(cleanTypographicText('word   word').text).toBe('word word');
    expect(cleanTypographicText('a\t\tb').text).toBe('a b');
  });

  it('preserves leading indentation exactly', () => {
    expect(cleanTypographicText('  indented  text').text).toBe('  indented text');
    expect(cleanTypographicText('\t\tindented  text').text).toBe('\t\tindented text');
  });

  it('strips trailing whitespace per line', () => {
    expect(cleanTypographicText('line one   \nline two\t').text).toBe('line one\nline two');
  });
});

describe('cleanTypographicText — change counts', () => {
  const cases: Array<[string, number]> = [
    ['...', 3],
    ['. . .', 5],
    ['--', 2],
    ['a---b', 3],
    ['well - known', 3],
    ['10-20', 1],
    ['10 - 20', 3],
    ['"hi"', 2],
    ['a   b', 3],
  ];

  it.each(cases)('counts replaced source characters for %s', (input, expected) => {
    expect(cleanTypographicText(input).changes).toBe(expected);
  });
});

describe('parseManuscriptFile — autoCleanTypography option', () => {
  const raw = '"Hi," she said... it\'s 10-20.';
  const makeFile = () => new File([raw], 't.txt', { type: 'text/plain' });

  it('cleans typography when autoCleanTypography is true', async () => {
    const result = await parseManuscriptFile(makeFile(), { autoCleanTypography: true });
    expect(result.markdown).toContain('“Hi,”');
    expect(result.markdown).toContain('…');
    expect(result.markdown).toContain('it’s');
    expect(result.markdown).toContain('10–20');
    expect(result.markdown).not.toContain('"Hi,"');
    expect(result.markdown).not.toContain("it's");
    expect(result.markdown).not.toContain('10-20');
    expect(result.markdown).not.toContain('...');
  });

  it('returns the input byte-identical without the option', async () => {
    const result = await parseManuscriptFile(makeFile());
    expect(result.markdown).toBe(raw);
  });

  it('returns the input byte-identical when the option is false', async () => {
    const result = await parseManuscriptFile(makeFile(), { autoCleanTypography: false });
    expect(result.markdown).toBe(raw);
  });
});

describe('undo fidelity', () => {
  it('does not mutate the stored snapshot and restores byte-identical originals', () => {
    const rawText = 'Chapter 1\n\n"Hi," she said... it\'s 10-20.';
    const chapters = ['"Wait," he said -- 10 - 20.', "The '90s weren't . . . over."];
    const snapshot = { rawText, chapters: [...chapters] };

    const cleanedRaw = cleanTypographicText(snapshot.rawText).text;
    const cleanedChapters = snapshot.chapters.map((c) => cleanTypographicText(c).text);

    expect(cleanedRaw).toBe('Chapter 1\n\n“Hi,” she said… it’s 10–20.');
    expect(cleanedChapters).toEqual(['“Wait,” he said — 10–20.', 'The ’90s weren’t … over.']);

    expect(snapshot.rawText).toBe(rawText);
    expect(snapshot.chapters[0]).toBe(chapters[0]);
    expect(snapshot.chapters[1]).toBe(chapters[1]);
    expect(snapshot).toEqual({ rawText, chapters });

    const restored = { rawText: snapshot.rawText, chapters: [...snapshot.chapters] };
    expect(restored.rawText).toBe(rawText);
    expect(restored.chapters[0]).toBe(chapters[0]);
    expect(restored.chapters[1]).toBe(chapters[1]);
    expect(restored).toEqual({ rawText, chapters });
  });
});

describe('idempotence', () => {
  it('leaves already-clean text unchanged with zero changes', () => {
    const alreadyClean = '“Hello,” she said — it’s 10–20…';
    expect(cleanTypographicText(alreadyClean)).toEqual({ text: alreadyClean, changes: 0 });
  });

  it('is stable on a second pass over freshly cleaned text', () => {
    const once = cleanTypographicText('"Hi," she said... 10-20.').text;
    expect(cleanTypographicText(once)).toEqual({ text: '“Hi,” she said… 10–20.', changes: 0 });
  });
});
