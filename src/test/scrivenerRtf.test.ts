import { describe, it, expect } from 'vitest';
import { parseRtfText, parseScrivenerRtf, type ScrivenerCommentEntry } from '../dovepress/parsers/rtfParser';
import { parseScrivenerStyles, classifyStyleName } from '../dovepress/parsers/scrivenerStyles';
import { parseInlineImageToken } from '../dovepress/markdownInline';

type Kind = 'heading' | 'quote' | 'emphasis' | 'strong' | 'plain';

const buf = (s: string): ArrayBuffer => new TextEncoder().encode(s).buffer as ArrayBuffer;

const makeCtx = (
  kinds: Record<number, Kind> = {},
  over: {
    projectTitle?: string;
    authorName?: string;
    comments?: Map<string, ScrivenerCommentEntry>;
  } = {},
) => ({
  projectTitle: over.projectTitle ?? 'Project',
  authorName: over.authorName ?? 'Author',
  resolveStyle: (n: number, _kind: 'para' | 'char'): Kind => kinds[n] ?? 'plain',
  comments: over.comments ?? new Map<string, ScrivenerCommentEntry>(),
});

const scriv = (rtf: string, kinds: Record<number, Kind> = {}, over = {}) =>
  parseScrivenerRtf(buf(rtf), makeCtx(kinds, over));

const lines = (md: string) =>
  md
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

describe('parseScrivenerRtf: basics', () => {
  it('keeps bold and italic', () => {
    const r = scriv(String.raw`{\rtf1\ansi Hello \b bold\b0  and \i italic\i0.\par}`);
    expect(r.markdown).toContain('**bold**');
    expect(r.markdown).toContain('*italic*');
  });
});

describe('parseScrivenerRtf: footnotes and annotations', () => {
  it('collects footnote text and leaves nothing at the anchor', () => {
    const r = scriv(String.raw`{\rtf1\ansi Before.{\Scrv_fn=Note text here.\end_Scrv_fn} After.\par}`);
    expect(r.markdown).toContain('Before. After.');
    expect(r.markdown).not.toContain('Note text');
    expect(r.footnotes).toEqual(['Note text here.']);
  });

  it('keeps formatting inside footnotes', () => {
    const r = scriv(String.raw`{\rtf1\ansi Text.{\Scrv_fn=Note with \i word\i0  inside.\end_Scrv_fn}\par}`);
    expect(r.footnotes).toHaveLength(1);
    expect(r.footnotes[0]!).toContain('*word*');
  });

  it('drops annotations and counts them', () => {
    const r = scriv(
      String.raw`{\rtf1\ansi Keep.{\Scrv_annot \color={255,0,0} \text=Secret note\end_Scrv_annot} End.\par}`,
    );
    expect(r.markdown).not.toContain('Secret');
    expect(r.markdown).toContain('Keep.');
    expect(r.markdown).toContain('End.');
    expect(r.annotationCount).toBe(1);
  });
});

describe('parseScrivenerRtf: links', () => {
  it('keeps the link text and drops the URL', () => {
    const r = scriv(
      String.raw`{\rtf1\ansi See {\field{\*\fldinst HYPERLINK "https://example.com"}{\fldrslt click here}} now.\par}`,
    );
    expect(r.markdown).toContain('click here');
    expect(r.markdown).not.toContain('example.com');
    expect(r.linkCount).toBe(1);
  });

  it('counts scrivcmt links as annotations and keeps the anchor text', () => {
    const r = scriv(
      String.raw`{\rtf1\ansi See {\field{\*\fldinst HYPERLINK "scrivcmt://ABC-123"}{\fldrslt anchored words}} now.\par}`,
    );
    expect(r.annotationCount).toBe(1);
    expect(r.markdown).toContain('anchored words');
    expect(r.markdown).not.toContain('scrivcmt');
  });

  it('keeps a hyperlinked picture as a bare image token, not a text link', () => {
    const r = scriv(
      String.raw`{\rtf1\ansi Before.\par {\field{\*\fldinst HYPERLINK "https://example.com"}{\fldrslt {\pict\pngblip 89504e470d0a1a0a}}}\par After.\par}`,
    );
    expect(r.markdown).toContain('![Image](image:pending-1)');
    expect(r.markdown).not.toContain('example.com');
    expect(r.linkCount).toBe(0);
    expect(r.pendingImages).toHaveLength(1);
  });
});

