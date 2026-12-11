import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { parseManuscriptFile } from '../dovepress/chapterDetector';
import {
  parseScrivenerProject,
  buildScrivenerProjection,
  commitScrivenerProjection,
  availableScrivenerOptions,
  defaultScrivenerOption,
} from '../dovepress/parsers/scrivenerParser';
import { vitest, beforeEach as beforeEachUpload, afterEach as afterEachUpload } from 'vitest';

// Spy on the uploader. By default it passes through to the real implementation,
// so existing tests behave exactly as before; the image-wiring tests override it.
const uploadHoist = vitest.hoisted(() => ({
  mock: vitest.fn(async (..._args: unknown[]) => ({ imageId: 'unset' })),
  real: null as null | ((...args: unknown[]) => Promise<{ imageId: string }>),
}));
vitest.mock('../dovepress/imageUpload', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../dovepress/imageUpload')>();
  const real = actual.uploadImageFile as unknown as (...args: unknown[]) => Promise<{ imageId: string }>;
  uploadHoist.real = real;
  uploadHoist.mock.mockImplementation(real);
  return { ...actual, uploadImageFile: uploadHoist.mock };
});

describe('Scrivener import: two-document image wiring', () => {
  beforeEachUpload(() => {
    uploadHoist.mock.mockReset();
    let calls = 0;
    uploadHoist.mock.mockImplementation(async () => {
      calls += 1;
      return { imageId: `img-${calls}` };
    });
  });
  afterEachUpload(() => {
    uploadHoist.mock.mockReset();
    if (uploadHoist.real) uploadHoist.mock.mockImplementation(uploadHoist.real);
  });

  it('wires each document picture to its own uploaded image id', async () => {
    const DOC_A = 'B3000000-0000-4000-8000-000000000001';
    const DOC_B = 'B3000000-0000-4000-8000-000000000002';
    const project = await manualProject({
      items: [
        manualItem(DOC_A, 'First Chapter', { type: 'Text' }),
        manualItem(DOC_B, 'Second Chapter', { type: 'Text' }),
      ].join(''),
      bodies: {
        [DOC_A]: 'First.\\par {\\pict\\pngblip 89504e470d0a1a0a}\\par End.',
        [DOC_B]: 'Second.\\par {\\pict\\pngblip 89504e470d0a1a0a}\\par End.',
      },
    });

    const projection = buildScrivenerProjection(project, 'B', PROJECTION_OPTS);
    expect(projection.pendingImages.map((p) => p.placeholderId)).toEqual(['pending-1', 'pending-2']);

    const committed = await commitScrivenerProjection(projection);
    expect(uploadHoist.mock).toHaveBeenCalledTimes(2);
    expect(committed.chapters[0]!.content).toContain('image:img-1');
    expect(committed.chapters[0]!.content).not.toContain('pending-');
    expect(committed.chapters[1]!.content).toContain('image:img-2');
    expect(committed.chapters[1]!.content).not.toContain('pending-');
  });
});

const SCRIVENER2_XML =
  '<?xml version="1.0" encoding="UTF-8"?><ScrivenerProject Version="1.0"><Binder>' +
  '<BinderItem ID="1" Type="DraftFolder"><Title>Manuscript</Title><Children>' +
  '<BinderItem ID="7" Type="Text"><Title>Mac Chapter</Title></BinderItem>' +
  '<BinderItem ID="8" Type="Text"><Title>Readable Chapter</Title></BinderItem>' +
  '</Children></BinderItem>' +
  '<BinderItem ID="2" Type="ResearchFolder"><Title>Research</Title></BinderItem>' +
  '<BinderItem ID="3" Type="TrashFolder"><Title>Trash</Title></BinderItem>' +
  '</Binder></ScrivenerProject>';

// Scrivener 2 layout: numeric IDs, content under Files/Docs/.
async function scrivener2Zip(files: Record<string, string | Uint8Array>) {
  const { default: Zip } = await import('jszip');
  const zip = new Zip();
  zip.file('Old.scriv/Old.scrivx', SCRIVENER2_XML);
  for (const [path, content] of Object.entries(files)) zip.file(`Old.scriv/${path}`, content);
  return zip;
}

describe('Scrivener 2 import: .rtfd packages', () => {
  it('reads chapter text from Files/Docs/<ID>.rtfd/TXT.rtf', async () => {
    const zip = await scrivener2Zip({
      'Files/Docs/7.rtfd/TXT.rtf': rtf('Mac chapter text.'),
      'Files/Docs/8.rtf': rtf('Readable text.'),
    });
    const project = await parseScrivenerProject(zip, 'Old.scriv.zip');
    const projection = buildScrivenerProjection(project, 'B', PROJECTION_OPTS);

    expect(projection.chapters.map((c) => c.title)).toEqual(['Mac Chapter', 'Readable Chapter']);
    expect(projection.chapters[0]!.content).toContain('Mac chapter text.');
  });

  it('warns and skips the empty chapter when the .rtfd has no TXT.rtf', async () => {
    const zip = await scrivener2Zip({
      'Files/Docs/7.rtfd/attachment.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      'Files/Docs/8.rtf': rtf('Readable text.'),
    });
    const project = await parseScrivenerProject(zip, 'Old.scriv.zip');

    expect(project.warnings.some((w) => /Mac Chapter/.test(w) && /could not be read/.test(w))).toBe(true);
    const projection = buildScrivenerProjection(project, 'B', PROJECTION_OPTS);
    // Round 28: the unreadable document's empty chapter is skipped, not imported blank.
    expect(projection.chapters.map((c) => c.title)).toEqual(['Readable Chapter']);
    expect(projection.chapters[0]!.content).toContain('Readable text.');
    expect(projection.warnings).toContain('1 empty chapter was skipped.');
  });

  // Round 29 (Opus review): the .rtfd package was copied, so F5 must not also
  // claim a partial copy; readDocument's warning stands alone.
  it('does not add the completeness warning when a .rtfd without TXT.rtf has real notes', async () => {
    const zip = await scrivener2Zip({
      'Files/Docs/7.rtfd/attachment.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      'Files/Docs/7_notes.rtf': rtf('Remember the letter.'),
      'Files/Docs/8.rtf': rtf('Readable text.'),
    });
    const project = await parseScrivenerProject(zip, 'Old.scriv.zip');

    expect(project.warnings.some((w) => /could not be read/.test(w))).toBe(true);
    expect(project.warnings.some((w) => w.includes('notes but no readable text file'))).toBe(false);
  });

  it('warns about a partial copy when v2 real notes have no content file (Round 29)', async () => {
    const zip = await scrivener2Zip({
      'Files/Docs/7_notes.rtf': rtf('Remember the letter.'),
      'Files/Docs/8.rtf': rtf('Readable text.'),
    });
    const project = await parseScrivenerProject(zip, 'Old.scriv.zip');

    expect(project.warnings).toContain(
      '1 document had notes but no readable text file, so their text is missing. The project copy may be incomplete; zip the whole .scriv folder and import again.',
    );
  });
});
import type { AppError } from '../dovepress/errors';

type Parsed = Awaited<ReturnType<typeof parseManuscriptFile>>;
type Project = Awaited<ReturnType<typeof parseScrivenerProject>>;
type Projection = ReturnType<typeof buildScrivenerProjection>;

// ---------------------------------------------------------------------------
// Fixture helpers
// ---------------------------------------------------------------------------

function rtf(body: string): string {
  return `{\\rtf1\\ansi\\ansicpg1252\\deff0 {\\fonttbl {\\f0 Times New Roman;}}\\f0\\fs24 ${body}\\par}`;
}

interface FixtureDoc {
  uuid: string;
  title: string;
  type?: string;
  include?: boolean;
  rtfBody?: string;
  children?: FixtureDoc[];
}

function binderItemXml(doc: FixtureDoc): string {
  const type = doc.type ?? (doc.children ? 'Folder' : 'Text');
  const include =
    doc.include === false ? '<MetaData><IncludeInCompile>No</IncludeInCompile></MetaData>' : '';
  const children = doc.children
    ? `<Children>${doc.children.map(binderItemXml).join('')}</Children>`
    : '';
  return `<BinderItem UUID="${doc.uuid}" Type="${type}"><Title>${doc.title}</Title>${include}${children}</BinderItem>`;
}

