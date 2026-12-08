import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseRtfText, parseScrivenerRtf } from '../dovepress/parsers/rtfParser';

// Round 27 D2: Windows Scrivener writes inline footnotes/annotations with
// escaped braces (\{\\Scrv_fn=...\\end_Scrv_fn\}). Fixtures are real extracts
// (see src/test/fixtures/realfile/README.md).

const FIXTURE_DIR = 'src/test/fixtures/realfile';

function loadFixture(name: string): ArrayBuffer {
  const b = readFileSync(join(process.cwd(), FIXTURE_DIR, name));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
}

function toArrayBuffer(s: string): ArrayBuffer {
  const u8 = new TextEncoder().encode(s);
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
}

const ctx = () => ({
  projectTitle: 'Test Project',
  authorName: 'Test Author',
  comments: new Map(),
  resolveStyle: () => 'plain' as const,
});

const norm = (s: string) => s.replace(/\s+/g, ' ');

const FN_BODY = 'For the purposes of what constitutes a line in Markdown';
const FN_BEFORE = 'fields insert the supplied text';

describe('Round 27 D2: Windows escaped-brace footnotes and annotations', () => {
  it('collects the footnote from manual-footnote.rtf and keeps surrounding text', () => {
    const res = parseScrivenerRtf(loadFixture('manual-footnote.rtf'), ctx());
    const md = norm(res.markdown);

    expect(res.footnotes).toHaveLength(1);
    expect(norm(res.footnotes[0]!)).toContain(FN_BODY);
    expect(md).not.toContain('scrvfn');
    expect(md).not.toContain('Scrv_fn');
    expect(md).toContain(FN_BEFORE);
    // Text after the footnote closer survives in the body.
    expect(md).toContain('For example');
    expect(md.indexOf('For example')).toBeGreaterThan(md.indexOf(FN_BEFORE));
  });

  it('drops the annotation from manual-annotation.rtf and counts it', () => {
    const res = parseScrivenerRtf(loadFixture('manual-annotation.rtf'), ctx());
    const md = norm(res.markdown);

    expect(res.annotationCount).toBeGreaterThanOrEqual(1);
    expect(md).not.toContain('scrvannot');
    expect(md).not.toContain('Scrv_annot');
    expect(md).not.toContain('color=');
    expect(md).not.toContain('(Linked Comment)');
    expect(md).toContain('There are several methods for adding new bookmarks');
  });

  it('still handles the unescaped group form', () => {
    const rtf = '{\\rtf1\\ansi Before {\\Scrv_fn=Note body.\\end_Scrv_fn} after.}';
    const res = parseScrivenerRtf(toArrayBuffer(rtf), ctx());

    expect(res.footnotes).toHaveLength(1);
    expect(norm(res.footnotes[0]!)).toContain('Note body.');
    expect(norm(res.markdown)).not.toContain('scrvfn');
  });

  it('keeps escaped braces in a footnote body as literal text', () => {
    const rtf = '{\\rtf1\\ansi Before \\{\\\\Scrv_fn=Use \\{braces\\} here.\\\\end_Scrv_fn\\} after.}';
    const res = parseScrivenerRtf(toArrayBuffer(rtf), ctx());

    expect(res.footnotes).toHaveLength(1);
    expect(norm(res.footnotes[0]!)).toContain('Use {braces} here.');
    expect(norm(res.markdown)).toContain('after.');
  });

  it('keeps the text in the body when the closer is missing (no capture)', () => {
    const rtf = '{\\rtf1\\ansi Before {\\{\\\\Scrv_fn=Body kept.} After}';
    const res = parseScrivenerRtf(toArrayBuffer(rtf), ctx());

    // Paired-only rewriting: an unpaired opener is literal text, so the
    // would-be footnote body stays in the manuscript body.
    expect(res.footnotes).toHaveLength(0);
    expect(norm(res.markdown)).toContain('Body kept.');
    expect(norm(res.markdown)).toContain('After');
  });

  it('a lone literal opener does not capture text before a real footnote', () => {
    const rtf =
      '{\\rtf1\\ansi Type \\{\\\\Scrv_fn= to start a note. Real text here. ' +
      '\\{\\\\Scrv_fn=Actual note.\\\\end_Scrv_fn\\} Tail.}';
    const res = parseScrivenerRtf(toArrayBuffer(rtf), ctx());

    expect(res.footnotes).toHaveLength(1);
    expect(norm(res.footnotes[0]!)).toContain('Actual note.');
    expect(norm(res.markdown)).toContain('Real text here.');
    expect(norm(res.markdown)).toContain('Tail.');
  });

  it('collects two footnotes in one paragraph', () => {
    const rtf =
      '{\\rtf1\\ansi One \\{\\\\Scrv_fn=First.\\\\end_Scrv_fn\\} two ' +
      '\\{\\\\Scrv_fn=Second.\\\\end_Scrv_fn\\} three.}';
    const res = parseScrivenerRtf(toArrayBuffer(rtf), ctx());

    expect(res.footnotes).toHaveLength(2);
    expect(norm(res.markdown)).not.toContain('scrvfn');
  });

  it('plain mode does not collect footnotes and does not crash', () => {
    const text = parseRtfText(loadFixture('manual-footnote.rtf'));
    expect(norm(text)).toContain(FN_BODY);
  });
});