describe('parseScrivenerRtf: images', () => {
  it('extracts a PNG into pendingImages and places a marker on its own line', () => {
    const r = scriv(
      String.raw`{\rtf1\ansi Before {\pict\pngblip\picw100\pich100 89504e470d0a1a0a} After\par}`,
    );
    expect(r.pendingImages).toHaveLength(1);
    expect(r.pendingImages[0]!.mimeType).toBe('image/png');
    expect(r.pendingImages[0]!.bytes[0]).toBe(0x89);
    const ls = lines(r.markdown);
    expect(ls).toContain('![Image](image:pending-1)');
    expect(ls).toContain('Before');
    expect(ls).toContain('After');
    expect(r.markdown).not.toContain('89504e47');
  });

  it('skips WMF images and counts them', () => {
    const r = scriv(String.raw`{\rtf1\ansi Text {\pict\wmetafile8 01000900} more\par}`);
    expect(r.pendingImages).toHaveLength(0);
    expect(r.skippedImageCount).toBe(1);
    expect(r.markdown).not.toContain('01000900');
  });
});

describe('parseScrivenerRtf: tables and lists', () => {
  it('joins table cells with an em dash and counts one table', () => {
    const r = scriv(
      String.raw`{\rtf1\ansi\intbl Cell one\cell Cell two\cell\row\intbl Cell three\cell Cell four\cell\row\pard\par}`,
    );
    expect(r.markdown).toContain('Cell one \u2014 Cell two');
    expect(r.markdown).toContain('Cell three \u2014 Cell four');
    expect(r.tableCount).toBe(1);
  });

  it('drops listtext labels and counts one list', () => {
    const r = scriv(
      String.raw`{\rtf1\ansi\pard\ls1\ilvl0 {\listtext\pard\plain\f0 1.\tab}First item\par\pard\ls1\ilvl0 {\listtext\pard\plain\f0 2.\tab}Second item\par}`,
    );
    expect(r.markdown).toContain('First item');
    expect(r.markdown).toContain('Second item');
    expect(r.markdown).not.toMatch(/1\./);
    expect(r.markdown).not.toMatch(/2\./);
    expect(r.listCount).toBe(1);
  });
});

