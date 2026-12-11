// Round 28 phase C — after an import replaces an existing manuscript, a
// popover shows the import summary (file name first) and the book details,
// still holding the previous book's values, for the user to change.
// fake-indexeddb FIRST so the real image store works in the panel.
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
// Scrivener fixture helpers (same shapes as replaceTakeover.test.tsx)
// ---------------------------------------------------------------------------

function rtf(body: string): string {
  return `{\\rtf1\\ansi\\ansicpg1252\\deff0 {\\fonttbl {\\f0 Times New Roman;}}\\f0\\fs24 ${body}\\par}`;
}

interface FixtureDoc {
  uuid: string;
  title: string;
  type?: string;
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
  const children =
    doc.children && doc.children.length > 0
      ? `<Children>${doc.children.map(binderItemXml).join('')}</Children>`
      : '';
  return `<BinderItem UUID="${doc.uuid}" Type="${docType(doc)}"><Title>${escapeXml(doc.title)}</Title>${children}</BinderItem>`;
}

function addContent(zip: JSZip, root: string, docs: FixtureDoc[]): void {
  for (const doc of docs) {
    if (docType(doc) === 'Text' || doc.rtfBody !== undefined) {
      zip.file(`${root}/Files/Data/${doc.uuid}/content.rtf`, rtf(doc.rtfBody ?? ''));
    }
    if (doc.children) addContent(zip, root, doc.children);
  }
}

async function scrivenerFile(draft: FixtureDoc[], name: string): Promise<File> {
  const root = 'MyBook.scriv';
  const scrivx =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<ScrivenerProject Version="2.0"><Binder>' +
    `<BinderItem UUID="DRAFT" Type="DraftFolder"><Title>Draft</Title>` +
    `<Children>${draft.map(binderItemXml).join('')}</Children></BinderItem>` +
    '<BinderItem UUID="RESEARCH" Type="ResearchFolder"><Title>Research</Title></BinderItem>' +
    '<BinderItem UUID="TRASH" Type="TrashFolder"><Title>Trash</Title></BinderItem>' +
    '</Binder></ScrivenerProject>';

  const zip = new JSZip();
  zip.file(`${root}/MyBook.scrivx`, scrivx);
  addContent(zip, root, draft);

  const blob = await zip.generateAsync({ type: 'blob' });
  return new File([blob], name, { type: 'application/zip' });
}

// One part, one chapter, one image, one footnote.
const draftWithCounts = (): FixtureDoc[] => [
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
            rtfBody:
              'Before.\\par {\\pict\\pngblip 89504e470d0a1a0a}\\par Text {\\Scrv_fn=First note\\end_Scrv_fn} end.',
          },
        ],
      },
    ],
  },
];

const FILE = 'hunger games final x2.scriv.zip';
const RAW = 'Chapter One\n\nFirst chapter text.\n\nChapter Two\n\nSecond chapter text.';

const FRONT_MATTER = {
  title: 'Old Title',
  subtitle: '',
  author: 'Old Author',
  copyrightYear: '2024',
  publisher: '',
  isbn: '',
  dedication: 'For the old book.',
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
      books: [{ id: 'book-1', title: 'Old Title', rawText, chapters }],
      activeBookId: 'book-1',
      viewMode: 'scroll',
      deviceMode: 'print',
      activePanel: 'manuscript',
      rawText,
      isSaving: false,
      lastSaved: 0,
      setupDone: true,
    }),
  );
}

let probe: any = null;

function ProbeCapture() {
  probe = useAppState();
  return null;
}

function renderPanel(seedRaw: string) {
  seedState(seedRaw);
  probe = null;
  return render(
    <AppProvider>
      <ProbeCapture />
      <ManuscriptPanel />
    </AppProvider>,
  );
}

const SLOW = { timeout: 5000 };
const popover = () => screen.queryByRole('dialog', { name: 'Import finished' });

async function uploadFile(container: HTMLElement, file: File): Promise<void> {
  const input = container.querySelector<HTMLInputElement>('#manuscript-file-upload');
  if (!input) throw new Error('manuscript file input not found');
  fireEvent.change(input, { target: { files: [file] } });
  await screen.findByText('Import Scrivener Project', {}, SLOW);
  fireEvent.click(screen.getByRole('button', { name: 'Import with this structure' }));
}

async function replaceImport(container: HTMLElement) {
  await uploadFile(container, await scrivenerFile(draftWithCounts(), FILE));
  const takeover = await screen.findByRole(
    'dialog',
    { name: 'Replace your current book?' },
    SLOW,
  );
  fireEvent.click(within(takeover).getByRole('button', { name: 'Replace' }));
  return screen.findByRole('dialog', { name: 'Import finished' }, SLOW);
}

