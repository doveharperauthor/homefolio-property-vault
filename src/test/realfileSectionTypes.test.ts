import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  availableScrivenerOptions,
  buildScrivenerProjection,
  parseScrivenerProject,
} from '../dovepress/parsers/scrivenerParser';

// Round 27 D1: real Scrivener 3 SectionTypes shape.
// Fixtures are verbatim <SectionTypes> blocks from real projects
// (see src/test/fixtures/realfile/README.md).

const OPTS = { includeExcluded: false, includeMatter: true };
const UNREAD = /section types could not be read/i;

function fixture(file: string): string {
  return readFileSync(join(process.cwd(), 'src/test/fixtures/realfile', file), 'utf8');
}

function typeId(xml: string, name: string): string {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`<Type\\s+[^>]*ID="([^"]+)"[^>]*>\\s*${esc}\\s*</Type>`).exec(xml);
  if (!m) throw new Error(`type "${name}" not found in fixture`);
  return m[1]!;
}

function rtf(body: string): string {
  return `{\\rtf1\\ansi\\ansicpg1252\\deff0 {\\fonttbl {\\f0 Times New Roman;}}\\f0\\fs24 ${body}\\par}`;
}

function item(
  uuid: string,
  title: string,
  o: { type?: 'Text' | 'Folder'; sectionType?: string; children?: string } = {},
): string {
  const meta = o.sectionType
    ? `<MetaData><IncludeInCompile>Yes</IncludeInCompile><SectionType>${o.sectionType}</SectionType></MetaData>`
    : '';
  const kids = o.children ? `<Children>${o.children}</Children>` : '';
  return `<BinderItem UUID="${uuid}" Type="${o.type ?? 'Text'}"><Title>${title}</Title>${meta}${kids}</BinderItem>`;
}

async function projectWith(sectionTypesXml: string, items: string, bodies: Record<string, string>) {
  const zip = new JSZip();
  const scrivx =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    `<ScrivenerProject Version="2.0">${sectionTypesXml}<Binder>` +
    '<BinderItem UUID="DRAFT" Type="DraftFolder"><Title>Manuscript</Title>' +
    `<Children>${items}</Children></BinderItem></Binder></ScrivenerProject>`;
  zip.file('MyBook.scriv/MyBook.scrivx', scrivx);
  for (const [uuid, body] of Object.entries(bodies)) {
    zip.file(`MyBook.scriv/Files/Data/${uuid}/content.rtf`, rtf(body));
  }
  return parseScrivenerProject(zip, 'MyBook.scriv.zip');
}