describe('parseScrivenerRtf: style markers', () => {
  it('turns a heading paragraph style into a ### prefix', () => {
    const r = scriv(String.raw`{\rtf1\ansi <$Scr_Ps::1>Section head\par Body text.\par}`, { 1: 'heading' });
    expect(r.markdown).toContain('### Section head');
    expect(r.markdown).not.toContain('### Body text.');
    expect(r.markdown).not.toContain('<$');
  });

  it('turns a quote paragraph style into a > prefix', () => {
    const r = scriv(String.raw`{\rtf1\ansi <$Scr_Ps::2>Quoted words.\par}`, { 2: 'quote' });
    expect(r.markdown).toContain('> Quoted words.');
  });

  it('wraps an emphasis character style in single asterisks', () => {
    const r = scriv(String.raw`{\rtf1\ansi A <$Scr_Cs::3>special word<!$Scr_Cs::3> here.\par}`, { 3: 'emphasis' });
    expect(r.markdown).toContain('A *special word* here.');
    expect(r.markdown).not.toContain('**special word**');
    expect(r.markdown).not.toContain('<$');
    expect(r.markdown).not.toContain('<!$');
  });

  it('wraps a strong character style to the paragraph end', () => {
    const r = scriv(String.raw`{\rtf1\ansi A <$Scr_Cs::4>bold claim\par}`, { 4: 'strong' });
    expect(r.markdown).toContain('**bold claim**');
  });

  it('strips highlight markers', () => {
    const r = scriv(String.raw`{\rtf1\ansi A <$Scr_H::1>marked<!$Scr_H::1> word.\par}`);
    expect(r.markdown).toContain('A marked word.');
    expect(r.markdown).not.toContain('<$');
    expect(r.markdown).not.toContain('<!$');
  });

  it('strips a paragraph-style closer and still applies the quote style', () => {
    const r = scriv(String.raw`{\rtf1\ansi <$Scr_Ps::0>Quoted text<!$Scr_Ps::0>\par}`, { 0: 'quote' });
    expect(r.markdown).toBe('> Quoted text');
    expect(r.markdown).not.toContain('<!$');
    expect(r.markdown).not.toContain('<$');
  });

  it('ends a character-style span at its closer', () => {
    const r = scriv(String.raw`{\rtf1\ansi She said <$Scr_Cs::2>never<!$Scr_Cs::2> again.\par}`, { 2: 'emphasis' });
    expect(r.markdown).toBe('She said *never* again.');
    expect(r.markdown).not.toContain('again.*');
    expect(r.markdown).not.toContain('<!$');
  });

  it('keeps two closed character spans in one paragraph separate', () => {
    const r = scriv(
      String.raw`{\rtf1\ansi <$Scr_Cs::2>soft<!$Scr_Cs::2> then <$Scr_Cs::3>loud<!$Scr_Cs::3> end.\par}`,
      { 2: 'emphasis', 3: 'strong' },
    );
    expect(r.markdown).toBe('*soft* then **loud** end.');
  });

  it('strips Scrivener closers from footnote text', () => {
    const r = scriv(
      String.raw`{\rtf1\ansi Body.{\Scrv_fn=Note <$Scr_Cs::2>with<!$Scr_Cs::2> <$Scr_H::1>style<!$Scr_H::1>.\end_Scrv_fn} end.\par}`,
      { 2: 'emphasis' },
    );
    expect(r.footnotes).toHaveLength(1);
    expect(r.footnotes[0]).toContain('Note with style.');
    expect(r.footnotes[0]).not.toContain('<!$');
    expect(r.footnotes[0]).not.toContain('<$');
  });

  it('treats an unknown style index as plain', () => {
    const r = scriv(String.raw`{\rtf1\ansi <$Scr_Ps::9>Plain para.\par}`);
    expect(r.markdown).toContain('Plain para.');
    expect(r.markdown).not.toContain('<$');
    expect(r.markdown).not.toContain('###');
    expect(r.markdown).not.toContain('>');
  });
});

describe('parseScrivenerRtf: placeholders', () => {
  it('substitutes author and project title and strips other placeholders', () => {
    const r = scriv(
      '{\\rtf1\\ansi By <$author> \\u8212? <$projecttitle> <$wordcount>\\par}',
      {},
      { authorName: 'Jane Doe', projectTitle: 'My Novel' },
    );
    expect(r.markdown).toContain('By Jane Doe \u2014 My Novel');
    expect(r.markdown).not.toContain('<$');
  });
});

describe('parseScrivenerRtf: unicode', () => {
  it('skips both fallback characters after \\uc2', () => {
    const r = scriv('{\\rtf1\\ansi\\uc2 A\\u8212??B\\par}');
    expect(r.markdown).toContain('A\u2014B');
    expect(r.markdown).not.toContain('?');
  });

  it('skips a \\\'hh fallback after \\u with \\uc1', () => {
    const r = scriv("{\\rtf1\\ansi\\uc1 caf\\u233\\'e9\\par}");
    expect(r.markdown).toContain('caf\u00e9');
    expect(r.markdown.match(/\u00e9/g)).toHaveLength(1);
  });
});

