// fake-indexeddb FIRST so the real image store works in the Cancel test.
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AppProvider, useAppState } from '../dovepress/store';
import ManuscriptPanel from '../dovepress/panels/ManuscriptPanel';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { detectChapters } from '../dovepress/chapterDetector';
import JSZip from 'jszip';

const uploadMock = vi.hoisted(() =>
  vi.fn(async (..._args: unknown[]) => ({ imageId: 'img-1' })),
);

vi.mock('../dovepress/imageUpload', () => ({ uploadImageFile: uploadMock }));

vi.setConfig({ testTimeout: 15000 });

// ---------------------------------------------------------------------------
// Scrivener fixture helpers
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

// Part One > Chapter 1 > (Scene 1, Scene 2); Chapter 2 > Scene 3
function nestedDraft(
  opts: { scene1Body?: string; extraTopLevel?: FixtureDoc[] } = {},
): FixtureDoc[] {
  return [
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
            { uuid: 'S1', title: 'Scene 1', type: 'Text', rtfBody: opts.scene1Body ?? 'Scene one text.' },
            { uuid: 'S2', title: 'Scene 2', type: 'Text', rtfBody: 'Scene two text.' },
          ],
        },
        {
          uuid: 'C2',
          title: 'Chapter 2',
          type: 'Folder',
          children: [{ uuid: 'S3', title: 'Scene 3', type: 'Text', rtfBody: 'Scene three text.' }],
        },
      ],
    },
    ...(opts.extraTopLevel ?? []),
  ];
}

const nestedFixture = () => scrivenerFile(nestedDraft());

const flatFixture = () =>
  scrivenerFile([
    { uuid: 'FA', title: 'Chapter A', type: 'Text', rtfBody: 'Alpha text.' },
    { uuid: 'FB', title: 'Chapter B', type: 'Text', rtfBody: 'Bravo text.' },
  ]);

const excludedFixture = () =>
  scrivenerFile(
    nestedDraft({
      extraTopLevel: [
        { uuid: 'EX', title: 'Cut Scene', type: 'Text', include: false, rtfBody: 'Excluded text.' },
      ],
    }),
  );

const matterFixture = () =>
  scrivenerFile(nestedDraft(), {
    matter: [
      {
        uuid: 'FM',
        title: 'Front Matter',
        type: 'Folder',
        children: [{ uuid: 'CR', title: 'Copyright', type: 'Text', rtfBody: 'Copyright text.' }],
      },
    ],
  });

const annotationFixture = () =>
  scrivenerFile(
    nestedDraft({ scene1Body: 'Text {\\Scrv_annot \\text=Secret\\end_Scrv_annot} end.' }),
  );

const pictFixture = () =>
  scrivenerFile(
    nestedDraft({ scene1Body: 'Before.\\par {\\pict\\pngblip 89504e470d0a1a0a}\\par After.' }),
  );

// ---------------------------------------------------------------------------
// App seeding and probing
// ---------------------------------------------------------------------------

const RAW = 'Chapter One\n\nFirst chapter text.\n\nChapter Two\n\nSecond chapter text.';
const INITIAL_TITLES = detectChapters(RAW).map((c) => c.title);

// Shape assumed from the existing manuscriptInsert.test.tsx seed.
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
  current: unknown;
}

interface Snapshot {
  rawText: string;
  chapters: Array<{ title: string; content: string }>;
  parts?: Array<{ title: string }>;
}

function StateProbe({ probe }: { probe: ProbeRef }) {
  probe.current = useAppState() as unknown;
  return null;
}

// Works whether useAppState() returns the state itself or { state, dispatch }.
function getState(probe: ProbeRef): Snapshot {
  const raw = probe.current as Record<string, unknown> | null;
  if (!raw) throw new Error('State probe has not captured state yet');
  const inner =
    raw['state'] && typeof raw['state'] === 'object' ? (raw['state'] as Record<string, unknown>) : raw;
  return inner as unknown as Snapshot;
}

function chapterTitles(probe: ProbeRef): string[] {
  return getState(probe).chapters.map((c) => c.title);
}