interface ProjectOpts {
  matter?: FixtureDoc[];
  research?: FixtureDoc[];
  trash?: FixtureDoc[];
  version?: string;
  modified?: string;
}

interface ScrivenerZipOpts extends ProjectOpts {
  root?: string;
}

function childrenXml(docs: FixtureDoc[] | undefined): string {
  return docs && docs.length > 0 ? `<Children>${docs.map(binderItemXml).join('')}</Children>` : '';
}

function scrivxXml(draft: FixtureDoc[], opts: ProjectOpts = {}): string {
  const topLevel = [
    `<BinderItem UUID="DRAFT" Type="DraftFolder"><Title>Manuscript</Title><Children>${draft.map(binderItemXml).join('')}</Children></BinderItem>`,
    ...(opts.matter ?? []).map(binderItemXml),
    `<BinderItem UUID="RES" Type="ResearchFolder"><Title>Research</Title>${childrenXml(opts.research)}</BinderItem>`,
    `<BinderItem UUID="TRASH" Type="TrashFolder"><Title>Trash</Title>${childrenXml(opts.trash)}</BinderItem>`,
  ];
  const modified = opts.modified ? ` Modified="${opts.modified}"` : '';
  return `<?xml version="1.0" encoding="UTF-8"?><ScrivenerProject Version="${opts.version ?? '2.0'}"${modified}><Binder>${topLevel.join('')}</Binder></ScrivenerProject>`;
}

/** Writes one v3 project (scrivx plus Files/Data content) into `zip` under `root`. */
function addScrivenerProject(
  zip: JSZip,
  root: string,
  name: string,
  draft: FixtureDoc[],
  opts: ProjectOpts = {},
): void {
  zip.file(`${root}${name}.scrivx`, scrivxXml(draft, opts));
  const walk = (docs: FixtureDoc[]): void => {
    for (const doc of docs) {
      if (doc.rtfBody !== undefined) {
        zip.file(`${root}Files/Data/${doc.uuid}/content.rtf`, rtf(doc.rtfBody));
      }
      if (doc.children) walk(doc.children);
    }
  };
  walk(draft);
  walk(opts.matter ?? []);
  walk(opts.research ?? []);
  walk(opts.trash ?? []);
}

function buildScrivenerZip(draft: FixtureDoc[], opts: ScrivenerZipOpts = {}): JSZip {
  const zip = new JSZip();
  addScrivenerProject(zip, opts.root ?? 'MyBook.scriv/', 'MyBook', draft, opts);
  return zip;
}

async function zipToFile(zip: JSZip, name = 'MyBook.scriv.zip'): Promise<File> {
  const blob = await zip.generateAsync({ type: 'blob' });
  return new File([blob], name, { type: 'application/zip' });
}

async function scrivenerZip(draft: FixtureDoc[], opts: ScrivenerZipOpts = {}): Promise<File> {
  return zipToFile(buildScrivenerZip(draft, opts));
}

// ---------------------------------------------------------------------------
// Assertion helpers
// ---------------------------------------------------------------------------

async function catchError(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise;
  } catch (e) {
    return e as AppError;
  }
  throw new Error('expected rejection');
}

function expectAppError(err: AppError, code: string): void {
  expect(err.code).toBe(code);
  expect(err.title).toBeTruthy();
  expect(err.message).toBeTruthy();
  expect(err.remediation).toBeTruthy();
}

async function importScrivener(
  file: File,
  autoCleanTypography = false,
): Promise<{ parsed: Parsed; project: Project }> {
  const parsed = await parseManuscriptFile(file, { autoCleanTypography });
  expect(parsed.format).toBe('Scrivener');
  expect(parsed.scrivener).toBeDefined();
  return { parsed, project: parsed.scrivener! };
}

function projectOf(project: Project, includeExcluded: boolean, includeMatter: boolean): Projection {
  return buildScrivenerProjection(project, 'B', { includeExcluded, includeMatter });
}

function titlesOf(projection: Projection): string[] {
  return projection.chapters.map((c) => c.title);
}

const NO_CLEAN = { autoCleanTypography: false };

// ---------------------------------------------------------------------------
// Successful imports
// ---------------------------------------------------------------------------

describe('Scrivener import: structure', () => {
  it('imports a flat v3 binder without needing the modal', async () => {
    const file = await scrivenerZip([
      { uuid: 'A1', title: 'Opening', rtfBody: 'The first scene begins here.' },
      { uuid: 'A2', title: 'Aftermath', rtfBody: 'The second scene follows.' },
    ]);
    const { parsed, project } = await importScrivener(file);

    expect(parsed.markdown).toBe('');
    expect(project.formatVersion).toBe('3');
    expect(project.needsModal).toBe(false);
    expect(project.draftChildren).toHaveLength(2);

    const allMarkdown = project.draftChildren.map((d) => d.markdown).join('\n');
    expect(allMarkdown).toContain('The first scene begins here.');
    expect(allMarkdown).toContain('The second scene follows.');

    const projection = projectOf(project, false, true);
    expect(titlesOf(projection)).toEqual(['Opening', 'Aftermath']);
  });

  it('flags a nested binder for the modal and keeps binder order', async () => {
    const file = await scrivenerZip([
      {
        uuid: 'F1',
        title: 'Part One',
        children: [
          { uuid: 'C1', title: 'Chapter 1', rtfBody: 'First chapter text.' },
          { uuid: 'C2', title: 'Chapter 2', rtfBody: 'Second chapter text.' },
        ],
      },
      { uuid: 'C3', title: 'Chapter 3', rtfBody: 'Third chapter text.' },
    ]);
    const { project } = await importScrivener(file);

    expect(project.needsModal).toBe(true);
    const projection = projectOf(project, false, true);
    expect(titlesOf(projection)).toEqual(['Chapter 1', 'Chapter 2', 'Chapter 3']);
  });

  it('emits a container document own text before its children', async () => {
    const file = await scrivenerZip([
      {
        uuid: 'CT',
        title: 'Container',
        type: 'Text',
        rtfBody: 'Text that belongs to the container itself.',
        children: [
          { uuid: 'K1', title: 'Child One', rtfBody: 'Child one text.' },
          { uuid: 'K2', title: 'Child Two', rtfBody: 'Child two text.' },
        ],
      },
    ]);
    const { project } = await importScrivener(file);

    const projection = projectOf(project, false, true);
    expect(titlesOf(projection)).toEqual(['Container', 'Child One', 'Child Two']);
  });
});

describe('Scrivener import: compile flags and matter', () => {
  it('counts excluded documents and honours includeExcluded', async () => {
    const file = await scrivenerZip([
      { uuid: 'K1', title: 'Kept', rtfBody: 'Kept text.' },
      { uuid: 'X1', title: 'Skipped', include: false, rtfBody: 'Skipped text.' },
    ]);
    const { project } = await importScrivener(file);

    expect(project.excludedCount).toBe(1);
    expect(titlesOf(projectOf(project, false, true))).toEqual(['Kept']);
    expect(titlesOf(projectOf(project, true, true))).toEqual(['Kept', 'Skipped']);
  });

  it('places front matter first with includeInToc false, and drops it when includeMatter is false', async () => {
    const file = await scrivenerZip(
      [{ uuid: 'D1', title: 'Chapter One', rtfBody: 'The story starts.' }],
      {
        matter: [
          {
            uuid: 'FM',
            title: 'Front Matter',
            type: 'Folder',
            children: [
              { uuid: 'CR', title: 'Copyright', rtfBody: 'Copyright 2026 A. Author.' },
            ],
          },
        ],
      },
    );
    const { project } = await importScrivener(file);

    expect(project.matterCount).toBe(1);

    const withMatter = projectOf(project, false, true);
    expect(withMatter.chapters[0]!.title).toBe('Copyright');
    expect(withMatter.chapters[0]!.includeInToc).toBe(false);
    expect(titlesOf(withMatter)).toContain('Chapter One');

    const withoutMatter = projectOf(project, false, false);
    expect(titlesOf(withoutMatter)).not.toContain('Copyright');
    expect(titlesOf(withoutMatter)).toContain('Chapter One');
  });

  it('never imports Research or Trash content', async () => {
    const file = await scrivenerZip(
      [{ uuid: 'D1', title: 'Real Chapter', rtfBody: 'Genuine manuscript text.' }],
      {
        research: [{ uuid: 'R1', title: 'Secret Notes', rtfBody: 'SECRET' }],
        trash: [{ uuid: 'T1', title: 'Deleted Scene', rtfBody: 'TRASHED' }],
      },
    );
    const { project } = await importScrivener(file);

    const projection = projectOf(project, true, true);
    expect(titlesOf(projection)).toEqual(['Real Chapter']);
    const everything = projection.chapters.map((c) => c.content).join('\n');
    expect(everything).not.toContain('SECRET');
    expect(everything).not.toContain('TRASHED');
    const draftMarkdown = project.draftChildren.map((d) => d.markdown).join('\n');
    expect(draftMarkdown).not.toContain('SECRET');
    expect(draftMarkdown).not.toContain('TRASHED');
  });

  it('skips unknown binder types inside the Draft without a warning', async () => {
    const file = await scrivenerZip([
      { uuid: 'T1', title: 'Real Chapter', rtfBody: 'Real chapter text.' },
      { uuid: 'P1', title: 'Scanned Contract', type: 'PDF' },
    ]);
    const { project } = await importScrivener(file);

    expect(titlesOf(projectOf(project, true, true))).toEqual(['Real Chapter']);
    expect(project.warnings.filter((w) => /Scanned Contract|PDF/i.test(w))).toEqual([]);
  });
});

