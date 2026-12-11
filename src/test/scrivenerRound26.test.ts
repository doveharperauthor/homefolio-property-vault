import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { buildScrivenerProjection, parseScrivenerProject } from '../dovepress/parsers/scrivenerParser';

type Project = Parameters<typeof buildScrivenerProjection>[0];
type Doc = Project['draftChildren'][number];

const PROJECTION_OPTS = { includeExcluded: false, includeMatter: true };

interface DocSpec {
  title: string;
  type?: 'Text' | 'Folder';
  section?: 'part' | 'chapter' | 'scene' | 'matter';
  text?: string;
  children?: Doc[];
}

// Projection fixtures are parsed documents (the shape convertItem produces),
// so Option C tests can set sectionClass directly.
function doc(spec: DocSpec): Doc {
  const children = spec.children ?? [];
  return {
    id: spec.title,
    title: spec.title,
    binderType: spec.type ?? 'Text',
    sectionClass: spec.section ?? 'scene',
    includeInCompile: true,
    isContainer: children.length > 0,
    depth: 1,
    markdown: spec.text ?? '',
    footnotes: [],
    pendingImages: [],
    counts: { footnoteCount: 0, annotationCount: 0, linkCount: 0, tableCount: 0, listCount: 0, skippedImageCount: 0 },
    children,
  } as unknown as Doc;
}

function project(spec: { front?: Doc[]; draft: Doc[]; back?: Doc[] }): Project {
  return {
    title: 'Fixture',
    matterFront: spec.front ?? [],
    draftChildren: spec.draft,
    matterBack: spec.back ?? [],
    warnings: [],
  } as unknown as Project;
}

const SPLIT_INTERLUDE = 'The rain kept on all night.\n\nChapter 12\n\nShe opened the door.';

describe('Scrivener round-trip chapter matching (M13)', () => {
  it('keeps same-title drafts apart when a word heading splits the first', () => {
    const projection = buildScrivenerProjection(
      project({
        front: [doc({ title: 'Interlude', text: SPLIT_INTERLUDE })],
        draft: [doc({ title: 'Interlude', text: 'A different morning, much later.' })],
      }),
      'B',
      PROJECTION_OPTS,
    );
    const { chapters } = projection;
    expect(chapters.map((c) => c.title)).toEqual(['Interlude', 'Chapter 12', 'Interlude']);
    expect(chapters[0]!.includeInToc).toBe(false);
    expect(chapters[1]!.includeInToc).toBe(false);
    expect(chapters[1]!.content).toContain('She opened the door.');
    expect(chapters[2]!.includeInToc).not.toBe(false);
    expect(chapters[2]!.content).toContain('A different morning');
    expect(projection.outline.length).toBe(3);
  });

  it('does not let a split fragment consume a later draft with the same title', () => {
    const { chapters } = buildScrivenerProjection(
      project({
        front: [doc({ title: 'Interlude', text: SPLIT_INTERLUDE })],
        draft: [doc({ title: 'Chapter 12', text: 'The real twelfth chapter begins here.' })],
      }),
      'B',
      PROJECTION_OPTS,
    );
    expect(chapters.map((c) => c.title)).toEqual(['Interlude', 'Chapter 12', 'Chapter 12']);
    expect(chapters[1]!.includeInToc).toBe(false);
    expect(chapters[2]!.includeInToc).not.toBe(false);
    expect(chapters[2]!.content).toContain('The real twelfth chapter');
  });
});

describe('Scrivener matter is per-document (M17)', () => {
  it('Option A imports each front matter document as its own chapter', () => {
    const { chapters } = buildScrivenerProjection(
      project({
        front: [
          doc({
            title: 'Front Matter',
            type: 'Folder',
            section: 'matter',
            children: [
              doc({ title: 'Title Page', section: 'matter', text: 'The Long Road' }),
              doc({ title: 'Copyright', section: 'matter', text: 'Copyright 2024 A. Writer' }),
              doc({ title: 'Dedication', section: 'matter', text: 'For my sister.' }),
            ],
          }),
        ],
        draft: [
          doc({
            title: 'Chapter 1',
            type: 'Folder',
            section: 'chapter',
            children: [doc({ title: 'Scene 1', text: 'Opening scene.' })],
          }),
        ],
      }),
      'A',
      PROJECTION_OPTS,
    );
    expect(chapters.map((c) => c.title)).toEqual(['Title Page', 'Copyright', 'Dedication', 'Chapter 1']);
    expect(chapters.slice(0, 3).every((c) => c.includeInToc === false)).toBe(true);
    expect(chapters[3]!.includeInToc).not.toBe(false);
  });

  it('Option C imports a matter folder inside the Draft per document', () => {
    const { chapters } = buildScrivenerProjection(
      project({
        draft: [
          doc({ title: 'Chapter 1', type: 'Folder', section: 'chapter', text: 'First chapter text.' }),
          doc({
            title: 'Letters',
            type: 'Folder',
            section: 'matter',
            children: [
              doc({ title: 'Letter One', section: 'scene', text: 'Dear Ann, the harvest failed.' }),
              doc({ title: 'Letter Two', section: 'scene', text: 'Dear Ben, we are leaving.' }),
            ],
          }),
        ],
      }),
      'C',
      PROJECTION_OPTS,
    );
    expect(chapters.map((c) => c.title)).toEqual(['Chapter 1', 'Letter One', 'Letter Two']);
    expect(chapters[1]!.includeInToc).toBe(false);
    expect(chapters[2]!.includeInToc).toBe(false);
    expect(chapters[0]!.content).not.toContain('Dear');
  });
});

