// fake-indexeddb FIRST so the real image store works in the backup test.
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AppProvider, useAppState } from '../dovepress/store';
import ManuscriptPanel from '../dovepress/panels/ManuscriptPanel';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { detectChapters } from '../dovepress/chapterDetector';
import {
  parseProjectBackup,
  parseProjectBackupFile,
  restoreImagesFromBackup,
  serializeProjectBackup,
  serializeProjectBackupWithFontsDetailed,
} from '../dovepress/backup';
import { deleteImageRecord, getImageRecord, saveImageRecord } from '../dovepress/imageStorage';
import type { AppState } from '../dovepress/types';
import JSZip from 'jszip';

const uploadMock = vi.hoisted(() =>
  vi.fn(async (..._args: unknown[]) => ({ imageId: 'img-1' })),
);

vi.mock('../dovepress/imageUpload', () => ({
  ACCEPTED_IMAGE_MIME: new Set(['image/jpeg', 'image/png', 'image/webp']),
  uploadImageFile: uploadMock,
}));

vi.setConfig({ testTimeout: 20000 });

// ---------------------------------------------------------------------------
// Scrivener fixture helpers (same shapes as scrivenerModal.test.tsx)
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

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function docType(doc: FixtureDoc): string {
  return doc.type ?? (doc.children && doc.children.length > 0 ? 'Folder' : 'Text');
}

function binderItemXml(doc: FixtureDoc): string {
  const meta =
    doc.include === false
      ? '<MetaData><IncludeInCompile>No</IncludeInCompile></MetaData>'
      : '';
  const children =
    doc.children && doc.children.length > 0
      ? `<Children>${doc.children.map(binderItemXml).join('')}</Children>`
      : '';
  return `<BinderItem UUID="${doc.uuid}" Type="${docType(doc)}"><Title>${escapeXml(doc.title)}</Title>${meta}${children}</BinderItem>`;
}

function addContent(zip: JSZip, root: string, docs: FixtureDoc[]): void {
  for (const doc of docs) {
    if (docType(doc) === 'Text' || doc.rtfBody !== undefined) {
      zip.file(`${root}/Files/Data/${doc.uuid}/content.rtf`, rtf(doc.rtfBody ?? ''));
    }
    if (doc.children) addContent(zip, root, doc.children);
  }
}

async function scrivenerFile(
  draft: FixtureDoc[],
  opts: { matter?: FixtureDoc[] } = {},
): Promise<File> {
  const matter = opts.matter ?? [];
  const root = 'MyBook.scriv';
  const scrivx =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<ScrivenerProject Version="2.0"><Binder>' +
    `<BinderItem UUID="DRAFT" Type="DraftFolder"><Title>Draft</Title>` +
    `<Children>${draft.map(binderItemXml).join('')}</Children></BinderItem>` +
    matter.map(binderItemXml).join('') +
    '<BinderItem UUID="RESEARCH" Type="ResearchFolder"><Title>Research</Title></BinderItem>' +
    '<BinderItem UUID="TRASH" Type="TrashFolder"><Title>Trash</Title></BinderItem>' +
    '</Binder></ScrivenerProject>';

  const zip = new JSZip();
  zip.file(`${root}/MyBook.scrivx`, scrivx);
  addContent(zip, root, draft);
  addContent(zip, root, matter);

  const blob = await zip.generateAsync({ type: 'blob' });
  return new File([blob], 'MyBook.scriv.zip', { type: 'application/zip' });
}

const flatFixture = () =>
  scrivenerFile([
    { uuid: 'FA', title: 'Chapter A', type: 'Text', rtfBody: 'Alpha text.' },
    { uuid: 'FB', title: 'Chapter B', type: 'Text', rtfBody: 'Bravo text.' },
  ]);

// Part One > Chapter 1 > (Scene 1 with a picture, Scene 2); front matter included.
const nestedMatterPictFixture = () =>
  scrivenerFile(
    [
      {
        uuid: 'P1',
        title: 'Part One',
        type: 'Folder',
        children: [
          {
            uuid: 'C1',
            title: 'Chapter 1',
            type: 'Folder',
            children: [
              {
                uuid: 'S1',
                title: 'Scene 1',
                type: 'Text',
                rtfBody: 'Before.\\par {\\pict\\pngblip 89504e470d0a1a0a}\\par After.',
              },
              { uuid: 'S2', title: 'Scene 2', type: 'Text', rtfBody: 'Scene two text.' },
            ],
          },
        ],
      },
    ],
    {
      matter: [
        {
          uuid: 'FM',
          title: 'Front Matter',
          type: 'Folder',
          children: [{ uuid: 'CR', title: 'Copyright', type: 'Text', rtfBody: 'Copyright text.' }],
        },
      ],
    },
  );