describe('post-import book details popover', () => {
  beforeEach(() => {
    localStorage.clear();
    probe = null;
    uploadMock.mockReset();
    uploadMock.mockImplementation(async () => ({ imageId: 'img-1' }));
  });

  afterEach(cleanup);

  it('(a) shows the file name, counts and the old details after a replace-import', async () => {
    const { container } = renderPanel(RAW);
    const dialog = await replaceImport(container);
    const q = within(dialog);
    expect(
      q.getByText((_, el) => el?.tagName === 'P' && el.textContent === `Imported from: ${FILE}`),
    ).toBeTruthy();
    expect(q.getByText('Chapters: 1')).toBeTruthy();
    expect(q.getByText('Parts: 1')).toBeTruthy();
    expect(q.getByText('Images: 1')).toBeTruthy();
    expect(q.getByText('Footnotes: 1')).toBeTruthy();
    expect(q.getByText(/^Warnings: [1-9]\d*$/)).toBeTruthy();
    expect((q.getByLabelText('Title') as HTMLInputElement).value).toBe('Old Title');
    expect((q.getByLabelText('Author name') as HTMLInputElement).value).toBe('Old Author');
    expect((q.getByLabelText('Dedication') as HTMLTextAreaElement).value).toBe('For the old book.');
    // Nothing was filled in from the file name.
    expect(q.queryByDisplayValue(FILE)).toBeNull();
    expect(q.queryByDisplayValue('hunger games final x2')).toBeNull();
  });

  it('(b) Save details persists the edited title to frontMatter and the active book, then closes', async () => {
    const { container } = renderPanel(RAW);
    const dialog = await replaceImport(container);
    fireEvent.change(within(dialog).getByLabelText('Title'), { target: { value: 'New Title' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save details' }));
    await waitFor(() => expect(popover()).toBeNull());
    expect(probe.frontMatter.title).toBe('New Title');
    expect(probe.books.find((b: any) => b.id === probe.activeBookId)?.title).toBe('New Title');
    expect(probe.frontMatter.author).toBe('Old Author');
  });

  it('(c) Keep old details closes and leaves the details untouched', async () => {
    const { container } = renderPanel(RAW);
    const dialog = await replaceImport(container);
    const before = JSON.parse(JSON.stringify(probe.frontMatter));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep old details' }));
    await waitFor(() => expect(popover()).toBeNull());
    expect(probe.frontMatter).toEqual(before);
    expect(probe.books.find((b: any) => b.id === probe.activeBookId)?.title).toBe('Old Title');
  });

  it('(d) a fresh import into an empty app shows no popover', async () => {
    const { container } = renderPanel('');
    await uploadFile(container, await scrivenerFile(draftWithCounts(), FILE));
    await waitFor(() => expect(probe.rawText).toContain('Before.'), SLOW);
    expect(screen.queryByRole('dialog', { name: 'Replace your current book?' })).toBeNull();
    expect(popover()).toBeNull();
  });

  it('(e) a cancelled import shows no popover', async () => {
    const { container } = renderPanel(RAW);
    await uploadFile(container, await scrivenerFile(draftWithCounts(), FILE));
    const takeover = await screen.findByRole(
      'dialog',
      { name: 'Replace your current book?' },
      SLOW,
    );
    fireEvent.click(within(takeover).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Replace your current book?' })).toBeNull(),
    );
    expect(popover()).toBeNull();
    expect(probe.rawText).toBe(RAW);
  });

  it('(f) an empty title keeps the popover open and saves nothing', async () => {
    const { container } = renderPanel(RAW);
    const dialog = await replaceImport(container);
    fireEvent.change(within(dialog).getByLabelText('Title'), { target: { value: '   ' } });
    fireEvent.change(within(dialog).getByLabelText('Author name'), {
      target: { value: 'Changed' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save details' }));
    expect(within(dialog).getByText("Title can't be empty.")).toBeTruthy();
    expect(popover()).not.toBeNull();
    expect(probe.frontMatter.title).toBe('Old Title');
    expect(probe.frontMatter.author).toBe('Old Author');
    expect(probe.books.find((b: any) => b.id === probe.activeBookId)?.title).toBe('Old Title');
  });
});

import { ImportDetailsModal } from '../dovepress/components/ImportDetailsModal';

describe('ImportDetailsModal title guard (fix round C)', () => {
  const summary = { fileName: 'book.txt', chapters: 2, parts: 0, images: 0, footnotes: 0, warnings: 0 };
  const initial = { title: '   ', author: 'A', penName: '', dedication: '', copyrightText: '', aboutAuthor: '' };

  it('disables Save and shows the message while the title is blank', () => {
    const onSave = vi.fn();
    render(<ImportDetailsModal summary={summary} initial={initial} onSave={onSave} onKeep={vi.fn()} />);
    const save = screen.getByRole('button', { name: 'Save details' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    expect(screen.getByText("Title can't be empty.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'My Book' } });
    expect(save.disabled).toBe(false);
    expect(screen.queryByText("Title can't be empty.")).toBeNull();
    fireEvent.click(save);
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ title: 'My Book' }));
  });
});