describe('Scrivener Option C part assignment (currentPart)', () => {
  it('gives a top-level chapter after a Part no partId', () => {
    const projection = buildScrivenerProjection(
      project({
        draft: [
          doc({
            title: 'Part One',
            type: 'Folder',
            section: 'part',
            children: [doc({ title: 'Chapter 1', type: 'Folder', section: 'chapter', text: 'Inside the part.' })],
          }),
          doc({ title: 'Chapter 2', type: 'Folder', section: 'chapter', text: 'After the part.' }),
        ],
      }),
      'C',
      PROJECTION_OPTS,
    );
    const [partOne] = projection.parts;
    const byTitle = new Map(projection.chapters.map((c) => [c.title, c]));
    expect(byTitle.get('Chapter 1')?.partId).toBe(partOne!.id);
    expect(byTitle.get('Chapter 2')?.partId ?? null).toBeNull();
  });

  it('returns to the outer Part after a nested Part', () => {
    const projection = buildScrivenerProjection(
      project({
        draft: [
          doc({
            title: 'Part One',
            type: 'Folder',
            section: 'part',
            children: [
              doc({
                title: 'Part Inner',
                type: 'Folder',
                section: 'part',
                children: [doc({ title: 'Chapter A', type: 'Folder', section: 'chapter', text: 'Inner text.' })],
              }),
              doc({ title: 'Chapter B', type: 'Folder', section: 'chapter', text: 'Outer text.' }),
            ],
          }),
        ],
      }),
      'C',
      PROJECTION_OPTS,
    );
    const partId = new Map(projection.parts.map((p) => [p.title, p.id]));
    const byTitle = new Map(projection.chapters.map((c) => [c.title, c]));
    expect(byTitle.get('Chapter A')?.partId).toBe(partId.get('Part Inner'));
    expect(byTitle.get('Chapter B')?.partId).toBe(partId.get('Part One'));
  });
});

// --- F5: real Scrivener 3 bundle layout -------------------------------------

const ROOT = 'Novel.scriv/';
const DRAFT_UUID = '0A1B2C3D-0000-4000-8000-000000000001';
const KEPT_UUID = '0A1B2C3D-0000-4000-8000-000000000002';
const SUSPECT_UUID = '0A1B2C3D-0000-4000-8000-000000000003';
const STAMP = 'Created="2024-05-01 10:00:00 +0000" Modified="2024-05-01 10:00:00 +0000"';

function rtf(text: string): string {
  return String.raw`{\rtf1\ansi\ansicpg1252\cocoartf2709
{\fonttbl\f0\fswiss\fcharset0 Helvetica;}
\pard\f0\fs24 ` + text + '}';
}

function textItem(uuid: string, title: string): string {
  return `<BinderItem UUID="${uuid}" Type="Text" ${STAMP}>
          <Title>${title}</Title>
          <MetaData><IncludeInCompile>Yes</IncludeInCompile></MetaData>
        </BinderItem>`;
}

