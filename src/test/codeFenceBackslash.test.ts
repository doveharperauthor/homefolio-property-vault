// Round 28 fix — code fences must not render stray backslashes. The
// heading-line escape used to run inside fences at import (`\# Output`),
// and Scrivener's placeholder escape (`\<$img:`) reached the <pre> raw.
// Import now leaves fenced lines verbatim; rendering unescapes legacy
// fence text so already-imported books display correctly too.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { detectChapters, fencedLineFlags } from '../dovepress/chapterDetector';
import { serializeChaptersToMarkdown } from '../dovepress/chapterFormat';
import { chapterXhtml } from '../dovepress/export';
import { parseContentBlocks } from '../dovepress/narrativeBlocks';
import { buildScrivenerProjection, parseScrivenerProject } from '../dovepress/parsers/scrivenerParser';
import { DEFAULT_THEMES } from '../dovepress/themes';
import type { Chapter, ThemeSettings } from '../dovepress/types';

const F = '```';

const ch = (title: string, content: string, order: number): Chapter => ({
  id: `c${order}`, title, content, order,
});

function render(content: string, overrides: Partial<ThemeSettings> = {}): string {
  const base = DEFAULT_THEMES[0]!;
  const theme: ThemeSettings = { ...base, dropCaps: false, ...overrides };
  const chapter: Chapter = { id: 'c1', title: 'One', content, order: 0 };
  return chapterXhtml(chapter, theme, 0, new Map(), null);
}

const fixtureDir = join(process.cwd(), 'src/test/fixtures/realfile');
function fixture(name: string): Buffer {
  return readFileSync(join(fixtureDir, name));
}

// Text of every code block in the content, in order.
function codeTexts(content: string): string[] {
  const out: string[] = [];
  for (const block of parseContentBlocks(content)) {
    if (block.kind === 'code') out.push(block.text);
  }
  return out;
}

// Opener, body and closer lines of every paired fence, joined.
function fencedText(content: string): string {
  const lines = content.split(/\r?\n/);
  const flags = fencedLineFlags(lines);
  return lines.filter((_, i) => flags[i]).join('\n');
}

const UUID = '11111111-2222-3333-4444-555555555555';

async function importChapters(files: { rtf: Buffer; styles?: Buffer; stylesXml?: Buffer }) {
  const scrivx =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<ScrivenerProject Version="2.0"><Binder>' +
    `<BinderItem UUID="DRAFT" Type="DraftFolder"><Title>Draft</Title><Children><BinderItem UUID="${UUID}" Type="Text"><Title>Workflow</Title></BinderItem></Children></BinderItem>` +
    '<BinderItem UUID="RESEARCH" Type="ResearchFolder"><Title>Research</Title></BinderItem>' +
    '<BinderItem UUID="TRASH" Type="TrashFolder"><Title>Trash</Title></BinderItem>' +
    '</Binder></ScrivenerProject>';
  const zip = new JSZip();
  zip.file('MyBook.scriv/MyBook.scrivx', scrivx);
  zip.file(`MyBook.scriv/Files/Data/${UUID}/content.rtf`, files.rtf);
  if (files.styles) zip.file(`MyBook.scriv/Files/Data/${UUID}/content.styles`, files.styles);
  if (files.stylesXml) zip.file('MyBook.scriv/Files/styles.xml', files.stylesXml);
  const project = await parseScrivenerProject(zip, 'mybook.scriv.zip');
  const projection = buildScrivenerProjection(project, 'B', { includeExcluded: false, includeMatter: true });
  return projection.chapters;
}

function importRealWorkflow() {
  return importChapters({
    rtf: fixture('workflow-code.rtf'),
    styles: fixture('workflow-code.styles'),
    stylesXml: fixture('workflow-styles.xml'),
  });
}

const EXPECTED_RUBY = [
  '# Output "I love Ruby"',
  'say = "I love Ruby"',
  'puts say',
  '',
  '# Output "I *LOVE* RUBY"',
  "say['love'] = \"*love*\"",
  'puts say.upcase',
  '',
  '# Output "I *love* Ruby"',
  '# five times',
  '5.times { puts say }',
];

