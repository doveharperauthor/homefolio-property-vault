import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseRtfText, parseScrivenerRtf } from '../dovepress/parsers/rtfParser';

// Round 27 D3: Scrivener paragraph breaks are \<newline> + \pard (no \par).
// Fixture is a real Mac extract (see src/test/fixtures/realfile/README.md).

const FIXTURE = join(process.cwd(), 'src/test/fixtures/realfile/workflow-intro.rtf');

const ctx = () => ({
  projectTitle: 'Test Project',
  authorName: 'Tester',
  comments: new Map(),
  resolveStyle: () => 'plain' as const,
});

function toArrayBuffer(b: Buffer): ArrayBuffer {
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
}

// Body strings use JS escapes: '\\' is one backslash, '\n' is LF.
const doc = (body: string) =>
  '{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Helvetica;}}\\f0\\fs24 ' + body + '}';

function scr(body: string): string {
  return parseScrivenerRtf(toArrayBuffer(Buffer.from(doc(body), 'latin1')), ctx()).markdown;
}

const between = (md: string, a: string, b: string) =>
  md.slice(md.indexOf(a), md.indexOf(b) + b.length);

describe('Round 27 D3: Scrivener paragraph breaks without \\par', () => {
  it('real Mac fixture: epigraph and body are separate paragraphs', () => {
    const md = parseScrivenerRtf(toArrayBuffer(readFileSync(FIXTURE)), ctx()).markdown;
    expect(md).not.toContain('ShermerLørem');
    expect(md).toMatch(/Michael Shermer[*_]*\n\n[*_]*Lørem/);
  });

  it('\\pard without a preceding line-break signal is a formatting reset', () => {
    const md = scr('Alpha\\pard\\tx720 Bravo');
    const seg = between(md, 'Alpha', 'Bravo');
    expect(seg).not.toContain('\n');
    expect(seg).toMatch(/^Alpha ?Bravo$/);
  });

  it('backslash-newline followed by \\pard splits paragraphs', () => {
    const md = scr('Alpha\\\n\\pard\\tx720 Bravo');
    expect(between(md, 'Alpha', 'Bravo')).toBe('Alpha\n\nBravo');
  });

  it('backslash-newline is a paragraph break even without \\pard (same-style paragraphs)', () => {
    const md = scr('First paragraph.\\\nSecond paragraph.\\\nThird.');
    expect(between(md, 'First paragraph.', 'Second paragraph.')).toBe('First paragraph.\n\nSecond paragraph.');
    expect(between(md, 'Second paragraph.', 'Third.')).toBe('Second paragraph.\n\nThird.');
  });

  it('consecutive backslash-newlines do not create empty paragraphs', () => {
    const md = scr('Alpha\\\n\\\nBravo');
    expect(between(md, 'Alpha', 'Bravo')).toBe('Alpha\n\nBravo');
    expect(md).not.toContain('\n\n\n');
  });

  it('an escaped backslash at end of line stays a literal backslash', () => {
    const md = scr('Path C:\\\\Documents end');
    expect(md).toContain('C:\\Documents');
    expect(between(md, 'Path', 'end')).not.toContain('\n\n');
  });

  it('\\par followed by backslash-newline and \\pard breaks exactly once', () => {
    const md = scr('Alpha\\par\\\n\\pard\\tx720 Bravo');
    expect(between(md, 'Alpha', 'Bravo')).toBe('Alpha\n\nBravo');
    expect(md).not.toContain('\n\n\n');
  });

  it('bold/italic markers stay balanced across the new break', () => {
    const md = scr('\\b Bold start\\\n\\pard\\tx720 still bold\\b0 plain');
    expect(md).toContain('**Bold start**');
    expect(md).toContain('**still bold**');
    expect(md).not.toContain('***');
  });

  it('plain mode keeps legacy behavior on the real fixture', () => {
    const out = parseRtfText(toArrayBuffer(readFileSync(FIXTURE)));
    // Plain mode does not process Scrivener markers or the new break rule:
    // the two paragraphs stay merged on one line (legacy behavior).
    expect(between(out, 'Michael Shermer', 'Lørem')).not.toContain('\n\n');
  });

  it('plain mode ignores the line-break signal entirely', () => {
    const out = parseRtfText(toArrayBuffer(Buffer.from(doc('Alpha\\\n\\pard\\tx720 Bravo'), 'latin1')));
    expect(between(out, 'Alpha', 'Bravo')).not.toContain('\n\n');
  });

  it('plain mode \\par document is unchanged', () => {
    const out = parseRtfText(toArrayBuffer(Buffer.from('{\\rtf1\\ansi First\\par Second}', 'latin1')));
    expect(out).toMatch(/First\s*\n\n\s*Second/);
    expect(out).not.toContain('\n\n\n');
  });
});