describe('parseRtfText: shared leak fixes', () => {
  it('drops footnote groups', () => {
    const out = parseRtfText(buf(String.raw`{\rtf1\ansi Keep one.{\footnote Secret foot} End.\par}`));
    expect(out).toContain('Keep one.');
    expect(out).toContain('End.');
    expect(out).not.toContain('Secret');
  });

  it('drops annotation groups', () => {
    const out = parseRtfText(buf(String.raw`{\rtf1\ansi Keep.{\*\annotation Secret annot} End.\par}`));
    expect(out).toContain('Keep.');
    expect(out).not.toContain('Secret');
  });

  it('drops fldinst but keeps fldrslt', () => {
    const out = parseRtfText(
      buf(String.raw`{\rtf1\ansi See {\field{\*\fldinst HYPERLINK "http://leak.example"}{\fldrslt shown text}} now.\par}`),
    );
    expect(out).toContain('shown text');
    expect(out).not.toContain('leak.example');
    expect(out).not.toContain('HYPERLINK');
  });

  it('never emits pict hex', () => {
    const out = parseRtfText(buf(String.raw`{\rtf1\ansi Before {\pict\pngblip 89504e470d0a1a0a} after.\par}`));
    expect(out).toContain('Before');
    expect(out).toContain('after.');
    expect(out).not.toContain('89504e47');
  });

  it('drops listtable and listoverridetable', () => {
    const out = parseRtfText(
      buf(
        String.raw`{\rtf1\ansi{\*\listtable{\list\listtemplateid1{\listlevel\levelnfc0 Secret list}}}{\*\listoverridetable{\listoverride\listid1\ls1}}Body text.\par}`,
      ),
    );
    expect(out).toContain('Body text.');
    expect(out).not.toContain('Secret');
  });

  it('drops generator and themedata groups', () => {
    const out = parseRtfText(
      buf(String.raw`{\rtf1\ansi{\*\generator Riched20 Secret gen;}{\*\themedata 504b0304}Body text.\par}`),
    );
    expect(out).toContain('Body text.');
    expect(out).not.toContain('Secret');
    expect(out).not.toContain('504b0304');
  });
});

describe('parseRtfText: regression anchor', () => {
  it('still handles bold, italic and paragraphs', () => {
    const out = parseRtfText(buf(String.raw`{\rtf1\ansi One \b bold\b0  and \i it\i0.\par Two.\par}`));
    expect(out).toContain('**bold**');
    expect(out).toContain('*it*');
    expect(out).toMatch(/One[\s\S]*\n[\s\S]*Two\./);
  });
});

describe('scrivenerStyles', () => {
  it('resolves styles by ID', () => {
    const xml = '<Styles><Style ID="1" Name="Heading 1"/><Style ID="2" Name="Block Quote"/></Styles>';
    const s = parseScrivenerStyles(xml, null);
    expect(s.resolve(1, 'para')).toBe('heading');
    expect(s.resolve(2, 'para')).toBe('quote');
    expect(s.resolve(99, 'para')).toBe('plain');
  });

  it('classifies style names', () => {
    expect(classifyStyleName('Emphasis')).toBe('emphasis');
    expect(classifyStyleName('Strong')).toBe('strong');
    expect(classifyStyleName('Caption')).toBe('plain');
  });

  it('falls back to 1-based position when IDs are missing', () => {
    const xml = '<Styles><Style Name="Normal"/><Style Name="Heading 2"/></Styles>';
    const s = parseScrivenerStyles(xml, null);
    expect(s.resolve(2, 'para')).toBe('heading');
  });

  it('keeps styles.xml ahead of content style lines', () => {
    const xml = '<Styles><Style Name="Normal"/><Style Name="Heading 2"/></Styles>';
    const s = parseScrivenerStyles(xml, '1:Block Quote\n7:Block Quote');
    expect(s.resolve(1, 'para')).toBe('heading'); // styles.xml slot 1 wins
    expect(s.resolve(7, 'para')).toBe('quote'); // content.styles fills what styles.xml lacks
  });
});