function scrivx(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<ScrivenerProject Template="Blank" Version="2.0" Identifier="5E6F7A8B-0000-4000-8000-0000000000AA" Creator="SCRMAC-3.3.6-17592" Device="Fixture" Modified="2024-05-01 10:00:00 +0000" ModID="5E6F7A8B-0000-4000-8000-0000000000BB">
  <Binder>
    <BinderItem UUID="${DRAFT_UUID}" Type="DraftFolder" ${STAMP}>
      <Title>Draft</Title>
      <MetaData><IncludeInCompile>Yes</IncludeInCompile></MetaData>
      <Children>
        ${textItem(KEPT_UUID, 'Chapter One')}
        ${textItem(SUSPECT_UUID, 'Lost Scene')}
      </Children>
    </BinderItem>
    <BinderItem UUID="0A1B2C3D-0000-4000-8000-0000000000F1" Type="ResearchFolder" ${STAMP}><Title>Research</Title></BinderItem>
    <BinderItem UUID="0A1B2C3D-0000-4000-8000-0000000000F2" Type="TrashFolder" ${STAMP}><Title>Trash</Title></BinderItem>
  </Binder>
</ScrivenerProject>`;
}

async function parseFixture(suspectFiles: Record<string, string>): Promise<Project> {
  const zip = new JSZip();
  zip.file(`${ROOT}Novel.scrivx`, scrivx());
  zip.file(`${ROOT}Files/Data/${KEPT_UUID}/content.rtf`, rtf('The first chapter.'));
  for (const [name, body] of Object.entries(suspectFiles)) {
    zip.file(`${ROOT}Files/Data/${SUSPECT_UUID}/${name}`, body);
  }
  return parseScrivenerProject(zip, 'Novel.scriv.zip');
}

const COMPLETENESS = 'notes but no readable text file';

function completenessLines(parsed: Project): string[] {
  return (parsed as unknown as { warnings: string[] }).warnings.filter((w) => w.includes(COMPLETENESS));
}

describe('Scrivener possibly-incomplete project warning (F5)', () => {
  it('warns when a Text item has notes but no content file', async () => {
    const parsed = await parseFixture({ 'notes.rtf': rtf('Remember the letter.') });
    expect(completenessLines(parsed)).toEqual([
      '1 document had notes but no readable text file, so their text is missing. The project copy may be incomplete; zip the whole .scriv folder and import again.',
    ]);
    // Round 28: the empty chapter is skipped, not imported blank.
    const lost = buildScrivenerProjection(parsed, 'B', PROJECTION_OPTS).chapters.find((c) => c.title === 'Lost Scene');
    expect(lost).toBeUndefined();
  });

  it('does not warn when the Text item has content and notes', async () => {
    const parsed = await parseFixture({ 'content.rtf': rtf('Found text.'), 'notes.rtf': rtf('A note.') });
    expect(completenessLines(parsed)).toEqual([]);
  });

  it('does not warn for a Text item with neither content nor notes', async () => {
    const parsed = await parseFixture({});
    expect(completenessLines(parsed)).toEqual([]);
  });

  it('does not warn for a synopsis-only Text item with no content file (Round 29)', async () => {
    const parsed = await parseFixture({ 'synopsis.txt': 'A quiet part title.' });
    expect(completenessLines(parsed)).toEqual([]);
  });

  it('does not warn when notes.rtf parses to whitespace only (Round 29)', async () => {
    const parsed = await parseFixture({ 'notes.rtf': rtf('   ') });
    expect(completenessLines(parsed)).toEqual([]);
  });

  it('does not warn when notes.rtf is not valid RTF (Round 29)', async () => {
    const parsed = await parseFixture({ 'notes.rtf': 'not an rtf file at all' });
    expect(completenessLines(parsed)).toEqual([]);
  });

  it('does not warn for a Text item with only non-text content files (Round 29)', async () => {
    const parsed = await parseFixture({ 'content.rb': 'puts 1', 'synopsis.txt': 'Build script.' });
    expect(completenessLines(parsed)).toEqual([]);
  });

  // Opus review (Round 29): non-text content present means the copy kept the doc.
  it('does not warn when real notes accompany a non-text content file (Round 29)', async () => {
    const parsed = await parseFixture({ 'content.rb': 'puts 1', 'notes.rtf': rtf('Remember the letter.') });
    expect(completenessLines(parsed)).toEqual([]);
  });

  it('still warns when only the content.styles sidecar survives (Round 29)', async () => {
    const parsed = await parseFixture({ 'content.styles': '0', 'notes.rtf': rtf('Remember the letter.') });
    expect(completenessLines(parsed)).toEqual([
      '1 document had notes but no readable text file, so their text is missing. The project copy may be incomplete; zip the whole .scriv folder and import again.',
    ]);
  });

  it('does not warn for a Scrivener empty-notes RTF skeleton (Round 29)', async () => {
    const skeleton =
      '{\\rtf1\\ansi\\ansicpg1252\\cocoartf2821\\cocoatextscaling0\\cocoaplatform0' +
      '{\\fonttbl\\f0\\fnil\\fcharset0 Helvetica;}{\\colortbl;\\red255\\green255\\blue255;}' +
      '{\\*\\expandedcolortbl;;}\\pard\\tx720\\partightenfactor0\\f0\\fs24 \\cf0 \\par}';
    const parsed = await parseFixture({ 'notes.rtf': skeleton });
    expect(completenessLines(parsed)).toEqual([]);
  });
});
