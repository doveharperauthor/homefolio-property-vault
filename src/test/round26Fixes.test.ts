import { describe, expect, it } from 'vitest';
import {
  parseRtfText,
  parseScrivenerRtf,
  type ScrivenerRtfContext,
} from '../dovepress/parsers/rtfParser';
import { parseScrivenerStyles, type ScrivenerStyleKind } from '../dovepress/parsers/scrivenerStyles';

type ScrInput = Parameters<typeof parseScrivenerRtf>[0];
type PlainInput = Parameters<typeof parseRtfText>[0];
const enc = (s: string) => new TextEncoder().encode(s);

const plainText = (rtf: string): string => {
  const r: unknown = parseRtfText(enc(rtf) as unknown as PlainInput);
  return typeof r === 'string' ? r : String((r as { text?: unknown }).text ?? '');
};

type Resolve = ScrivenerRtfContext['resolveStyle'];
type Comments = ScrivenerRtfContext['comments'];

const makeCtx = (
  resolveStyle: Resolve = () => 'plain',
  comments: Comments = new Map() as Comments,
): ScrivenerRtfContext => ({
  projectTitle: 'Project',
  authorName: 'Author',
  resolveStyle,
  comments,
});

const scr = (rtf: string, ctx: ScrivenerRtfContext = makeCtx()) =>
  parseScrivenerRtf(enc(rtf) as unknown as ScrInput, ctx);

const paraKinds =
  (kinds: Record<number, ScrivenerStyleKind>): Resolve =>
  (n, kind) =>
    kind === 'para' ? (kinds[n] ?? 'plain') : 'plain';

const firstPara = (md: string) => md.split('\n\n')[0];

describe('M1: paragraph style after leading emphasis markers', () => {
  it('turns a bold heading into a ### line without doubled bold', () => {
    const r = scr(
      String.raw`{\rtf1\ansi \b <$Scr_Ps::1>Heading<!$Scr_Ps::1>\b0\par Body\par}`,
      makeCtx(paraKinds({ 1: 'heading' })),
    );
    expect(firstPara(r.markdown)).toBe('### Heading');
    expect(r.markdown).toContain('Body');
    expect(r.markdown).not.toContain('$Scr');
  });

  it('resolves the style with italic and bold markers in either order', () => {
    for (const on of [String.raw`\i\b `, String.raw`\b\i `]) {
      const r = scr(
        String.raw`{\rtf1\ansi ` + on + String.raw`<$Scr_Ps::1>Heading<!$Scr_Ps::1>\b0\i0\par}`,
        makeCtx(paraKinds({ 1: 'heading' })),
      );
      expect(firstPara(r.markdown)).toBe('### Heading');
    }
  });

  it('keeps inner bold in a bold quote', () => {
    const r = scr(
      String.raw`{\rtf1\ansi \b <$Scr_Ps::2>Quoted<!$Scr_Ps::2>\b0\par}`,
      makeCtx(paraKinds({ 2: 'quote' })),
    );
    expect(firstPara(r.markdown)).toBe('> **Quoted**');
  });

  it('leaves a bold-led paragraph without a Ps marker unchanged', () => {
    const r = scr(String.raw`{\rtf1\ansi \b Bold\b0  rest\par}`, makeCtx(paraKinds({ 1: 'heading' })));
    expect(r.markdown).toContain('**Bold**');
    expect(r.markdown).not.toContain('###');
    expect(r.markdown).not.toContain('>');
  });

  it('passes the marker kind to resolveStyle', () => {
    const seen: string[] = [];
    scr(
      String.raw`{\rtf1\ansi <$Scr_Ps::1>A<!$Scr_Ps::1>\par <$Scr_Cs::3>B<!$Scr_Cs::3>\par}`,
      makeCtx((n, kind) => {
        seen.push(`${kind}:${n}`);
        return 'plain';
      }),
    );
    expect(seen).toContain('para:1');
    expect(seen).toContain('char:3');
  });
});