describe('Scrivener import: layouts and project selection', () => {
  it('parses the v2 layout (Version 1.0, numeric ID, Files/Docs/N.rtf)', async () => {
    const zip = new JSZip();
    const root = 'Old.scriv/';
    zip.file(
      `${root}Old.scrivx`,
      '<?xml version="1.0" encoding="UTF-8"?>' +
        '<ScrivenerProject Version="1.0"><Binder>' +
        '<BinderItem ID="10" Type="DraftFolder"><Title>Draft</Title><Children>' +
        '<BinderItem ID="1" Type="Text"><Title>Opening</Title></BinderItem>' +
        '<BinderItem ID="2" Type="Text"><Title>Second</Title></BinderItem>' +
        '</Children></BinderItem>' +
        '<BinderItem ID="11" Type="ResearchFolder"><Title>Research</Title></BinderItem>' +
        '<BinderItem ID="12" Type="TrashFolder"><Title>Trash</Title></BinderItem>' +
        '</Binder></ScrivenerProject>',
    );
    zip.file(`${root}Files/Docs/1.rtf`, rtf('Version two opening text.'));
    zip.file(`${root}Files/Docs/2.rtf`, rtf('Version two second text.'));

    const { project } = await importScrivener(await zipToFile(zip, 'Old.scriv.zip'));

    expect(project.formatVersion).toBe('2');
    const projection = projectOf(project, false, true);
    expect(titlesOf(projection)).toEqual(['Opening', 'Second']);
    const text = projection.chapters.map((c) => c.content).join('\n');
    expect(text).toContain('Version two opening text.');
    expect(text).toContain('Version two second text.');
  });

  it('warns about content folders that are not in the binder and does not import them', async () => {
    const zip = buildScrivenerZip([{ uuid: 'D1', title: 'Real', rtfBody: 'Real text.' }]);
    zip.file('MyBook.scriv/Files/Data/ORPHAN-UUID/content.rtf', rtf('Lost orphan words.'));

    const { project } = await importScrivener(await zipToFile(zip));

    expect(project.warnings.some((w) => /orphan/i.test(w))).toBe(true);
    const projection = projectOf(project, true, true);
    expect(titlesOf(projection)).toEqual(['Real']);
    expect(projection.chapters.map((c) => c.content).join('\n')).not.toContain('Lost orphan words.');
  });

  it('prefers the scrivx whose name matches its folder over a root-level scrivx', async () => {
    const zip = new JSZip();
    // The root-level project is deliberately newer: folder-name match must still win.
    addScrivenerProject(
      zip,
      '',
      'Other',
      [{ uuid: 'OT1', title: 'Other Chapter', rtfBody: 'Other project text.' }],
      { modified: '2026-03-01 00:00:00 +0000' },
    );
    addScrivenerProject(
      zip,
      'MyBook.scriv/',
      'MyBook',
      [{ uuid: 'MB1', title: 'MyBook Chapter', rtfBody: 'MyBook project text.' }],
      { modified: '2026-01-01 00:00:00 +0000' },
    );

    const project = await parseScrivenerProject(zip, 'bundle.zip');

    expect(titlesOf(projectOf(project, false, true))).toEqual(['MyBook Chapter']);
  });

  it.each([[true], [false]])(
    'breaks a tie between folder-matching projects by Modified date (B added first: %s)',
    async (addBFirst) => {
      const zip = new JSZip();
      const addA = (): void =>
        addScrivenerProject(
          zip,
          'A.scriv/',
          'A',
          [{ uuid: 'A1', title: 'Alpha Chapter', rtfBody: 'Alpha text.' }],
          { modified: '2026-01-01 00:00:00 +0000' },
        );
      const addB = (): void =>
        addScrivenerProject(
          zip,
          'B.scriv/',
          'B',
          [{ uuid: 'B1', title: 'Beta Chapter', rtfBody: 'Beta text.' }],
          { modified: '2026-02-01 00:00:00 +0000' },
        );
      if (addBFirst) {
        addB();
        addA();
      } else {
        addA();
        addB();
      }

      const project = await parseScrivenerProject(zip, 'both.zip');

      expect(titlesOf(projectOf(project, false, true))).toEqual(['Beta Chapter']);
    },
  );
});