describe('parseScrivenerRtf: linked footnotes and comments', () => {
  const linkedField = (uuid: string) =>
    String.raw`{\field{\*\fldinst HYPERLINK "scrivcmt://${uuid}"}{\fldrslt anchor}}`;

  it('collects a linked footnote from the sidecar', () => {
    const comments = new Map<string, ScrivenerCommentEntry>([
      ['aaaa-1', { text: 'Linked note.', footnote: true }],
    ]);
    const r = scriv(String.raw`{\rtf1\ansi Body ${linkedField('aaaa-1')} end.\par}`, {}, { comments });
    expect(r.footnotes).toEqual(['Linked note.']);
    expect(r.markdown).toContain('anchor');
    expect(r.annotationCount).toBe(0);
  });

  it('drops a linked comment from the sidecar', () => {
    const comments = new Map<string, ScrivenerCommentEntry>([
      ['aaaa-1', { text: 'Side comment.', footnote: false }],
    ]);
    const r = scriv(String.raw`{\rtf1\ansi Body ${linkedField('aaaa-1')} end.\par}`, {}, { comments });
    expect(r.footnotes).toEqual([]);
    expect(r.annotationCount).toBe(1);
    expect(r.markdown).not.toContain('Side comment.');
  });

  it('drops a scrivcmt reference with no sidecar entry', () => {
    const r = scriv(String.raw`{\rtf1\ansi Body ${linkedField('bbbb-2')} end.\par}`);
    expect(r.footnotes).toEqual([]);
    expect(r.annotationCount).toBe(1);
  });

  it('collects inline and linked footnotes in appearance order', () => {
    const comments = new Map<string, ScrivenerCommentEntry>([
      ['aaaa-1', { text: 'Linked.', footnote: true }],
    ]);
    const r = scriv(
      String.raw`{\rtf1\ansi A{\Scrv_fn=First.\end_Scrv_fn} B ${linkedField('aaaa-1')} C{\Scrv_fn=Third.\end_Scrv_fn}\par}`,
      {},
      { comments },
    );
    expect(r.footnotes).toEqual(['First.', 'Linked.', 'Third.']);
  });

  it('matches Scrv_fn case-insensitively', () => {
    const r = scriv(String.raw`{\rtf1\ansi Body {\scrv_fn=Lower note.\end_scrv_fn} end.\par}`);
    expect(r.footnotes).toEqual(['Lower note.']);
  });

  it('leaves no Scrivener markers in the output', () => {
    const r = scriv(
      String.raw`{\rtf1\ansi <$Scr_Ps::1>Head<!$Scr_Ps::1>\par A <$Scr_Cs::2>word<!$Scr_Cs::2> and <$Scr_H::1>marked<!$Scr_H::1> <$wordcount> end.\par <$ScrKeepWithNext>Kept.\par <$ScrKeepWithNextSplittable>Split.\par}`,
      { 1: 'heading', 2: 'emphasis' },
    );
    expect(r.markdown).not.toContain('<$');
    expect(r.markdown).not.toContain('<!$');
    expect(r.markdown).toContain('### Head');
    expect(r.markdown).not.toContain('### Head<');
    expect(r.markdown).toContain('A *word* and marked');
    expect(r.markdown).toContain('Kept.');
    expect(r.markdown).toContain('Split.');
  });

  it('emits a pict token that parseInlineImageToken accepts', () => {
    const r = scriv(String.raw`{\rtf1\ansi Before.\par {\pict\pngblip 89504e470d0a1a0a}\par After.\par}`);
    const tokenLine = r.markdown.split('\n').find((line) => line.includes('image:pending-1'));
    expect(tokenLine).toBeDefined();
    const token = parseInlineImageToken(tokenLine!.trim());
    expect(token).not.toBeNull();
    expect(token!.imageId).toBe('pending-1');
  });

  it('continues image numbering across documents that share a counter', () => {
    const counter = { next: 0 };
    const rtf = String.raw`{\rtf1\ansi Text.\par {\pict\pngblip 89504e470d0a1a0a}\par}`;
    const first = parseScrivenerRtf(buf(rtf), { ...makeCtx(), imageCounter: counter });
    const second = parseScrivenerRtf(buf(rtf), { ...makeCtx(), imageCounter: counter });
    expect(first.pendingImages.map((i) => i.placeholderId)).toEqual(['pending-1']);
    expect(second.pendingImages.map((i) => i.placeholderId)).toEqual(['pending-2']);
    expect(second.pendingImages[0]!.fileName).toBe('scrivener-image-2.png');
    expect(second.markdown).toContain('![Image](image:pending-2)');
    expect(second.markdown).not.toContain('image:pending-1)');
  });
});