describe('M3/M4: style resolution', () => {
  it('resolves a 0-based ID table by ID, not position', () => {
    const xml =
      '<Styles><Style ID="2" Name="Block Quote"/><Style ID="0" Name="Heading 1"/><Style ID="1" Name="Strong"/></Styles>';
    const s = parseScrivenerStyles(xml, null);
    expect(s.resolve(0, 'para')).toBe('heading');
    expect(s.resolve(1, 'para')).toBe('strong');
    expect(s.resolve(2, 'para')).toBe('quote');
  });

  it('resolves a 1-based ID table by ID and sends unknown IDs to plain', () => {
    const xml =
      '<Styles><Style ID="1" Name="Heading 1"/><Style ID="2" Name="Block Quote"/><Style ID="3" Name="Strong"/></Styles>';
    const s = parseScrivenerStyles(xml, null);
    expect(s.resolve(1, 'para')).toBe('heading');
    expect(s.resolve(2, 'para')).toBe('quote');
    expect(s.resolve(3, 'para')).toBe('strong');
    expect(s.resolve(0, 'para')).toBe('plain');
    expect(s.resolve(4, 'para')).toBe('plain');
  });

  it('resolves a table without IDs by position without the 0/1 collision', () => {
    const xml =
      '<Styles><Style Name="Heading 1"/><Style Name="Block Quote"/><Style Name="Strong"/></Styles>';
    const s = parseScrivenerStyles(xml, null);
    expect(s.resolve(0, 'para')).toBe('heading');
    expect(s.resolve(1, 'para')).toBe('quote');
    expect(s.resolve(3, 'para')).toBe('strong'); // index == length -> last
    expect(s.resolve(4, 'para')).toBe('plain');
  });

  it('lets styles.xml win over content.styles on the same ID', () => {
    const xml = '<Styles><Style ID="1" Name="Heading 1"/></Styles>';
    expect(parseScrivenerStyles(xml, '1:Block Quote').resolve(1, 'para')).toBe('heading');
    const contentXml = '<Styles><Style ID="1" Name="Block Quote"/></Styles>';
    expect(parseScrivenerStyles(xml, contentXml).resolve(1, 'para')).toBe('heading');
  });

  it('lets content.styles fill an ID styles.xml lacks', () => {
    const xml = '<Styles><Style ID="1" Name="Heading 1"/></Styles>';
    const s = parseScrivenerStyles(xml, '2:Block Quote');
    expect(s.resolve(2, 'para')).toBe('quote');
  });

  it('ignores a content.styles XML source with no Style elements', () => {
    const content = '<?xml version="1.0"?>\n<Root>\n<Item>Heading 1</Item>\n<Item>Block Quote</Item>\n</Root>';
    const s = parseScrivenerStyles(null, content);
    for (const n of [0, 1, 2, 3, 4]) expect(s.resolve(n, 'para')).toBe('plain');
  });

  it('keeps paragraph and character styles apart', () => {
    const xml =
      '<Styles><Style ID="1" Name="Strong" Type="Char"/><Style ID="2" Name="Heading 1" Type="Para"/>' +
      '<Style ID="3" Name="Block Quote" Type="Para+Char"/></Styles>';
    const s = parseScrivenerStyles(xml, null);
    expect(s.resolve(1, 'para')).toBe('plain');
    expect(s.resolve(1, 'char')).toBe('strong');
    expect(s.resolve(2, 'char')).toBe('plain');
    expect(s.resolve(2, 'para')).toBe('heading');
    expect(s.resolve(3, 'para')).toBe('quote');
    expect(s.resolve(3, 'char')).toBe('quote');
  });

  it('gives nameless styles no positional slot', () => {
    const s = parseScrivenerStyles('<Styles><Style/><Style Name="Heading 1"/></Styles>', null);
    expect(s.resolve(0, 'para')).toBe('heading');
  });
});

describe('M14: \\ucN is group-scoped', () => {
  it('restores uc after a group that set \\uc0', () => {
    const r = scr(String.raw`{\rtf1\ansi {\uc0 \u8220 x}\u8221 ?y\par}`);
    expect(r.markdown).toContain('\u201cx\u201dy');
  });

  it('does not let an inner \\uc2 eat an outer character', () => {
    const r = scr(String.raw`{\rtf1\ansi {\uc2 \u8220 ??}\u8221 ?xy\par}`);
    expect(r.markdown).toContain('\u201c\u201dxy');
  });
});

describe('M15: \\ansicpg codepages', () => {
  it('decodes \\ansicpg1251 bytes as Cyrillic', () => {
    const rtf = String.raw`{\rtf1\ansi\ansicpg1251 \'c0\'c1\'c2\par}`;
    expect(scr(rtf).markdown).toContain('\u0410\u0411\u0412');
    expect(plainText(rtf)).toContain('\u0410\u0411\u0412');
  });

  it('decodes a two-byte \\ansicpg932 run as one character', () => {
    const md = scr(String.raw`{\rtf1\ansi\ansicpg932 \'82\'a0\par}`).markdown;
    expect(md).toContain('\u3042');
    expect(md).not.toContain('\ufffd');
  });

  it('falls back to windows-1252 for an unknown codepage and flags it', () => {
    const r = scr(String.raw`{\rtf1\ansi\ansicpg9999 caf\'e9\par}`);
    expect(r.markdown).toContain('caf\u00e9');
    expect(r.encodingFallback).toBe(true);
  });

  it('does not flag a supported codepage', () => {
    expect(scr(String.raw`{\rtf1\ansi\ansicpg1252 caf\'e9\par}`).encodingFallback).toBe(false);
  });
});

describe('M16: fldinst inside a skipped destination', () => {
  it('leaks nothing and collects nothing', () => {
    const comments = new Map([['abc-123', { footnote: true, text: 'Hidden note' }]]) as unknown as Comments;
    const r = scr(
      String.raw`{\rtf1\ansi before {\*\somedest text {\field{\*\fldinst HYPERLINK "scrivcmt://ABC-123"}{\fldrslt y}} more hidden text} after\par}`,
      makeCtx(undefined, comments),
    );
    expect(r.markdown).toContain('before');
    expect(r.markdown).toContain('after');
    expect(r.markdown).not.toContain('hidden');
    expect(r.markdown).not.toContain('more');
    expect(r.footnotes).toHaveLength(0);
    expect(r.annotationCount).toBe(0);
  });
});

describe('M12: \\NeXTGraphic attachments', () => {
  const rtf = String.raw`{\rtf1\ansi Before {{\NeXTGraphic Pasted Graphic.png \width2880 \height1800 \appleattachmentpadding0 \appleembedtype0 \appleaqc}\'ac}After\par}`;

  it('drops the file name and counts the image in Scrivener mode', () => {
    const r = scr(rtf);
    expect(r.markdown).not.toContain('Pasted Graphic');
    expect(r.markdown).not.toContain('\u00ac');
    expect(r.markdown).toContain('Before');
    expect(r.markdown).toContain('After');
    expect(r.skippedImageCount).toBe(1);
  });

  it('drops the file name in plain mode', () => {
    const text = plainText(rtf);
    expect(text).not.toContain('Pasted Graphic');
    expect(text).toContain('After');
  });
});