describe('Scrivener import: titles and text', () => {
  async function chapterTitlesFor(title: string): Promise<string[]> {
    const file = await scrivenerZip([{ uuid: 'T1', title, rtfBody: 'Some body text.' }]);
    const { project } = await importScrivener(file);
    return titlesOf(projectOf(project, false, true));
  }

  it('flattens a title with a leading # and a newline', async () => {
    expect(await chapterTitlesFor('# Weird\nTitle')).toEqual(['Weird Title']);
  });

  it('falls back to Untitled for an empty title', async () => {
    expect(await chapterTitlesFor('')).toEqual(['Untitled']);
  });

  it('falls back to Untitled for a title that is only #', async () => {
    expect(await chapterTitlesFor('#')).toEqual(['Untitled']);
  });

  it('keeps a body line starting with # inside its chapter', async () => {
    const file = await scrivenerZip([
      {
        uuid: 'H1',
        title: 'Hash Chapter',
        rtfBody: 'First para.\\par #hashtag not a chapter\\par Last para.',
      },
    ]);
    const { project } = await importScrivener(file);

    const projection = projectOf(project, false, true);
    expect(projection.chapters).toHaveLength(1);
    const content = projection.chapters[0]!.content;
    expect(content).toContain('#hashtag');
    expect(content).toContain('First para.');
    expect(content).toContain('Last para.');
    // A raw "#" at the start of a line would be read as a markdown heading.
    expect(content).not.toMatch(/^#/m);
  });

  describe('autoCleanTypography', () => {
    const body = 'He said "Hello" to me.';

    it('converts straight quotes to smart quotes when enabled', async () => {
      const file = await scrivenerZip([{ uuid: 'Q1', title: 'Quotes', rtfBody: body }]);
      const { project } = await importScrivener(file, true);

      const markdown = project.draftChildren[0]!.markdown;
      expect(markdown).toContain('\u201cHello\u201d');
      expect(markdown).not.toContain('"Hello"');
    });

    it('keeps straight quotes when disabled', async () => {
      const file = await scrivenerZip([{ uuid: 'Q1', title: 'Quotes', rtfBody: body }]);
      const { project } = await importScrivener(file, false);

      const markdown = project.draftChildren[0]!.markdown;
      expect(markdown).toContain('"Hello"');
      expect(markdown).not.toContain('\u201cHello\u201d');
    });
  });
});

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

describe('Scrivener import: errors', () => {
  it('rejects a zip with no scrivx', async () => {
    const zip = new JSZip();
    zip.file('notes.txt', 'just some notes');

    const err = await catchError(parseScrivenerProject(zip, 'notes.zip'));

    expectAppError(err, 'IMPORT_SCRIVENER_NO_SCRIVX');
  });

  it('reports the old format when binder.scrivproj exists without a scrivx', async () => {
    const zip = new JSZip();
    zip.file('Old.scriv/binder.scrivproj', '<?xml version="1.0"?><Project/>');

    const err = await catchError(parseScrivenerProject(zip, 'old.zip'));

    expectAppError(err, 'IMPORT_SCRIVENER_OLD_FORMAT');
  });

  it('rejects a lone .scrivx file', async () => {
    const file = new File(
      ['<?xml version="1.0"?><ScrivenerProject Version="2.0"><Binder/></ScrivenerProject>'],
      'x.scrivx',
      { type: 'text/xml' },
    );

    const err = await catchError(parseManuscriptFile(file, NO_CLEAN));

    expectAppError(err, 'IMPORT_SCRIVENER_LONE_SCRIVX');
  });

  it('rejects a Draft whose only document is whitespace', async () => {
    const file = await scrivenerZip([{ uuid: 'E1', title: 'Blank', rtfBody: ' ' }]);

    const err = await catchError(parseManuscriptFile(file, NO_CLEAN));

    expectAppError(err, 'IMPORT_SCRIVENER_EMPTY');
  });

  it('rejects a Draft with no children', async () => {
    const file = await scrivenerZip([]);

    const err = await catchError(parseManuscriptFile(file, NO_CLEAN));

    expectAppError(err, 'IMPORT_SCRIVENER_EMPTY');
  });

  it('maps a zip that passes the signature check but fails to load to NO_SCRIVX with technical details', async () => {
    const bytes = new Uint8Array([
      0x50, 0x4b, 0x03, 0x04, 0xde, 0xad, 0xbe, 0xef, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07,
      0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x10, 0x11, 0x12, 0x13, 0x14,
    ]);
    const file = new File([bytes], 'x.zip', { type: 'application/zip' });

    const err = await catchError(parseManuscriptFile(file, NO_CLEAN));

    expectAppError(err, 'IMPORT_SCRIVENER_NO_SCRIVX');
    expect(err.technicalDetails).toBeDefined();
  });
});

const PROJECTION_OPTS = { includeExcluded: false, includeMatter: true };

async function projectFromDraft(draft: FixtureDoc[]) {
  const { project } = await importScrivener(await scrivenerZip(draft));
  return project;
}

function manualZip(scrivx: string, files: Record<string, string>): JSZip {
  const zip = new JSZip();
  zip.file('MyBook.scriv/MyBook.scrivx', scrivx);
  for (const [path, content] of Object.entries(files)) {
    zip.file(`MyBook.scriv/${path}`, content);
  }
  return zip;
}

function manualScrivx(head: string, items: string, topLevel = ''): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    `<ScrivenerProject Version="2.0">${head}<Binder>` +
    '<BinderItem UUID="DRAFT" Type="DraftFolder"><Title>Manuscript</Title>' +
    `<Children>${items}</Children></BinderItem>${topLevel}</Binder></ScrivenerProject>`
  );
}

function typeDef(uuid: string, name: string): string {
  return `<TypeDefinition UUID="${uuid}" Name="${name}"><Name>${name}</Name></TypeDefinition>`;
}

