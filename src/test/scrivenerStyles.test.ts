import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { classifyStyleName, parseScrivenerStyles } from '../dovepress/parsers/scrivenerStyles';

const fixture = (name: string): string =>
  readFileSync(join(process.cwd(), 'src/test/fixtures/realfile', name), 'utf8');

const A = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const C = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
const UNKNOWN = 'dddddddd-dddd-dddd-dddd-dddddddddddd';

describe('classifyStyleName', () => {
  it.each([
    ['Ruby Code', 'code'],
    ['Verbatim', 'code'],
    ['Preformatted Text', 'code'],
    ['Monospace', 'code'],
    ['InfoBox', 'plain'],
    ['WarningBox', 'plain'],
    ['Callout', 'plain'],
    ['Heading 1', 'heading'],
    ['Block Quote', 'quote'],
    ['Emphasis', 'emphasis'],
    ['Strong', 'strong'],
    ['Body', 'plain'],
  ] as const)('%s -> %s', (name, kind) => {
    expect(classifyStyleName(name)).toBe(kind);
  });

  it('checks code before emphasis and strong', () => {
    expect(classifyStyleName('Bold Code')).toBe('code');
    expect(classifyStyleName('Italic Mono')).toBe('code');
  });
});

describe('parseScrivenerStyles with UUID style IDs', () => {
  describe('real Workflow project files', () => {
    const table = parseScrivenerStyles(
      fixture('workflow-styles.xml'),
      fixture('workflow-code.styles'),
    );

    it('resolves paragraph indexes by UUID, not by styles.xml order', () => {
      // InfoBox/WarningBox resolve to plain: box styles are not quotes (fix round B).
      expect([0, 1, 2, 3, 4].map((i) => table.resolve(i, 'para'))).toEqual([
        'plain',
        'code',
        'plain',
        'plain',
        'plain',
      ]);
    });

    it('resolves a character index by UUID', () => {
      expect(table.resolve(4, 'char')).toBe('plain');
    });
  });

  describe('synthetic UUID sources', () => {
    const xml = `<Styles>
  <Style ID="${A}" Type="Para" Name="Heading 1"/>
  <Style ID="${B}" Type="Para" Name="Ruby Code"/>
  <Style ID="${C}" Type="Char" Name="Verbatim Run"/>
</Styles>`;
    const list = [B, UNKNOWN, C].join(',');

    it('takes priority over positional lookup', () => {
      const table = parseScrivenerStyles(xml, list);
      expect(table.resolve(0, 'para')).toBe('code');
    });

    it('keeps the slot as plain for an unknown UUID or an index past the list', () => {
      const table = parseScrivenerStyles(xml, list);
      expect(table.resolve(1, 'para')).toBe('plain');
      expect(table.resolve(3, 'para')).toBe('plain');
    });

    it('falls back to the other kind when the UUID has no style of the asked kind', () => {
      const table = parseScrivenerStyles(xml, list);
      expect(table.resolve(2, 'para')).toBe('code');
      expect(table.resolve(0, 'char')).toBe('code');
    });

    it('ignores case and surrounding whitespace in the list', () => {
      const table = parseScrivenerStyles(xml, ` ${B.toUpperCase()} ,\n${C}`);
      expect(table.resolve(0, 'para')).toBe('code');
      expect(table.resolve(1, 'char')).toBe('code');
    });
  });
});

describe('parseScrivenerStyles without UUIDs', () => {
  it('resolves numeric IDs by ID', () => {
    const xml = `<Styles>
  <Style ID="7" Type="Para" Name="Heading 1"/>
  <Style ID="3" Type="Para" Name="Block Quote"/>
  <Style ID="5" Type="Char" Name="Strong"/>
</Styles>`;
    const table = parseScrivenerStyles(xml, null);
    expect(table.resolve(7, 'para')).toBe('heading');
    expect(table.resolve(3, 'para')).toBe('quote');
    expect(table.resolve(5, 'char')).toBe('strong');
    expect(table.resolve(1, 'para')).toBe('plain');
  });

  it('resolves a name list positionally', () => {
    const table = parseScrivenerStyles(null, 'Body\nHeading 1\nRuby Code\n');
    expect([0, 1, 2].map((i) => table.resolve(i, 'para'))).toEqual(['plain', 'heading', 'code']);
  });
});

describe('classifyStyleName word boundaries (fix round B)', () => {
  it.each(['Internal Monologue', 'Monologue', 'Codex', 'Barcode', 'InfoBox', 'Callout'])('%s is plain', (n) => {
    expect(classifyStyleName(n)).toBe('plain');
  });
  it.each(['Code', 'Mono', 'Source Code', 'Preformatted', 'Monospaced', 'Verbatim', 'Ruby Code'])('%s is code', (n) => {
    expect(classifyStyleName(n)).toBe('code');
  });

  it('a UUID missing from styles.xml resolves to plain, never a positional guess', () => {
    const xml = '<Styles><Style ID="11111111-2222-3333-4444-555555555555" Type="Para" Name="Heading 1"/></Styles>';
    const table = parseScrivenerStyles(xml, '99999999-8888-7777-6666-555555555555');
    expect(table.resolve(0, 'para')).toBe('plain');
  });
});

describe('classifyStyleName letter boundaries (fix round C)', () => {
  it.each(['Code_Block', 'inline_code', 'Code1', 'CodeBlock'])('%s is code', (n) => {
    expect(classifyStyleName(n)).toBe('code');
  });
  it.each(['Monologue', 'Codex', 'Barcode'])('%s stays plain', (n) => {
    expect(classifyStyleName(n)).toBe('plain');
  });
});

describe('classifyStyleName acronyms (re-check lows)', () => {
  it.each(['XMLCode', 'HTMLCode'])('%s is code', (n) => {
    expect(classifyStyleName(n)).toBe('code');
  });
});
