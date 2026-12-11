// Round 28 phase A — undo after a Replace-import, driven through the real
// ManuscriptPanel commit path: file input -> Scrivener modal -> Replace ->
// applyImport -> IMPORT_MANUSCRIPT -> global history undo/redo.
//
// Bug (David, phone retest): import over an existing book, then Undo —
// "It goes through but old book doesn't come." Root cause: a text action
// that writes what the state already holds (an unchanged-text textarea
// change event, as iOS composition/autocorrect can emit) opens a typing
// burst snapshotting the imported book; undo() flushes the burst first, so
// the first Undo restores the imported book and looks like a no-op.
// fake-indexeddb FIRST so the real image store works in the panel.
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AppProvider, useAppDispatch, useAppState } from '../dovepress/store';
import { useHistory } from '../dovepress/historyStore';
import ManuscriptPanel from '../dovepress/panels/ManuscriptPanel';
import { DEFAULT_THEMES } from '../dovepress/themes';
import JSZip from 'jszip';

const uploadMock = vi.hoisted(() =>
  vi.fn(async (..._args: unknown[]) => ({ imageId: 'img-1' })),
);

vi.mock('../dovepress/imageUpload', () => ({ uploadImageFile: uploadMock }));

vi.setConfig({ testTimeout: 15000 });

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

// Book B: Part One > Chapter 1 > (Scene 1, Scene 2); Chapter 2 > Scene 3
const bookBFile = () =>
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
              { uuid: 'S1', title: 'Scene 1', type: 'Text', rtfBody: 'Scene one text.' },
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
    ],
    'book-b.scriv.zip',
  );

// Book C: flat binder, two documents.
const bookCFile = () =>
  scrivenerFile(
    [
      { uuid: 'FA', title: 'Chapter A', type: 'Text', rtfBody: 'Alpha text.' },
      { uuid: 'FB', title: 'Chapter B', type: 'Text', rtfBody: 'Bravo text.' },
    ],
    'book-c.scriv.zip',
  );

// ---------------------------------------------------------------------------
// Seeding and probing
// ---------------------------------------------------------------------------

const RAW_A = '# Chapter One\n\nFirst alpha text.\n\n# Chapter Two\n\nSecond alpha text.';

const CHAPTERS_A = [
  {
    id: 'a1',
    title: 'Chapter One',
    content: 'First alpha text.',
    order: 0,
    epigraph: '',
    subtitle: '',
    partId: 'part-1',
    headingImageId: 'img-1',
    includeInToc: true,
  },
  {
    id: 'a2',
    title: 'Chapter Two',
    content: 'Second alpha text.',
    order: 1,
    epigraph: '',
    subtitle: '',
    partId: 'part-2',
    includeInToc: false,
  },
];

const PARTS_A = [
  { id: 'part-1', title: 'Part One', number: 1, order: 0 },
  { id: 'part-2', title: 'Part Two', number: 2, order: 1 },
];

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

function seedBookA(): void {
  localStorage.setItem(
    'dovepress-state',
    JSON.stringify({
      frontMatter: FRONT_MATTER,
      chapters: CHAPTERS_A,
      parts: PARTS_A,
      cover: null,
      series: [],
      themes: DEFAULT_THEMES,
      activeThemeId: 'modern-minimal',
      books: [{ id: 'book-1', title: 'Test Book', rawText: RAW_A, chapters: CHAPTERS_A, parts: PARTS_A }],
      activeBookId: 'book-1',
      viewMode: 'scroll',
      deviceMode: 'print',
      activePanel: 'manuscript',
      rawText: RAW_A,
      isSaving: false,
      lastSaved: 0,
      setupDone: true,
    }),
  );
}

interface Probe {
  state: any;
  dispatch: any;
  history: ReturnType<typeof useHistory>;
}

let probe: Probe | null = null;

function ProbeCapture() {
  const state = useAppState();
  const dispatch = useAppDispatch();
  const history = useHistory();
  probe = { state, dispatch, history };
  return null;
}

function renderPanel() {
  seedBookA();
  probe = null;
  const utils = render(
    <AppProvider>
      <ProbeCapture />
      <ManuscriptPanel />
    </AppProvider>,
  );
  return utils;
}

/** Deep copy of the book fields, so later state changes cannot alias it. */
function book() {
  const { rawText, chapters, parts } = probe!.state;
  return JSON.parse(JSON.stringify({ rawText, chapters, parts: parts ?? [] }));
}

function undo(): void {
  act(() => {
    probe!.history.undo();
  });
}

function redo(): void {
  act(() => {
    probe!.history.redo();
  });
}

const SLOW = { timeout: 5000 };

/** Real commit path: pick the file, confirm structure if asked, tap Replace. */
async function replaceImport(container: HTMLElement, file: File): Promise<void> {
  const input = container.querySelector<HTMLInputElement>('#manuscript-file-upload');
  if (!input) throw new Error('manuscript file input not found');
  fireEvent.change(input, { target: { files: [file] } });

  // Nested binders open the structure modal; flat binders go straight to the
  // replace confirmation. Wait for whichever appears.
  await waitFor(
    () => {
      const modal = screen.queryByText('Import Scrivener Project');
      const confirm = screen.queryByText('Replace your current book?');
      expect(modal ?? confirm).toBeTruthy();
    },
    SLOW,
  );
  if (screen.queryByText('Import Scrivener Project')) {
    fireEvent.click(screen.getByRole('button', { name: 'Import with this structure' }));
  }
  await screen.findByText('Replace your current book?', {}, SLOW);
  fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
  await waitFor(
    () => expect(screen.queryByText('Replace your current book?')).toBeNull(),
    SLOW,
  );
}