describe('code fence backslashes: import path', () => {
  it('keeps genuine \\< in imported code', async () => {
    const chapters = await importSynthetic("grep '\\\\<w\\\\>' f", 'Plain prose.');
    const content = chapters.map((c) => c.content).join('\n');
    expect(fencedText(content)).toContain("grep '\\<w\\>' f");
    expect(codeTexts(content).join('\n')).toContain("grep '\\<w\\>' f");
  });

  it('escapes prose #-lines in a chapter that also has a code fence', async () => {
    const chapters = await importSynthetic('# Output', '#hashtag prose');
    const content = chapters.map((c) => c.content).join('\n');
    expect(content).toContain('\\#hashtag prose');
    expect(content.split('\n')).toContain('# Output');
    expect(content).not.toContain('\\# Output');
  });

  it('real Scrivener import yields code text without backslashes', async () => {
    const chapters = await importRealWorkflow();
    const chapter = chapters.find((c) => c.content.includes(F));
    expect(chapter).toBeDefined();
    const content = chapter!.content;
    expect(fencedText(content)).not.toContain('\\#');
    expect(content).not.toContain('\\# Output');
    expect(content.split('\n')).toContain('# Output "I love Ruby"');
    const texts = codeTexts(content);
    expect(texts.length).toBeGreaterThan(0);
    expect(texts[0]!.split('\n')).toEqual(EXPECTED_RUBY);
  });

  it('freshly imported chapters round-trip byte-equal through serialize -> detectChapters', async () => {
    const chapters = await importRealWorkflow();
    const md = serializeChaptersToMarkdown(chapters);
    const back = detectChapters(md);
    expect(back.map((c) => c.content)).toEqual(chapters.map((c) => c.content));
  });

  it('still escapes a #-starting prose line outside any fence', async () => {
    const body = '#hashtag prose';
    const rtf = Buffer.from(
      `{\\rtf1\\ansi\\ansicpg1252\\deff0 {\\fonttbl {\\f0 Times New Roman;}}\\f0\\fs24 ${body}\\par}`,
    );
    const chapters = await importChapters({ rtf });
    expect(chapters).toHaveLength(1);
    const content = chapters[0]!.content;
    expect(content).toContain('\\#hashtag prose');
    expect(content.split('\n').every((line) => !line.trim().startsWith('#hashtag'))).toBe(true);
  });

  // Para-style index 1 is "Ruby Code" in workflow-code.styles (classifies
  // as code). In RTF source Scrivener writes the placeholder escape as an
  // escaped backslash + `<` (`\\<$img:`), which the parser preserves as
  // `\<$img:` — verified against the real manual RTF bytes.
  const CODE_PS = 1;
  const syntheticRtf = (codeLine: string, proseLine: string): Buffer =>
    Buffer.from(
      `{\\rtf1\\ansi\\ansicpg1252\\deff0{\\fonttbl{\\f0 Menlo;}}\\pard ${proseLine}\\par\n` +
        `<$Scr_Ps::${CODE_PS}>${codeLine}\\par\n<!$Scr_Ps::${CODE_PS}>after`,
    );
  const importSynthetic = (codeLine: string, proseLine: string) =>
    importChapters({
      rtf: syntheticRtf(codeLine, proseLine),
      styles: fixture('workflow-code.styles'),
      stylesXml: fixture('workflow-styles.xml'),
    });

  it('stores the Scrivener \\<$img: placeholder in fences without the backslash', async () => {
    const chapters = await importSynthetic('\\\\<$img:X>', 'Plain prose.');
    const content = chapters.map((c) => c.content).join('\n');
    expect(fencedText(content)).toContain('<$img:X>');
    expect(fencedText(content)).not.toContain('\\<');
    expect(codeTexts(content).join('\n')).toContain('<$img:X>');
    expect(codeTexts(content).join('\n')).not.toContain('\\<');
  });

  it('leaves prose \\< outside fences untouched at import', async () => {
    const chapters = await importSynthetic('\\\\<$img:X>', 'Prose \\\\<keep> here.');
    const content = chapters.map((c) => c.content).join('\n');
    expect(content).toContain('Prose \\<keep> here.');
    expect(fencedText(content)).not.toContain('\\<');
  });
});