function allChapterContent(probe: ProbeRef): string {
  return getState(probe)
    .chapters.map((c) => c.content)
    .join('\n');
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

const MODAL_TITLE = 'Import Scrivener Project';
const SLOW = { timeout: 5000 };

async function openModal(file: File, seedRaw: string) {
  const ctx = renderPanel(seedRaw);
  upload(ctx.container, file);
  await screen.findByText(MODAL_TITLE, {}, SLOW);
  return ctx;
}

async function expectModalClosed(): Promise<void> {
  await waitFor(() => expect(screen.queryByText(MODAL_TITLE)).toBeNull());
}

const radio = (name: RegExp) => screen.getByRole('radio', { name });

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Scrivener import modal', () => {
  beforeEach(() => {
    localStorage.clear();
    uploadMock.mockReset();
    uploadMock.mockImplementation(async () => ({ imageId: 'img-1' }));
  });

  afterEach(() => {
    cleanup();
  });

  it('opens the modal for a nested binder', async () => {
    const { probe } = await openModal(await nestedFixture(), RAW);

    expect(screen.getByText(MODAL_TITLE)).toBeTruthy();
    expect(screen.getByText(/MyBook\.scriv\.zip/)).toBeTruthy();

    const keep = radio(/Keep structure/);
    expect(radio(/Folders as chapters/)).toBeTruthy();
    expect(radio(/Every document a chapter/)).toBeTruthy();
    expect(keep.getAttribute('aria-checked')).toBe('true');

    expect(screen.getByText('Part One')).toBeTruthy();
    expect(screen.getByText(/1\.\s*Chapter 1/)).toBeTruthy();
    expect(screen.getByText(/2 scenes/)).toBeTruthy();

    expect(getState(probe).rawText).toBe(RAW);
  });

  it('imports a flat binder directly without the modal', async () => {
    const { probe } = renderPanel('');
    upload(document.body, await flatFixture());

    await waitFor(
      () => expect(chapterTitles(probe)).toEqual(['Chapter A', 'Chapter B']),
      SLOW,
    );
    expect(getState(probe).rawText).toContain('Chapter A');
    expect(screen.queryByText(MODAL_TITLE)).toBeNull();
    expect(screen.queryByText('Replace current manuscript?')).toBeNull();
  });

  it('recomputes the outline when the structure option changes', async () => {
    await openModal(await nestedFixture(), RAW);

    fireEvent.click(radio(/Every document a chapter/));
    await screen.findByText(/1\.\s*Scene 1/);
    expect(screen.getByText(/2\.\s*Scene 2/)).toBeTruthy();
    expect(screen.getByText(/3\.\s*Scene 3/)).toBeTruthy();

    fireEvent.click(radio(/Folders as chapters/));
    await screen.findByText(/1\.\s*Part One/);
    expect(screen.queryByText(/1\.\s*Scene 1/)).toBeNull();
  });

  it('toggles documents excluded from compile', async () => {
    await openModal(await excludedFixture(), RAW);

    const box = screen.getByLabelText(/Include documents excluded from compile/) as HTMLInputElement;
    expect(screen.getByText(/Include documents excluded from compile \(1\)/)).toBeTruthy();
    expect(box.checked).toBe(false);
    expect(screen.queryByText(/Cut Scene/)).toBeNull();
    expect(screen.queryByText(/Excluded text/)).toBeNull();

    fireEvent.click(box);

    await waitFor(() => expect(screen.getAllByText(/Cut Scene/).length).toBeGreaterThan(0));
    expect(
      (screen.getByLabelText(/Include documents excluded from compile/) as HTMLInputElement).checked,
    ).toBe(true);
  });

  it('toggles front and back matter', async () => {
    await openModal(await matterFixture(), RAW);

    const box = screen.getByLabelText(/Include front and back matter/) as HTMLInputElement;
    expect(screen.getByText(/Include front and back matter \(1 document\)/)).toBeTruthy();
    expect(box.checked).toBe(true);
    expect(screen.getByText(/1\.\s*Copyright/)).toBeTruthy();

    fireEvent.click(box);

    await waitFor(() => expect(screen.queryByText(/Copyright/)).toBeNull());
    expect(
      (screen.getByLabelText(/Include front and back matter/) as HTMLInputElement).checked,
    ).toBe(false);
  });

  it('offers Keep structure only after excluded documents are included when the only Part is excluded', async () => {
    const file = await scrivenerFile([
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
    await openModal(file, RAW);

    expect(screen.queryByRole('radio', { name: /Keep structure/ })).toBeNull();
    fireEvent.click(screen.getByLabelText(/Include documents excluded from compile/));
    expect(radio(/Keep structure/)).toBeTruthy();
  });

  it('cancels on backdrop click but not on clicks inside the panel', async () => {
    await openModal(await nestedFixture(), RAW);

    fireEvent.click(screen.getByText(MODAL_TITLE));
    expect(screen.getByText(MODAL_TITLE)).toBeTruthy();

    fireEvent.click(screen.getByRole('dialog'));
    await expectModalClosed();
  });

  it('traps Tab focus inside the panel and uses 1px borders', async () => {
    await openModal(await nestedFixture(), RAW);

    const dialog = screen.getByRole('dialog');
    const panel = dialog.firstElementChild as HTMLElement;
    expect(panel.className).toMatch(/\bborder\b/);
    expect(panel.className).not.toContain('border-2');

    const cancel = screen.getByRole('button', { name: 'Cancel' });
    const importButton = screen.getByRole('button', { name: /Import with this structure/ });
    const firstRadio = radio(/Keep structure/);
    expect(document.activeElement).toBe(cancel);

    importButton.focus();
    fireEvent.keyDown(importButton, { key: 'Tab' });
    expect(document.activeElement).toBe(firstRadio);

    fireEvent.keyDown(firstRadio, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(importButton);
  });

  it('leaves the manuscript untouched when Cancel is clicked', async () => {
    uploadMock.mockClear();
    const { probe } = await openModal(await pictFixture(), RAW);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await expectModalClosed();
    expect(getState(probe).rawText).toBe(RAW);
    expect(chapterTitles(probe)).toEqual(INITIAL_TITLES);
    expect(uploadMock).not.toHaveBeenCalled();
    const { getImageRecord } = await import('../dovepress/imageStorage');
    expect(await getImageRecord('img-1')).toBeNull();
  });

  it('cancels on Escape', async () => {
    const { probe } = await openModal(await nestedFixture(), RAW);

    fireEvent.keyDown(window, { key: 'Escape' });

    await expectModalClosed();
    expect(getState(probe).rawText).toBe(RAW);
    expect(chapterTitles(probe)).toEqual(INITIAL_TITLES);
  });

  it('asks before replacing an existing manuscript, then imports on Replace', async () => {
    const { probe } = await openModal(await nestedFixture(), RAW);

    fireEvent.click(screen.getByRole('button', { name: 'Import with this structure' }));
    await screen.findByText('Replace current manuscript?');

    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));

    await waitFor(
      () => expect(chapterTitles(probe)).toEqual(['Chapter 1', 'Chapter 2']),
      SLOW,
    );
    expect(getState(probe).parts).toHaveLength(1);
    expect(getState(probe).rawText).toContain('Scene one text.');
  });

  it('applies the import directly when the manuscript is empty', async () => {
    const { probe } = await openModal(await nestedFixture(), '');

    fireEvent.click(screen.getByRole('button', { name: 'Import with this structure' }));

    await waitFor(
      () => expect(chapterTitles(probe)).toEqual(['Chapter 1', 'Chapter 2']),
      SLOW,
    );
    expect(screen.queryByText('Replace current manuscript?')).toBeNull();
    expect(getState(probe).parts?.[0]?.title).toBe('Part One');
  });

  it('discards the import when Cancel is chosen on the takeover', async () => {
    const { probe } = await openModal(await nestedFixture(), RAW);

    fireEvent.click(screen.getByRole('button', { name: 'Import with this structure' }));
    await screen.findByText('Replace current manuscript?');

    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Replace current manuscript?' })).getByRole('button', {
        name: 'Cancel',
      }),
    );

    await waitFor(() => expect(screen.queryByText('Replace current manuscript?')).toBeNull());
    expect(getState(probe).rawText).toBe(RAW);
    expect(chapterTitles(probe)).toEqual(INITIAL_TITLES);
  });

  it('shows an annotation warning in the modal', async () => {
    await openModal(await annotationFixture(), RAW);

    expect((await screen.findAllByText(/annotation/i)).length).toBeGreaterThan(0);
  });

  it('drops the image and reports a warning when the upload fails', async () => {
    uploadMock.mockRejectedValueOnce(new Error('storage full'));
    const { probe } = await openModal(await pictFixture(), '');

    fireEvent.click(screen.getByRole('button', { name: 'Import with this structure' }));

    await waitFor(
      () => expect(chapterTitles(probe)).toEqual(['Chapter 1', 'Chapter 2']),
      SLOW,
    );
    expect(allChapterContent(probe)).not.toContain('pending-1');
    expect(allChapterContent(probe)).not.toContain('image:img-1');
    expect(uploadMock).toHaveBeenCalledTimes(1);

    await waitFor(() =>
      expect(document.body.textContent ?? '').toMatch(/could not|skipped/i),
    );
  });

  it('commits the image reference when the upload succeeds', async () => {
    const { probe } = await openModal(await pictFixture(), '');

    fireEvent.click(screen.getByRole('button', { name: 'Import with this structure' }));

    await waitFor(
      () => expect(chapterTitles(probe)).toEqual(['Chapter 1', 'Chapter 2']),
      SLOW,
    );
    expect(allChapterContent(probe)).toContain('image:img-1');
    expect(allChapterContent(probe)).not.toContain('pending-1');
    expect(uploadMock).toHaveBeenCalledTimes(1);
  });
});