// ---------------------------------------------------------------------------
// Kindle Create fixture
// ---------------------------------------------------------------------------

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const OFFICE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

async function kpfFile(): Promise<File> {
  const docx = new JSZip();
  docx.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
      '</Types>',
  );
  docx.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${REL_NS}"><Relationship Id="rId1" Type="${OFFICE_REL}/officeDocument" Target="word/document.xml"/></Relationships>`,
  );
  docx.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${REL_NS}"><Relationship Id="rId1" Type="${OFFICE_REL}/styles" Target="styles.xml"/></Relationships>`,
  );
  docx.file(
    'word/styles.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="${W_NS}"><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style></w:styles>`,
  );
  docx.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W_NS}"><w:body>` +
      '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Chapter One</w:t></w:r></w:p>' +
      '<w:p><w:r><w:t>Kindle body text.</w:t></w:r></w:p>' +
      '</w:body></w:document>',
  );
  const docxBytes = await docx.generateAsync({ type: 'uint8array' });

  const zip = new JSZip();
  zip.file('book.kcb', '{"title":"My Book"}');
  zip.file('book.docx', docxBytes);
  zip.file('resources/book.kdf', 'kdf-placeholder');
  const blob = await zip.generateAsync({ type: 'blob' });
  return new File([blob], 'book.kpf', { type: 'application/octet-stream' });
}

// ---------------------------------------------------------------------------
// App seeding and probing
// ---------------------------------------------------------------------------

const RAW = 'Chapter One\n\nFirst chapter text.\n\nChapter Two\n\nSecond chapter text.';
const INITIAL_TITLES = detectChapters(RAW).map((c) => c.title);

const FRONT_MATTER = {
  title: 'Test Book',
  subtitle: '',
  author: 'Test Author',
  copyrightYear: '2024',
  publisher: '',
  isbn: '',
  dedication: '',
  epigraph: '',
  acknowledgments: '',
  aboutAuthor: '',
};

function seedState(rawText: string): void {
  const chapters = detectChapters(rawText);
  localStorage.setItem(
    'dovepress-state',
    JSON.stringify({
      frontMatter: FRONT_MATTER,
      chapters,
      cover: null,
      series: [],
      themes: DEFAULT_THEMES,
      activeThemeId: 'modern-minimal',
      books: [{ id: 'book-1', title: 'Test Book', rawText, chapters }],
      activeBookId: 'book-1',
      viewMode: 'scroll',
      deviceMode: 'print',
      activePanel: 'manuscript',
      rawText,
      isSaving: false,
      lastSaved: 0,
    }),
  );
}

interface ProbeRef {
  current: AppState | null;
}

function StateProbe({ probe }: { probe: ProbeRef }) {
  probe.current = useAppState();
  return null;
}

function getState(probe: ProbeRef): AppState {
  if (!probe.current) throw new Error('State probe has not captured state yet');
  return probe.current;
}

function renderPanel(seedRaw: string) {
  seedState(seedRaw);
  const probe: ProbeRef = { current: null };
  const utils = render(
    <AppProvider>
      <StateProbe probe={probe} />
      <ManuscriptPanel />
    </AppProvider>,
  );
  return { ...utils, probe };
}

function upload(container: HTMLElement, file: File): void {
  const input = container.querySelector<HTMLInputElement>('#manuscript-file-upload');
  if (!input) throw new Error('manuscript file input not found');
  fireEvent.change(input, { target: { files: [file] } });
}

const SLOW = { timeout: 8000 };

async function importNestedViaModal(seedRaw: string) {
  const ctx = renderPanel(seedRaw);
  upload(ctx.container, await nestedMatterPictFixture());
  await screen.findByText('Import Scrivener Project', {}, SLOW);
  fireEvent.click(screen.getByRole('button', { name: /Import with this structure/ }));
  if (seedRaw.trim()) {
    await screen.findByText('Replace current manuscript?', {}, SLOW);
    fireEvent.click(screen.getByRole('button', { name: /^Replace$/ }));
  }
  await waitFor(
    () => expect(getState(ctx.probe).chapters.map((c) => c.title)).toContain('Chapter 1'),
    SLOW,
  );
  return ctx;
}