describe('code fence backslashes: render path', () => {
  it('leaves genuine \\< in code alone (regex word boundary)', () => {
    const c = [`${F}text`, "grep '\\<word\\>' file", F].join('\n');
    expect(codeTexts(c)[0]).toBe("grep '\\<word\\>' file");
  });

  it('does not unescape an escaped backslash before <$', () => {
    const c = [`${F}text`, 'a \\\\<$x>', F].join('\n');
    expect(codeTexts(c)[0]).toBe('a \\\\<$x>');
  });

  it('unescapes \\<$ at the very start of a code body', () => {
    const c = [`${F}text`, '\\<$img:X>', F].join('\n');
    expect(codeTexts(c)[0]).toBe('<$img:X>');
  });

  it('renders a #-line inside a verse fence as plain verse text', () => {
    const blocks = parseContentBlocks([`${F}verse`, 'Roses are red', '# not a heading', F].join('\n'));
    expect(blocks).toHaveLength(1);
    const block = blocks[0]!;
    expect(block.kind).toBe('verse');
    if (block.kind === 'verse') {
      expect(block.lines).toEqual(['Roses are red', '# not a heading']);
    }
  });

  const content = [
    'Before.',
    '',
    `${F}text`,
    '\\# Output "I love Ruby"',
    ' \\<$img:X>',
    F,
    '',
    'After.',
  ].join('\n');

  it('parseContentBlocks unescapes line-start \\# and \\<$ in code blocks', () => {
    const texts = codeTexts(content);
    expect(texts).toHaveLength(1);
    const lines = texts[0]!.split('\n');
    expect(lines).toEqual(['# Output "I love Ruby"', ' <$img:X>']);
  });

  it('keeps indentation before an escaped # and leaves mid-line \\# alone', () => {
    const c = [`${F}text`, '  \\# indented', 're = /a\\#b/', F].join('\n');
    expect(codeTexts(c)[0]!.split('\n')).toEqual(['  # indented', 're = /a\\#b/']);
  });

  it('chapterXhtml shows no literal backslashes for the code lines', () => {
    const xhtml = render(content);
    expect(xhtml).toContain('# Output');
    expect(xhtml).toContain('&lt;$img:X&gt;');
    expect(xhtml).not.toContain('\\#');
    expect(xhtml).not.toContain('\\&lt;');
  });
});

describe('code fence backslashes: round-trip stability', () => {
  it('a stray bare fence line in one chapter does not swallow the next chapter fence', () => {
    const a = ['Prose with a stray fence line.', '', F, '', 'More prose.'].join('\n');
    const b = ['Intro.', '', `${F}text`, '# Output', F, '', 'Outro.'].join('\n');
    const back = detectChapters(serializeChaptersToMarkdown([ch('One', a, 0), ch('Two', b, 1)]));
    expect(back).toHaveLength(2);
    expect(back.map((c) => c.title)).toEqual(['One', 'Two']);
    expect(back[0]!.content).toBe(a);
    expect(codeTexts(back[1]!.content)).toEqual(['# Output']);
  });

  it('serialize -> detectChapters -> parse gives identical code text', () => {
    const content = [
      'Intro.',
      '',
      `${F}text`,
      '\\# Output "I love Ruby"',
      ' \\<$img:X>',
      F,
      '',
      'Outro.',
    ].join('\n');
    const first = codeTexts(content);
    expect(first[0]).not.toContain('\\');
    const md = serializeChaptersToMarkdown([ch('One', content, 0)]);
    const back = detectChapters(md);
    expect(back).toHaveLength(1);
    const second = codeTexts(back[0]!.content);
    expect(second).toEqual(first);
  });
});