describe('Round 27 D1: real SectionTypes shape', () => {
  const manual = fixture('manual-sectiontypes.xml');
  const workflow = fixture('workflow-sectiontypes.xml');

  it('manual types: Part at folder level 2, Chapter + ToC at level 3, Appendix matter, Subsection scene', async () => {
    const items = item('L1', 'Book', {
      type: 'Folder',
      children:
        item('L2', 'Part Folder', {
          type: 'Folder',
          children: item('L3', 'Chapter Folder', {
            type: 'Folder',
            children:
              item('D1', 'Body') +
              item('D2', 'Sub', { sectionType: typeId(manual, 'Subsection with Chapter Return Link') }),
          }),
        }) + item('D3', 'Back', { sectionType: typeId(manual, 'Appendix') }),
    });
    const project = await projectWith(manual, items, { D1: 'Body text.', D2: 'Sub text.', D3: 'Back text.' });

    expect(project.warnings.some((w) => UNREAD.test(w))).toBe(false);
    expect(availableScrivenerOptions(project, false)).toContain('C');

    const projection = buildScrivenerProjection(project, 'C', OPTS);
    expect(projection.parts.map((p) => p.title)).toContain('Part Folder');
    const part = projection.parts.find((p) => p.title === 'Part Folder')!;
    const chapter = projection.chapters.find((c) => c.title === 'Chapter Folder');
    expect(chapter).toBeDefined();
    expect(chapter!.partId).toBe(part.id);
    // Appendix override -> matter chapter kept out of the contents page.
    expect(projection.chapters.find((c) => c.title === 'Back')!.includeInToc).toBe(false);
    // Subsection override -> scene inside the chapter, not its own chapter.
    expect(projection.chapters.map((c) => c.title)).not.toContain('Sub');
    expect(chapter!.content).toContain('Sub text.');
  });

  it('workflow types: no unread warning; Frontmatter override is matter', async () => {
    const items =
      item('F1', 'Front', { sectionType: typeId(workflow, 'Frontmatter') }) + item('F2', 'Body');
    const project = await projectWith(workflow, items, { F1: 'Front text.', F2: 'Body text.' });

    expect(project.warnings.some((w) => UNREAD.test(w))).toBe(false);
    const projection = buildScrivenerProjection(project, 'C', OPTS);
    expect(projection.chapters.find((c) => c.title === 'Front')!.includeInToc).toBe(false);
  });

  it('matter container: descendants stitch normally, chapters stay out of the ToC', async () => {
    const items =
      item('APP', 'Appendices', {
        type: 'Folder',
        sectionType: typeId(manual, 'Appendix'),
        children:
          item('AC', 'Glossary', {
            type: 'Folder',
            sectionType: typeId(manual, 'Chapter + ToC'),
            children: item('AS1', 'Entry One') + item('AS2', 'Entry Two'),
          }) + item('AL', 'Colophon', { sectionType: typeId(manual, 'Appendix') }),
      }) + item('M1', 'Main Chapter');
    const project = await projectWith(manual, items, {
      AS1: 'First entry text.',
      AS2: 'Second entry text.',
      AL: 'Colophon text.',
      M1: 'Main text.',
    });

    const projection = buildScrivenerProjection(project, 'C', OPTS);
    const titles = projection.chapters.map((c) => c.title);
    // No per-document explosion: scenes stitch into their chapter.
    expect(titles).not.toContain('Entry One');
    expect(titles).not.toContain('Entry Two');
    const glossary = projection.chapters.find((c) => c.title === 'Glossary')!;
    expect(glossary.content).toContain('First entry text.');
    expect(glossary.content).toContain('Second entry text.');
    expect(glossary.includeInToc).toBe(false);
    // Matter leaf inside the container keeps its own out-of-ToC chapter.
    expect(projection.chapters.find((c) => c.title === 'Colophon')!.includeInToc).toBe(false);
    // Chapters outside the matter container are unaffected.
    expect(projection.chapters.find((c) => c.title === 'Main Chapter')!.includeInToc).not.toBe(false);
  });

  it('matter container: scene descendants stitch into their parent scene chapter', async () => {
    const items =
      item('APP', 'Appendices', {
        type: 'Folder',
        sectionType: typeId(manual, 'Appendix'),
        children: item('A1', 'Appendix A', {
          type: 'Folder',
          sectionType: typeId(manual, 'Subsection with Chapter Return Link'),
          children: item('S1', 'Sub One') + item('S2', 'Sub Two'),
        }) + item('A2', 'Appendix B'),
      }) + item('TAIL', 'Closing note');
    const project = await projectWith(manual, items, {
      S1: 'Sub one text.',
      S2: 'Sub two text.',
      A2: 'Appendix B text.',
      TAIL: 'Closing text.',
    });

    const projection = buildScrivenerProjection(project, 'C', OPTS);
    const titles = projection.chapters.map((c) => c.title);
    // Appendix A's scenes stitch into it; Appendix B stays its own chapter.
    expect(titles).not.toContain('Sub One');
    expect(titles).not.toContain('Sub Two');
    const a = projection.chapters.find((c) => c.title === 'Appendix A')!;
    expect(a.content).toContain('Sub one text.');
    expect(a.content).toContain('Sub two text.');
    expect(a.includeInToc).toBe(false);
    expect(projection.chapters.find((c) => c.title === 'Appendix B')!.includeInToc).toBe(false);
    // The scene after the container does not stitch into text before it.
    const tail = projection.chapters.find((c) => c.title === 'Closing note')!;
    expect(tail.content).toContain('Closing text.');
    expect(tail.includeInToc).not.toBe(false);
  });

  it('classifies Appendix Subsection and Sub-Chapter as scenes', async () => {
    const items =
      item('P1', 'Part Folder', {
        type: 'Folder',
        sectionType: typeId(manual, 'Part'),
        children:
          item('D1', 'Chapter Folder', {
            type: 'Folder',
            sectionType: typeId(manual, 'Chapter + ToC'),
            children: item('D2', 'Sub Doc', { sectionType: typeId(manual, 'Subsection with Chapter Return Link') }),
          }),
      });
    const project = await projectWith(manual, items, { D2: 'Sub text.' });
    const chapter = buildScrivenerProjection(project, 'C', OPTS).chapters.find((c) => c.title === 'Chapter Folder')!;
    expect(chapter.content).toContain('Sub text.');
    expect(chapter.includeInToc).not.toBe(false);
  });

  it('keeps reading the legacy TypeDefinition shape', async () => {
    const legacy =
      '<SectionTypes><TypeDefinitions>' +
      '<TypeDefinition UUID="legacy-appendix" Name="Appendix"><Name>Appendix</Name></TypeDefinition>' +
      '</TypeDefinitions><LevelTypes><Folders><Type>legacy-appendix</Type></Folders></LevelTypes></SectionTypes>';
    const items = item('G1', 'Back', { sectionType: 'legacy-appendix' }) + item('G2', 'Body');
    const project = await projectWith(legacy, items, { G1: 'Back text.', G2: 'Body text.' });

    expect(project.warnings.some((w) => UNREAD.test(w))).toBe(false);
    const projection = buildScrivenerProjection(project, 'C', OPTS);
    expect(projection.chapters.find((c) => c.title === 'Back')!.includeInToc).toBe(false);
  });

  it('still warns when section types genuinely cannot be read', async () => {
    const broken =
      '<SectionTypes><TypeDefinitions><Type>no-id-here</Type></TypeDefinitions>' +
      '<LevelTypes><Folders><Type>missing-id</Type></Folders></LevelTypes></SectionTypes>';
    const items = item('H1', 'Body');
    const project = await projectWith(broken, items, { H1: 'Body text.' });
    expect(project.warnings.some((w) => UNREAD.test(w))).toBe(true);
  });
});