/**
 * A textarea onChange whose text equals the current text, as iOS composition
 * or autocorrect can produce. The DOM value is bumped through React's tracked
 * setter, then restored through the native one, so React reports a change
 * while the text still equals state.rawText.
 */
function unchangedTextChange(container: HTMLElement): void {
  const area = container.querySelector('textarea');
  if (!area) throw new Error('editor textarea not found');
  const text = area.value;
  expect(text).toBe(probe!.state.rawText);
  area.value = `${text} `;
  fireEvent.change(area, { target: { value: text } });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('undo after a Replace-import (real panel commit path)', () => {
  beforeEach(() => {
    localStorage.clear();
    probe = null;
    uploadMock.mockReset();
    uploadMock.mockImplementation(async () => ({ imageId: 'img-1' }));
  });

  afterEach(() => {
    cleanup();
  });

  it('control: one Undo restores Book A whole, Redo re-applies Book B', async () => {
    const { container } = renderPanel();
    const a = book();
    expect(a.chapters[0]).toMatchObject({ partId: 'part-1', headingImageId: 'img-1', includeInToc: true });
    expect(a.chapters[1]).toMatchObject({ partId: 'part-2', includeInToc: false });
    expect(a.parts).toHaveLength(2);

    await replaceImport(container, await bookBFile());
    const b = book();
    expect(b.rawText).not.toBe(a.rawText);
    expect(b.chapters.map((c: any) => c.title)).toEqual(['Chapter 1', 'Chapter 2']);

    undo();
    expect(book()).toEqual(a);
    redo();
    expect(book()).toEqual(b);
  });

  it('an unchanged-text change event after the import does not hide the import from Undo', async () => {
    const { container } = renderPanel();
    const a = book();

    await replaceImport(container, await bookBFile());
    const b = book();

    unchangedTextChange(container);

    undo();
    expect(book()).toEqual(a);
    redo();
    expect(book()).toEqual(b);
  });

  it('import over import: two Undos restore Book A, two Redos return to Book C', async () => {
    const { container } = renderPanel();
    const a = book();

    await replaceImport(container, await bookBFile());
    const b = book();
    unchangedTextChange(container);

    await replaceImport(container, await bookCFile());
    const c = book();
    expect(c.chapters.map((ch: any) => ch.title)).toEqual(['Chapter A', 'Chapter B']);
    unchangedTextChange(container);

    undo();
    expect(book()).toEqual(b);
    undo();
    expect(book()).toEqual(a);
    redo();
    expect(book()).toEqual(b);
    redo();
    expect(book()).toEqual(c);
  });

  it('import opened over a typing burst undoes to the typed text', async () => {
    const { container } = renderPanel();
    const typed = RAW_A + 'x';
    act(() => {
      probe!.dispatch({ type: 'SET_RAW_TEXT', payload: typed });
    });
    await replaceImport(container, await bookBFile());
    undo();
    expect(probe!.state.rawText).toBe(typed);
  });

  it('strip Undo import after Save details restores the old book and its details', async () => {
    const { container } = renderPanel();
    const a = book();
    await replaceImport(container, await bookBFile());
    const titleField = await screen.findByLabelText('Title', {}, SLOW);
    fireEvent.change(titleField, { target: { value: 'Brand New Title' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save details' }));
    await waitFor(() => expect(probe!.state.frontMatter.title).toBe('Brand New Title'), SLOW);
    fireEvent.click(screen.getByRole('button', { name: 'Undo import' }));
    await waitFor(() => expect(book()).toEqual(a), SLOW);
    expect(probe!.state.frontMatter.title).toBe('Test Book');
    expect(probe!.state.books.find((b: any) => b.id === probe!.state.activeBookId)?.title).toBe('Test Book');
  });

  it('re-decode keeps the original undo snapshot', async () => {
    const { container } = renderPanel();
    const a = book();
    const input = container.querySelector<HTMLInputElement>('#manuscript-file-upload');
    if (!input) throw new Error('manuscript file input not found');
    // Includes an empty middle chapter, so the re-decode path re-serializes.
    const txt = '# Imported\n\nImported body text.\n\n# Empty\n\n# Last\n\nLast text.';
    fireEvent.change(input, { target: { files: [new File([txt], 'book.txt', { type: 'text/plain' })] } });
    fireEvent.click(await screen.findByRole('button', { name: 'Replace' }, SLOW));
    await waitFor(() => expect(probe!.state.rawText).toContain('Imported body text.'), SLOW);
    // Dismiss the details popover, then re-decode the same file.
    fireEvent.click(await screen.findByRole('button', { name: 'Keep old details' }, SLOW));
    fireEvent.click(await screen.findByRole('button', { name: 'Re-decode' }, SLOW));
    await waitFor(() => expect(probe!.state.rawText).toContain('Imported body text.'), SLOW);
    fireEvent.click(await screen.findByRole('button', { name: 'Undo import' }, SLOW));
    await waitFor(() => expect(book()).toEqual(a), SLOW);
    expect(probe!.state.frontMatter.title).toBe('Test Book');
  });

  it('store: a text action that writes what is already there records no history entry', async () => {
    const { container } = renderPanel();
    const a = book();

    await replaceImport(container, await bookBFile());

    act(() => {
      probe!.dispatch({ type: 'SET_RAW_TEXT', payload: probe!.state.rawText });
      probe!.dispatch({ type: 'SET_CHAPTERS', payload: probe!.state.chapters });
    });

    undo();
    expect(book()).toEqual(a);
  });
});