describe('Scrivener/Kindle panel extras', () => {
  beforeEach(() => {
    localStorage.clear();
    uploadMock.mockReset();
    uploadMock.mockImplementation(async () => ({ imageId: 'img-1' }));
  });

  afterEach(() => {
    cleanup();
  });

  it('hides the encoding picker after a Scrivener import', async () => {
    const { container, probe } = renderPanel('');
    upload(container, await flatFixture());
    await waitFor(
      () => expect(getState(probe).chapters.map((c) => c.title)).toEqual(['Chapter A', 'Chapter B']),
      SLOW,
    );
    expect(container.querySelector('#manuscript-encoding')).toBeNull();
    expect(screen.queryByText(/Choose encoding/)).toBeNull();
  });

  it('hides the encoding picker after a Kindle Create import', async () => {
    const { container, probe } = renderPanel('');
    upload(container, await kpfFile());
    await waitFor(
      () => expect(getState(probe).rawText).toContain('Kindle body text.'),
      SLOW,
    );
    expect(container.querySelector('#manuscript-encoding')).toBeNull();
  });

  it('shows the encoding picker after a plain text import (control)', async () => {
    const { container, probe } = renderPanel('');
    upload(container, new File(['# Title\n\nBody text.'], 'notes.txt', { type: 'text/plain' }));
    await waitFor(() => expect(getState(probe).rawText).toContain('Body text.'), SLOW);
    expect(container.querySelector('#manuscript-encoding')).not.toBeNull();
  });

  it('Undo import restores the previous manuscript and its parts', async () => {
    const { probe } = await importNestedViaModal(RAW);
    expect(getState(probe).parts?.map((p) => p.title)).toEqual(['Part One']);

    fireEvent.click(await screen.findByRole('button', { name: /Undo import/ }, SLOW));

    await waitFor(
      () => expect(getState(probe).chapters.map((c) => c.title)).toEqual(INITIAL_TITLES),
      SLOW,
    );
    expect(getState(probe).parts ?? []).toEqual([]);
    expect(getState(probe).rawText).toBe(RAW);
  });

  it('backup round-trip restores chapters, parts and images after a Scrivener import', async () => {
    // Scene 1's pict in the nested fixture is hex 89504e470d0a1a0a.
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    // Store the File the importer hands to the uploader in the real image store.
    uploadMock.mockImplementation(async (...args: unknown[]) => {
      const file = args[0] as File;
      const data = await new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(file);
      });
      await saveImageRecord({
        id: 'img-1',
        fileName: file.name,
        mimeType: file.type as 'image/png',
        width: 1,
        height: 1,
        byteLength: data.byteLength,
        aspectRatio: 1,
        addedAt: Date.now(),
        data,
      });
      return { imageId: 'img-1' };
    });
    const { probe } = await importNestedViaModal('').finally(() => {
      uploadMock.mockImplementation(async (..._args: unknown[]) => ({ imageId: 'img-1' }));
    });
    const state = getState(probe);
    expect(state.chapters.some((c) => c.content.includes('image:img-1'))).toBe(true);

    // Chapters + parts survive the plain envelope round trip.
    const restored = parseProjectBackup(serializeProjectBackup(state));
    expect(restored.chapters.map((c) => c.title)).toEqual(state.chapters.map((c) => c.title));
    expect(restored.parts?.map((p) => p.title)).toEqual(['Part One']);
    const restoredChapter = restored.chapters.find((c) => c.title === 'Chapter 1');
    expect(restoredChapter?.partId).toBe(restored.parts?.[0]?.id);
    const restoredMatter = restored.chapters.find((c) => c.title === 'Copyright');
    expect(restoredMatter?.includeInToc).toBe(false);
    expect(restored.chapters.some((c) => c.content.includes('image:img-1'))).toBe(true);

    // Images ride along in the detailed backup and restore into the store.
    const { json, warnings } = await serializeProjectBackupWithFontsDetailed(state);
    expect(warnings.filter((w) => /image/i.test(w))).toEqual([]);
    const file = parseProjectBackupFile(json);
    expect(file.images?.map((i) => i.id)).toEqual(['img-1']);

    await deleteImageRecord('img-1');
    expect(await getImageRecord('img-1')).toBeNull();
    const result = await restoreImagesFromBackup(file.images ?? []);
    expect(result).toEqual({ restored: 1, skipped: 0 });
    const record = await getImageRecord('img-1');
    expect(record).not.toBeNull();
    expect(new Uint8Array(record!.data)).toEqual(pngBytes);
  });
});