function manualItem(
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

function bodyFiles(bodies: Record<string, string>): Record<string, string> {
  const files: Record<string, string> = {};
  for (const [uuid, body] of Object.entries(bodies)) {
    files[`Files/Data/${uuid}/content.rtf`] = rtf(body);
  }
  return files;
}

async function manualProject(opts: {
  head?: string;
  items: string;
  topLevel?: string;
  bodies: Record<string, string>;
  extraFiles?: Record<string, string>;
}) {
  const zip = manualZip(manualScrivx(opts.head ?? '', opts.items, opts.topLevel ?? ''), {
    ...bodyFiles(opts.bodies),
    ...(opts.extraFiles ?? {}),
  });
  return parseScrivenerProject(zip, 'MyBook.scriv.zip');
}

function partsDraft(): FixtureDoc[] {
  return [
    {
      uuid: 'P1',
      title: 'Part One',
      children: [
        {
          uuid: 'C1',
          title: 'Chapter 1',
          children: [
            { uuid: 'S1', title: 'Scene 1', rtfBody: 'Scene one text.' },
            { uuid: 'S2', title: 'Scene 2', rtfBody: 'Scene two text.' },
          ],
        },
        {
          uuid: 'C2',
          title: 'Chapter 2',
          children: [{ uuid: 'S3', title: 'Scene 3', rtfBody: 'Scene three text.' }],
        },
      ],
    },
  ];
}

describe('Option A projection', () => {
  it('turns each top-level folder into a chapter and each top-level text into its own chapter', async () => {
    const project = await projectFromDraft([
      {
        uuid: 'F1',
        title: 'Chapter Folder',
        children: [
          { uuid: 'S1', title: 'Scene A', rtfBody: 'Alpha text.' },
          { uuid: 'S2', title: 'Scene B', rtfBody: 'Beta text.' },
        ],
      },
      { uuid: 'S3', title: 'Solo', rtfBody: 'Solo text.' },
    ]);
    const projection = buildScrivenerProjection(project, 'A', PROJECTION_OPTS);

    expect(projection.chapters).toHaveLength(2);
    expect(projection.chapters[0]!.title).toBe('Chapter Folder');
    const content = projection.chapters[0]!.content;
    const alpha = content.indexOf('Alpha text.');
    const sep = content.indexOf('* * *');
    const beta = content.indexOf('Beta text.');
    expect(alpha).toBeGreaterThanOrEqual(0);
    expect(sep).toBeGreaterThan(alpha);
    expect(beta).toBeGreaterThan(sep);
    expect(projection.outline[0]!.sceneCount).toBe(2);
    expect(projection.chapters[1]!.title).toBe('Solo');
  });

  it('places a folder\'s own text before its children', async () => {
    const project = await projectFromDraft([
      {
        uuid: 'F1',
        title: 'Intro Chapter',
        rtfBody: 'Intro text.',
        children: [{ uuid: 'S1', title: 'Body', rtfBody: 'Body text.' }],
      },
    ]);
    const projection = buildScrivenerProjection(project, 'A', PROJECTION_OPTS);

    expect(projection.chapters).toHaveLength(1);
    const content = projection.chapters[0]!.content;
    expect(content.indexOf('Intro text.')).toBeGreaterThanOrEqual(0);
    expect(content.indexOf('Intro text.')).toBeLessThan(content.indexOf('Body text.'));
    expect(projection.outline[0]!.sceneCount).toBe(2);
  });

  it('respects includeExcluded', async () => {
    const project = await projectFromDraft([
      {
        uuid: 'F1',
        title: 'Chapter Folder',
        children: [
          { uuid: 'S1', title: 'Kept', rtfBody: 'Kept text.' },
          { uuid: 'S2', title: 'Dropped', rtfBody: 'Dropped text.', include: false },
        ],
      },
    ]);

    const without = buildScrivenerProjection(project, 'A', {
      includeExcluded: false,
      includeMatter: true,
    });
    expect(without.chapters[0]!.content).toContain('Kept text.');
    expect(without.chapters[0]!.content).not.toContain('Dropped text.');

    const withExcluded = buildScrivenerProjection(project, 'A', {
      includeExcluded: true,
      includeMatter: true,
    });
    expect(withExcluded.chapters[0]!.content).toContain('Dropped text.');
  });
});

describe('Option C projection', () => {
  it('maps depth-1 folders to parts, depth-2 folders to chapters and deeper texts to scenes', async () => {
    const project = await projectFromDraft(partsDraft());
    const projection = buildScrivenerProjection(project, 'C', PROJECTION_OPTS);

    expect(projection.parts).toHaveLength(1);
    expect(projection.parts[0]!.title).toBe('Part One');
    expect(projection.parts[0]!.number).toBe(1);
    expect(projection.chapters).toHaveLength(2);
    expect(projection.chapters[0]!.partId).toBe(projection.parts[0]!.id);
    expect(projection.chapters[1]!.partId).toBe(projection.parts[0]!.id);
    expect(projection.chapters[0]!.content).toContain('Scene one text.');
    expect(projection.chapters[0]!.content).toContain('Scene two text.');
    expect(projection.outline.map((o) => o.sceneCount)).toEqual([2, 1]);
    expect(projection.outline[0]!.partTitle).toBe('Part One');

    expect(availableScrivenerOptions(project, false)).toEqual(['C', 'A', 'B']);
    expect(defaultScrivenerOption(project, false)).toBe('C');
  });

  it('is unavailable when the draft has no parts', async () => {
    const project = await projectFromDraft([
      { uuid: 'T1', title: 'One', rtfBody: 'One text.' },
      { uuid: 'T2', title: 'Two', rtfBody: 'Two text.' },
    ]);

    expect(availableScrivenerOptions(project, false)).toEqual(['A', 'B']);
    expect(defaultScrivenerOption(project, false)).toBe('A');
  });

  it('is available only when excluded documents are included if the only Part is excluded', async () => {
    const project = await projectFromDraft([
      {
        uuid: 'P1',
        title: 'Part One',
        type: 'Folder',
        include: false,
        children: [
          {
            uuid: 'C1',
            title: 'Chapter 1',
            type: 'Folder',
            children: [{ uuid: 'S1', title: 'Scene 1', type: 'Text', rtfBody: 'Scene one text.' }],
          },
        ],
      },
      { uuid: 'T1', title: 'Loose Chapter', type: 'Text', rtfBody: 'Loose text.' },
    ]);

    expect(availableScrivenerOptions(project, false)).toEqual(['A', 'B']);
    expect(availableScrivenerOptions(project, true)).toEqual(['C', 'A', 'B']);
    expect(defaultScrivenerOption(project, false)).toBe('A');
    expect(defaultScrivenerOption(project, true)).toBe('C');
  });

  it('promotes a scene to a chapter when no chapter is open', async () => {
    const project = await projectFromDraft([
      {
        uuid: 'P1',
        title: 'Part One',
        children: [{ uuid: 'S1', title: 'Opening Scene', rtfBody: 'Opening text.' }],
      },
    ]);
    const projection = buildScrivenerProjection(project, 'C', PROJECTION_OPTS);

    expect(projection.parts).toHaveLength(1);
    expect(projection.chapters).toHaveLength(1);
    expect(projection.chapters[0]!.title).toBe('Opening Scene');
    expect(projection.chapters[0]!.partId).toBe(projection.parts[0]!.id);
  });

  it('turns a part\'s own text into a chapter titled with the part title', async () => {
    const project = await projectFromDraft([
      {
        uuid: 'P1',
        title: 'Part One',
        rtfBody: 'Part intro text.',
        children: [
          {
            uuid: 'C1',
            title: 'Chapter 1',
            children: [{ uuid: 'S1', title: 'Scene 1', rtfBody: 'Scene one text.' }],
          },
        ],
      },
    ]);
    const projection = buildScrivenerProjection(project, 'C', PROJECTION_OPTS);

    expect(projection.chapters[0]!.title).toBe('Part One');
    expect(projection.chapters[0]!.content).toContain('Part intro text.');
    expect(projection.chapters[0]!.partId).toBe(projection.parts[0]!.id);
    expect(projection.chapters[1]!.title).toBe('Chapter 1');
  });

  it('keeps chapter, part and outline data consistent', async () => {
    const project = await projectFromDraft(partsDraft());
    const projection = buildScrivenerProjection(project, 'C', PROJECTION_OPTS);

    const partIds = projection.parts.map((p) => p.id);
    expect(
      projection.chapters.every((c) => !c.partId || partIds.includes(c.partId)),
    ).toBe(true);
    expect(projection.chapters.length).toBe(projection.outline.length);
    expect(projection.chapters.every((c) => !/^# /m.test(c.content))).toBe(true);
  });
});

describe('section types', () => {
  it('classifies a Draft item with a matter section type as matter and keeps it out of the TOC', async () => {
    const project = await manualProject({
      head: `<SectionTypes><TypeDefinitions>${typeDef('T-MATTER', 'Front Matter')}</TypeDefinitions></SectionTypes>`,
      items:
        manualItem('DED', 'Dedication', { sectionType: 'T-MATTER' }) +
        manualItem('CH1', 'Chapter One'),
      bodies: { DED: 'For everyone.', CH1: 'Chapter text.' },
    });

    expect(project.draftChildren[0]!.sectionClass).toBe('matter');

    const projection = buildScrivenerProjection(project, 'C', PROJECTION_OPTS);
    expect(projection.chapters[0]!.includeInToc).toBe(false);
    expect(projection.chapters[1]!.includeInToc).not.toBe(false);
  });

  it('lets a SectionType override beat the depth fallback', async () => {
    const project = await manualProject({
      head: `<SectionTypes><TypeDefinitions>${typeDef('T-CHAPTER', 'Chapter')}</TypeDefinitions></SectionTypes>`,
      items: manualItem('F1', 'Not A Part', {
        type: 'Folder',
        sectionType: 'T-CHAPTER',
        children: manualItem('S1', 'Inner Scene'),
      }),
      bodies: { S1: 'Inner text.' },
    });

    expect(project.draftChildren[0]!.sectionClass).toBe('chapter');
    expect(availableScrivenerOptions(project, false)).toEqual(['A', 'B']);
  });

  it('resolves section types from LevelTypes by role and level', async () => {
    const project = await manualProject({
      head:
        '<SectionTypes>' +
        `<TypeDefinitions>${typeDef('T-SCENE', 'Scene')}${typeDef('T-CHAPTER', 'Chapter')}</TypeDefinitions>` +
        '<LevelTypes>' +
        '<Folders><LevelType Level="1" Type="T-CHAPTER"/></Folders>' +
        '<Containers></Containers>' +
        '<Files><LevelType Level="1" Type="T-SCENE"/></Files>' +
        '</LevelTypes></SectionTypes>',
      items:
        manualItem('LS', 'Loose Scene') +
        manualItem('LC', 'Loose Chapter', {
          type: 'Folder',
          children: manualItem('IN', 'Inner'),
        }),
      bodies: { LS: 'Scene text.', IN: 'Inner text.' },
    });

    expect(project.draftChildren[0]!.sectionClass).toBe('scene');
    expect(project.draftChildren[1]!.sectionClass).toBe('chapter');
  });

  const ST_UNREAD_WARNING =
    'Scrivener section types could not be read, so the chapter structure was guessed from folder depth. Check the outline before importing.';

  function wrappedSectionTypes(defs: string, levels = ''): string {
    const levelTypes = levels ? `<LevelTypes>${levels}</LevelTypes>` : '';
    return `<SectionTypes><TypeDefinitions>${defs}</TypeDefinitions>${levelTypes}</SectionTypes>`;
  }

  function classesOf(items: { sectionClass: string }[]): string[] {
    return items.map((item) => item.sectionClass);
  }

  it('reads the LevelTypes level as binder depth, not a per-role counter', async () => {
    const project = await manualProject({
      head: wrappedSectionTypes(
        typeDef('T-CHAPTER', 'Chapter') + typeDef('T-SCENE', 'Scene'),
        '<Folders><LevelType Level="1" Type="T-CHAPTER"/></Folders>' +
          '<Containers></Containers>' +
          '<Files><LevelType Level="1" Type="T-CHAPTER"/><LevelType Level="2" Type="T-SCENE"/></Files>',
      ),
      items:
        manualItem('LF', 'Loose File') +
        manualItem('CH', 'Chapter Folder', {
          type: 'Folder',
          children: manualItem('S1', 'Scene One') + manualItem('S2', 'Scene Two'),
        }),
      bodies: { LF: 'Loose.', S1: 'One.', S2: 'Two.' },
    });
    const [loose, chapter] = project.draftChildren;
    expect(loose!.sectionClass).toBe('chapter');
    expect(chapter!.sectionClass).toBe('chapter');
    expect(classesOf(chapter!.children!)).toEqual(['scene', 'scene']);
    expect(project.warnings).not.toContain(ST_UNREAD_WARNING);
  });

  it('applies the last configured LevelTypes level to deeper items', async () => {
    const project = await manualProject({
      head: wrappedSectionTypes(
        typeDef('T-CHAPTER', 'Chapter') + typeDef('T-SCENE', 'Scene'),
        '<Folders><LevelType Level="1" Type="T-CHAPTER"/></Folders>' +
          '<Files><LevelType Level="1" Type="T-SCENE"/></Files>',
      ),
      items:
        manualItem('CH', 'Chapter Folder', {
          type: 'Folder',
          children: manualItem('S1', 'Scene One') + manualItem('S2', 'Scene Two'),
        }) +
        manualItem('A', 'Outer', {
          type: 'Folder',
          children: manualItem('B', 'Middle', {
            type: 'Folder',
            children: manualItem('C', 'Inner', { type: 'Folder', children: manualItem('S3', 'Deep Scene') }),
          }),
        }),
      bodies: { S1: 'One.', S2: 'Two.', S3: 'Deep.' },
    });
    const [chapter, outer] = project.draftChildren;
    expect(chapter!.sectionClass).toBe('chapter');
    expect(classesOf(chapter!.children!)).toEqual(['scene', 'scene']);
    // Depth-3 folder: depth fallback would say scene; Folders level 1 and deeper says chapter.
    const inner = outer!.children![0]!.children![0]!;
    expect(inner.sectionClass).toBe('chapter');
    expect(inner.children![0]!.sectionClass).toBe('scene');
  });

  it('resolves a Part > Chapter > Scene outline from LevelTypes inside <SectionTypes>', async () => {
    const project = await manualProject({
      head: wrappedSectionTypes(
        typeDef('T-PART', 'Part') + typeDef('T-CHAPTER', 'Chapter') + typeDef('T-SCENE', 'Scene'),
        '<Folders><LevelType Level="1" Type="T-PART"/><LevelType Level="2" Type="T-CHAPTER"/></Folders>' +
          '<Containers></Containers>' +
          '<Files><LevelType Level="1" Type="T-CHAPTER"/><LevelType Level="2" Type="T-SCENE"/></Files>',
      ),
      items: manualItem('P1', 'Book One', {
        type: 'Folder',
        children:
          manualItem('CH1', 'Arrival', {
            type: 'Folder',
            children: manualItem('S1', 'Dock') + manualItem('S2', 'Market'),
          }) + manualItem('CH2', 'Departure', { type: 'Folder', children: manualItem('S3', 'Gate') }),
      }),
      bodies: { S1: 'Dock text.', S2: 'Market text.', S3: 'Gate text.' },
    });
    const part = project.draftChildren[0]!;
    expect(part.sectionClass).toBe('part');
    expect(classesOf(part.children!)).toEqual(['chapter', 'chapter']);
    expect(classesOf(part.children![0]!.children!)).toEqual(['scene', 'scene']);
    expect(classesOf(part.children![1]!.children!)).toEqual(['scene']);
    expect(project.warnings).not.toContain(ST_UNREAD_WARNING);
  });

  it('builds Option C parts, chapters and outline end to end from LevelTypes', async () => {
    const PART_T = 'C1000000-0000-4000-8000-000000000001';
    const CHAP_T = 'C1000000-0000-4000-8000-000000000002';
    const SCENE_T = 'C1000000-0000-4000-8000-000000000003';
    const PART = 'C2000000-0000-4000-8000-000000000001';
    const CH1 = 'C2000000-0000-4000-8000-000000000002';
    const CH2 = 'C2000000-0000-4000-8000-000000000003';
    const S1 = 'C2000000-0000-4000-8000-000000000004';
    const S2 = 'C2000000-0000-4000-8000-000000000005';
    const S3 = 'C2000000-0000-4000-8000-000000000006';

    // Folders: L1 Part, L2 Chapter. Files: the last level (Scene) applies to L2 and deeper.
    const head = wrappedSectionTypes(
      [typeDef(PART_T, 'Part'), typeDef(CHAP_T, 'Chapter'), typeDef(SCENE_T, 'Scene')].join(''),
      `<Folders><Level>${PART_T}</Level><Level>${CHAP_T}</Level></Folders>` +
        `<Files><Level>${SCENE_T}</Level><Level>${SCENE_T}</Level></Files>`,
    );

    const project = await manualProject({
      head,
      items: manualItem(PART, 'Book One', {
        type: 'Folder',
        children: [
          manualItem(CH1, 'Arrival', {
            type: 'Folder',
            children: [
              manualItem(S1, 'Docking', { type: 'Text' }),
              manualItem(S2, 'Quay', { type: 'Text' }),
            ].join(''),
          }),
          manualItem(CH2, 'Departure', {
            type: 'Folder',
            children: manualItem(S3, 'Train', { type: 'Text' }),
          }),
        ].join(''),
      }),
      bodies: {
        [S1]: 'The ship docked at dawn.',
        [S2]: 'She stepped onto the quay.',
        [S3]: 'The train left at noon.',
      },
    });

    const projection = buildScrivenerProjection(project, 'C', PROJECTION_OPTS);

    expect(projection.parts.map((p) => p.title)).toEqual(['Book One']);
    expect(projection.chapters.map((c) => c.title)).toEqual(['Arrival', 'Departure']);
    expect(projection.chapters.map((c) => c.partId)).toEqual([projection.parts[0]!.id, projection.parts[0]!.id]);
    expect(projection.chapters[0]!.content).toMatch(
      /The ship docked at dawn\.[\s\S]*\* \* \*[\s\S]*She stepped onto the quay\./,
    );
    expect(projection.outline.map((o) => o.sceneCount)).toEqual([2, 1]);
    expect(projection.outline.map((o) => o.partTitle)).toEqual(['Book One', 'Book One']);
  });

  it('resolves container defaults by level relative to the declaring ancestor', async () => {
    const PART_ID = '0A1B2C3D-0000-4000-8000-000000000001';
    const CHAPTER_ID = '0A1B2C3D-0000-4000-8000-000000000002';
    const partFolder =
      '<BinderItem UUID="PT" Type="Folder"><Title>Book One</Title>' +
      `<MetaData><SectionType>${PART_ID}</SectionType>` +
      `<SectionTypeDefaults><Folders><Type Level="1">${CHAPTER_ID}</Type></Folders></SectionTypeDefaults>` +
      '</MetaData>' +
      `<Children>${manualItem('CH', 'Chapter Folder', { type: 'Folder', children: manualItem('S1', 'Scene') })}</Children>` +
      '</BinderItem>';
    const project = await manualProject({
      head: wrappedSectionTypes(typeDef(PART_ID, 'Part') + typeDef(CHAPTER_ID, 'Chapter')),
      items: manualItem('BK', 'Volume', { type: 'Folder', children: partFolder }),
      bodies: { S1: 'Scene text.' },
    });
    const part = project.draftChildren[0]!.children![0]!;
    expect(part.sectionClass).toBe('part');
    // Depth 3, but level 1 relative to the Part that declared the default.
    expect(part.children![0]!.sectionClass).toBe('chapter');
    expect(part.children![0]!.children![0]!.sectionClass).toBe('scene');
  });

  it('matches section-type names on whole words', async () => {
    const project = await manualProject({
      head: wrappedSectionTypes(
        typeDef('T-PARTY', 'Party Scene') +
          typeDef('T-FLASH', 'Flashback') +
          typeDef('T-COPY', 'Copyright') +
          typeDef('T-DEPART', 'Departure'),
      ),
      items:
        manualItem('PS', 'Gala', { type: 'Folder', sectionType: 'T-PARTY', children: manualItem('PS1', 'Inside') }) +
        manualItem('FB', 'Years Ago', { sectionType: 'T-FLASH' }) +
        manualItem('CR', 'Rights', { sectionType: 'T-COPY' }) +
        manualItem('DP', 'Leaving', { sectionType: 'T-DEPART' }),
      bodies: { PS1: 'Inside.', FB: 'Back then.', CR: 'All rights reserved.', DP: 'Gone.' },
    });
    // Party Scene -> scene; Flashback and Departure -> depth fallback (depth-1 Text = chapter); Copyright -> matter.
    expect(classesOf(project.draftChildren)).toEqual(['scene', 'chapter', 'matter', 'chapter']);
  });

  it('warns once when SectionTypes cannot be read and falls back to depth', async () => {
    const project = await manualProject({
      head: '<SectionTypes><Definitions><Definition Key="X">Chapter</Definition></Definitions></SectionTypes>',
      items: manualItem('F1', 'Book One', {
        type: 'Folder',
        children: manualItem('S1', 'Opening') + manualItem('S2', 'Next'),
      }),
      bodies: { S1: 'Opening text.', S2: 'Next text.' },
    });
    expect(project.draftChildren[0]!.sectionClass).toBe('part');
    expect(classesOf(project.draftChildren[0]!.children!)).toEqual(['chapter', 'chapter']);
    expect(project.warnings.filter((w) => w === ST_UNREAD_WARNING)).toHaveLength(1);
  });

  it('warns once when the project has no SectionTypes', async () => {
    const project = await manualProject({
      items: manualItem('F1', 'Book One', { type: 'Folder', children: manualItem('S1', 'Opening') }),
      bodies: { S1: 'Opening text.' },
    });
    expect(project.draftChildren[0]!.sectionClass).toBe('part');
    expect(project.warnings.filter((w) => w === ST_UNREAD_WARNING)).toHaveLength(1);
  });

  it('classifies a Text document directly inside a Part folder as a chapter', async () => {
    const project = await manualProject({
      head: wrappedSectionTypes(typeDef('T-PART', 'Part')),
      items: manualItem('PT', 'Book One', {
        type: 'Folder',
        sectionType: 'T-PART',
        children:
          manualItem('C1', 'Opening') +
          manualItem('CF', 'Second', { type: 'Folder', children: manualItem('S1', 'Inner Scene') }),
      }),
      bodies: { C1: 'Opening text.', S1: 'Scene text.' },
    });
    const part = project.draftChildren[0]!;
    expect(part.sectionClass).toBe('part');
    expect(classesOf(part.children!)).toEqual(['chapter', 'chapter']);
    expect(part.children![1]!.children![0]!.sectionClass).toBe('scene');
  });

  it('classifies a depth-1 Text container as a chapter, not a part', async () => {
    const project = await manualProject({
      items: manualItem('TC', 'Group', { children: manualItem('S1', 'Inside') }),
      bodies: { TC: 'Group text.', S1: 'Inside text.' },
    });
    expect(project.draftChildren[0]!.sectionClass).toBe('chapter');
    expect(project.draftChildren[0]!.children![0]!.sectionClass).toBe('scene');
  });

  it('accepts the bare TypeDefinitions/LevelTypes layout', async () => {
    const project = await manualProject({
      head:
        `<TypeDefinitions>${typeDef('T-CHAPTER', 'Chapter')}</TypeDefinitions>` +
        '<LevelTypes><Folders><LevelType Level="1" Type="T-CHAPTER"/></Folders></LevelTypes>',
      items: manualItem('F1', 'Not A Part', { type: 'Folder', children: manualItem('S1', 'Inner') }),
      bodies: { S1: 'Inner text.' },
    });
    expect(project.draftChildren[0]!.sectionClass).toBe('chapter');
    expect(project.warnings).not.toContain(ST_UNREAD_WARNING);
  });

  it('classifies top-level folders listed under FrontMatter in compile.xml as matter', async () => {
    const project = await manualProject({
      items: manualItem('CH1', 'Chapter One'),
      topLevel: manualItem('AAAAAAAA-1111-2222-3333-444444444444', 'Prelims', {
        type: 'Folder',
        children: manualItem('COPY-1', 'Copyright page'),
      }),
      bodies: { 'COPY-1': 'Copyright text.', CH1: 'Chapter text.' },
      extraFiles: {
        'Settings/compile.xml':
          '<Compile><FrontMatter><BinderItem UUID="AAAAAAAA-1111-2222-3333-444444444444"/></FrontMatter></Compile>',
      },
    });

    expect(project.matterCount).toBeGreaterThanOrEqual(1);

    const included = buildScrivenerProjection(project, 'B', {
      includeExcluded: false,
      includeMatter: true,
    });
    expect(included.chapters[0]!.includeInToc).toBe(false);
    expect(included.chapters[0]!.content).toContain('Copyright text.');

    const excluded = buildScrivenerProjection(project, 'B', {
      includeExcluded: false,
      includeMatter: false,
    });
    expect(excluded.chapters.some((c) => c.content.includes('Copyright text.'))).toBe(false);
  });

  it('resolves BinderItem refs nested inside FrontMatter folders in compile.xml', async () => {
    const project = await manualProject({
      items: manualItem('CH1', 'Chapter One'),
      topLevel: manualItem('AAAAAAAA-1111-2222-3333-444444444444', 'Prelims', {
        type: 'Folder',
        children: manualItem('COPY-1', 'Copyright page'),
      }),
      bodies: { 'COPY-1': 'Copyright text.', CH1: 'Chapter text.' },
      extraFiles: {
        'Settings/compile.xml':
          '<Compile><FrontMatter><Folder><BinderItem UUID="AAAAAAAA-1111-2222-3333-444444444444"/></Folder></FrontMatter></Compile>',
      },
    });

    expect(project.matterCount).toBeGreaterThanOrEqual(1);

    const included = buildScrivenerProjection(project, 'B', {
      includeExcluded: false,
      includeMatter: true,
    });
    expect(included.chapters[0]!.includeInToc).toBe(false);
    expect(included.chapters[0]!.content).toContain('Copyright text.');
    expect(included.chapters.some((c) => c.content.includes('Chapter text.'))).toBe(true);
  });

  it('ignores nested __MACOSX and .DS_Store entries inside the project folder', async () => {
    const project = await manualProject({
      items: manualItem('CH1', 'Chapter One'),
      bodies: { CH1: 'Chapter text.' },
      extraFiles: {
        '__MACOSX/MyBook.scrivx': '<?xml version="1.0"?><ScrivenerProject><Binder/></ScrivenerProject>',
        'Files/Data/__MACOSX/content.rtf': 'junk',
        '.DS_Store': 'junk',
        'Files/Data/.DS_Store': 'junk',
      },
    });

    const projection = buildScrivenerProjection(project, 'B', PROJECTION_OPTS);
    expect(projection.chapters.map((c) => c.title)).toEqual(['Chapter One']);
    expect(projection.chapters[0]!.content).toContain('Chapter text.');
    expect(project.warnings.some((w) => /orphan/i.test(w))).toBe(false);
  });
});

describe('footnotes, images and warnings end-to-end', () => {
  it('renders footnotes as a blockquote at the end of the chapter', async () => {
    const project = await projectFromDraft([
      {
        uuid: 'N1',
        title: 'Notes',
        rtfBody: 'Body text.{\\Scrv_fn=Note text here.\\end_Scrv_fn} More.',
      },
    ]);
    const projection = buildScrivenerProjection(project, 'B', PROJECTION_OPTS);
    const content = projection.chapters[0]!.content;

    expect(content).toContain('> Footnotes');
    expect(content).toContain('> 1. Note text here.');
    expect(content).not.toContain('Scrv_fn');
  });

  it('counts aggregate warnings only over documents the projection imports', async () => {
    const project = await projectFromDraft([
      {
        uuid: 'X1',
        title: 'Excluded',
        include: false,
        rtfBody:
          'One.{\\Scrv_fn=First note.\\end_Scrv_fn} two.{\\Scrv_fn=Second note.\\end_Scrv_fn} end.',
      },
      {
        uuid: 'I1',
        title: 'Included',
        rtfBody: 'Three.{\\Scrv_fn=Third note.\\end_Scrv_fn} end.',
      },
    ]);

    const without = buildScrivenerProjection(project, 'B', { includeExcluded: false, includeMatter: false });
    const withExcluded = buildScrivenerProjection(project, 'B', { includeExcluded: true, includeMatter: false });

    expect(without.warnings).toContain('1 footnote was imported.');
    expect(withExcluded.warnings).toContain('3 footnotes were imported.');
    expect(project.warnings.some((w) => /footnote/.test(w))).toBe(false);
  });

  it('counts matter documents only when matter is imported', async () => {
    const parsed = await projectFromDraft([
      {
        uuid: 'M1',
        title: 'Front Link',
        rtfBody: 'See {\\field{\\*\\fldinst HYPERLINK "https://example.com"}{\\fldrslt the site}} here.',
      },
      { uuid: 'D1', title: 'Plain', rtfBody: 'Plain text.' },
    ]);
    // projectFromDraft only fills the Draft; move the parsed linked document into front matter.
    const project = {
      ...parsed,
      matterFront: parsed.draftChildren.filter((d) => d.title === 'Front Link'),
      draftChildren: parsed.draftChildren.filter((d) => d.title !== 'Front Link'),
    };

    const noMatter = buildScrivenerProjection(project, 'B', { includeExcluded: false, includeMatter: false });
    const withMatter = buildScrivenerProjection(project, 'B', { includeExcluded: false, includeMatter: true });

    expect(noMatter.warnings.some((w) => /link/.test(w))).toBe(false);
    expect(withMatter.warnings).toContain('1 link was imported as plain text.');
    expect(project.warnings.some((w) => /link/.test(w))).toBe(false);
  });

  it('aggregates annotation and link warnings on the projection', async () => {
    const project = await projectFromDraft([
      {
        uuid: 'W1',
        title: 'Warned',
        rtfBody:
          'Text {\\Scrv_annot \\text=Secret\\end_Scrv_annot} and ' +
          '{\\field{\\*\\fldinst HYPERLINK "https://example.com"}{\\fldrslt link}} end.',
      },
    ]);

    expect(project.warnings.some((w) => /annotation/.test(w))).toBe(false);
    expect(project.warnings.some((w) => /link/.test(w))).toBe(false);

    const projection = buildScrivenerProjection(project, 'C', PROJECTION_OPTS);
    expect(projection.warnings.some((w) => /annotation/.test(w))).toBe(true);
    expect(projection.warnings.some((w) => /link/.test(w))).toBe(true);
    const content = projection.chapters.map((c) => c.content).join('\n');
    expect(content).toContain('link end.');
    expect(content).not.toContain('HYPERLINK');
    expect(content).not.toContain('fldinst');
  });

  it('replaces embedded pictures with pending image placeholders', async () => {
    const project = await projectFromDraft([
      {
        uuid: 'I1',
        title: 'Pictures',
        rtfBody: 'Before.\\par {\\pict\\pngblip 89504e470d0a1a0a}\\par After.',
      },
    ]);
    const projection = buildScrivenerProjection(project, 'B', PROJECTION_OPTS);
    const content = projection.chapters[0]!.content;

    expect(projection.pendingImages).toHaveLength(1);
    expect(content).toContain('![Image](image:pending-1)');
    expect(content).not.toContain('89504e');
  });
});

describe('Scrivener import: sidecar footnotes and punctuation', () => {
  const SIDECAR_UUID = 'BBBBBBBB-2222-3333-4444-555555555555';

  function sidecarProject(type: string, text: string) {
    return manualProject({
      items: manualItem('U1', 'Chapter One'),
      bodies: {
        U1: `Body {\\field{\\*\\fldinst HYPERLINK "scrivcmt://${SIDECAR_UUID}"}{\\fldrslt anchor}} end.`,
      },
      extraFiles: {
        'Files/Data/U1/content.comments':
          `<Comments><Comment ID="${SIDECAR_UUID}" Type="${type}">${text}</Comment></Comments>`,
      },
    });
  }

  it('collects a linked footnote from content.comments', async () => {
    const project = await sidecarProject('Footnote', 'Sidecar note.');
    const projection = buildScrivenerProjection(project, 'B', PROJECTION_OPTS);
    const content = projection.chapters[0]!.content;

    expect(content).toContain('> Footnotes');
    expect(content).toContain('> 1. Sidecar note.');
    expect(projection.warnings.some((w) => /footnote/.test(w))).toBe(true);
  });

  it('drops a linked comment from content.comments', async () => {
    const project = await sidecarProject('Comment', 'Sidecar comment.');
    const projection = buildScrivenerProjection(project, 'B', PROJECTION_OPTS);
    const content = projection.chapters[0]!.content;

    expect(content).not.toContain('Sidecar comment.');
    expect(projection.warnings.some((w) => /annotation/.test(w))).toBe(true);
  });

  async function sidecarEntry(entries: string) {
    const { parseCommentMap } = await import('../dovepress/parsers/scrivenerParser');
    return parseCommentMap(`<Comments>${entries}</Comments>`).get(SIDECAR_UUID.toLowerCase());
  }

  it('treats a Footnote="Yes" attribute as a footnote', async () => {
    expect(await sidecarEntry(`<Comment ID="${SIDECAR_UUID}" Footnote="Yes">Attr note.</Comment>`)).toEqual({
      text: 'Attr note.',
      footnote: true,
    });
  });

  it('treats <IsFootnote>No</IsFootnote> as a comment', async () => {
    const entry = await sidecarEntry(
      `<Comment ID="${SIDECAR_UUID}"><IsFootnote>No</IsFootnote><Text>Private.</Text></Comment>`,
    );
    expect(entry).toEqual({ text: 'Private.', footnote: false });
  });

  it('treats <IsFootnote>Yes</IsFootnote> as a footnote', async () => {
    const entry = await sidecarEntry(
      `<Comment ID="${SIDECAR_UUID}"><IsFootnote>Yes</IsFootnote><Text>Public.</Text></Comment>`,
    );
    expect(entry).toEqual({ text: 'Public.', footnote: true });
  });

  it('takes the body from <Text> when the UUID sits in an <ID> child', async () => {
    const entry = await sidecarEntry(
      `<Comment><ID>${SIDECAR_UUID}</ID><IsFootnote>Yes</IsFootnote><Text>Child body.</Text></Comment>`,
    );
    expect(entry).toEqual({ text: 'Child body.', footnote: true });
  });

  it('keeps author and date out of the body', async () => {
    const beside = await sidecarEntry(
      `<Comment ID="${SIDECAR_UUID}" Type="Footnote"><Author>Jane Doe</Author><Date>2024-05-01</Date>Beside body.</Comment>`,
    );
    expect(beside!.text).toBe('Beside body.');
    const nested = await sidecarEntry(
      `<Comment ID="${SIDECAR_UUID}" Type="Footnote"><Author>Jane Doe</Author><Para>Nested body.</Para></Comment>`,
    );
    expect(nested!.text).toBe('Nested body.');
  });

  it('keeps a footnote longer than 500 characters whole', async () => {
    const long = 'Long footnote text. '.repeat(40).trim();
    const entry = await sidecarEntry(`<Comment ID="${SIDECAR_UUID}" Type="Footnote">${long}</Comment>`);
    expect(entry!.text).toBe(long);
  });

  it('decodes an RTF footnote body', async () => {
    const entry = await sidecarEntry(
      `<Comment ID="${SIDECAR_UUID}" Type="Footnote"><![CDATA[{\\rtf1\\ansi {\\b Bold} plain}]]></Comment>`,
    );
    expect(entry!.footnote).toBe(true);
    expect(entry!.text).toContain('**Bold**');
    expect(entry!.text).toContain('plain');
    expect(entry!.text).not.toContain('{\\rtf');
  });

  function fakeZip(paths: string[]) {
    const files: Record<string, unknown> = Object.fromEntries(paths.map((path) => [path, {}]));
    return { files, file: (path: string) => files[path] ?? null };
  }

  it('reads Scrivener 2 Mac .rtfd content from TXT.rtf', async () => {
    const { v2DocumentPath } = await import('../dovepress/parsers/scrivenerParser');
    expect(v2DocumentPath(fakeZip(['Files/Docs/7.rtfd/TXT.rtf', 'Files/Docs/7.rtfd/image.png']), '', '7')).toBe(
      'Files/Docs/7.rtfd/TXT.rtf',
    );
    expect(v2DocumentPath(fakeZip(['Files/Docs/7.rtf', 'Files/Docs/7.rtfd/TXT.rtf']), '', '7')).toBe(
      'Files/Docs/7.rtf',
    );
  });

  it('marks a Scrivener 2 .rtfd package without TXT.rtf as unreadable', async () => {
    const { v2DocumentPath } = await import('../dovepress/parsers/scrivenerParser');
    expect(
      v2DocumentPath(fakeZip(['Files/Docs/7.rtfd/attachment.png', 'Files/Docs/70.rtfd/TXT.rtf']), '', '7'),
    ).toBeNull();
    // No content file at all stays a normal empty document.
    expect(v2DocumentPath(fakeZip([]), '', '7')).toBe('Files/Docs/7.rtf');
  });

  it('preserves dialogue punctuation when typography cleaning is off', async () => {
    const file = await scrivenerZip([
      { uuid: 'D1', title: 'Dialogue', rtfBody: "\\'93Wait\\'94 she said\\'97quietly." },
    ]);
    const { project } = await importScrivener(file, false);
    const projection = buildScrivenerProjection(project, 'B', PROJECTION_OPTS);
    const content = projection.chapters[0]!.content;

    expect(content).toContain('\u201cWait\u201d');
    expect(content).toContain('\u2014');
  });
});
