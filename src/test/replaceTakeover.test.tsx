// Round 28 phase B — the replace confirmation is a full-screen takeover:
// only its Replace / Cancel buttons dismiss it, nothing commits until
// Replace, and Cancel leaves zero trace (including images stored while the
// import was being prepared).
// fake-indexeddb FIRST so the real image store works in the panel.
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AppProvider, useAppState } from '../dovepress/store';
import { useHistory } from '../dovepress/historyStore';
import ManuscriptPanel from '../dovepress/panels/ManuscriptPanel';
import { ReplaceManuscriptModal } from '../dovepress/components/ReplaceManuscriptModal';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { detectChapters } from '../dovepress/chapterDetector';
import JSZip from 'jszip';

const uploadMock = vi.hoisted(() =>
  vi.fn(async (..._args: unknown[]) => ({ imageId: 'img-1' })),
);
const deleteImageMock = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => undefined));

vi.mock('../dovepress/imageUpload', () => ({ uploadImageFile: uploadMock }));
vi.mock('../dovepress/imageStorage', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../dovepress/imageStorage')>();
  return { ...orig, deleteImageRecord: deleteImageMock };
});

vi.setConfig({ testTimeout: 15000 });

// ---------------------------------------------------------------------------
// Component-level: ReplaceManuscriptModal alone
// ---------------------------------------------------------------------------

function renderModal(fileName = 'workflow-manual.zip') {
  const onReplace = vi.fn();
  const onCancel = vi.fn();
  const parentClick = vi.fn();
  render(
    <div onClick={parentClick}>
      <ReplaceManuscriptModal fileName={fileName} onReplace={onReplace} onCancel={onCancel} />
    </div>,
  );
  return { onReplace, onCancel, parentClick };
}

const cancelButton = () => screen.getByRole('button', { name: 'Cancel' });
const replaceButton = () => screen.getByRole('button', { name: 'Replace' });

describe('ReplaceManuscriptModal', () => {
  afterEach(cleanup);

  it('names the incoming file and offers exactly Cancel and Replace', () => {
    renderModal('Scrivener Manual.zip');
    const dialog = screen.getByRole('dialog', { name: 'Replace current manuscript?' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(
      screen.getByText('Importing "Scrivener Manual.zip" will replace the manuscript currently in the app.'),
    ).toBeTruthy();
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Cancel', 'Replace']);
  });

  it('focuses Cancel on open', () => {
    renderModal();
    expect(document.activeElement).toBe(cancelButton());
  });

  it('ignores backdrop taps and does not leak them to the app behind', () => {
    const { onReplace, onCancel, parentClick } = renderModal();
    const behind = vi.fn();
    document.addEventListener('mousedown', behind);
    const dialog = screen.getByRole('dialog');
    fireEvent.mouseDown(dialog);
    fireEvent.click(dialog);
    document.removeEventListener('mousedown', behind);
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(onReplace).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    expect(parentClick).not.toHaveBeenCalled();
    expect(behind).not.toHaveBeenCalled();
  });

  it('ignores Escape and keeps it from reaching the app behind', () => {
    const { onReplace, onCancel } = renderModal();
    const behind = vi.fn();
    document.addEventListener('keydown', behind);
    fireEvent.keyDown(cancelButton(), { key: 'Escape' });
    fireEvent.keyDown(document.body, { key: 'Escape' });
    document.removeEventListener('keydown', behind);
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(onReplace).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    expect(behind).not.toHaveBeenCalled();
  });

  it('keeps keyboard focus inside the card', () => {
    renderModal();
    fireEvent.keyDown(cancelButton(), { key: 'Tab' });
    expect(document.activeElement).toBe(replaceButton());
    fireEvent.keyDown(replaceButton(), { key: 'Tab' });
    expect(document.activeElement).toBe(cancelButton());

    const outside = document.createElement('button');
    document.body.appendChild(outside);
    outside.focus();
    expect(document.activeElement).toBe(cancelButton());
    outside.remove();
  });

  it('Cancel calls only onCancel', () => {
    const { onReplace, onCancel } = renderModal();
    fireEvent.click(cancelButton());
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onReplace).not.toHaveBeenCalled();
  });

  it('Replace calls onReplace once, even on a double tap', () => {
    const { onReplace, onCancel } = renderModal();
    fireEvent.click(replaceButton());
    fireEvent.click(replaceButton());
    expect(onReplace).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Panel-level: the takeover in the real import flow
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

const nestedDraft = (scene1Body = 'Scene one text.'): FixtureDoc[] => [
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
          { uuid: 'S1', title: 'Scene 1', type: 'Text', rtfBody: scene1Body },
          { uuid: 'S2', title: 'Scene 2', type: 'Text', rtfBody: 'Scene two text.' },
        ],
      },
    ],
  },
];

const RAW = 'Chapter One\n\nFirst chapter text.\n\nChapter Two\n\nSecond chapter text.';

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
      setupDone: true,
    }),
  );
}

interface Probe {
  state: any;
  history: ReturnType<typeof useHistory>;
}

let probe: Probe | null = null;

function ProbeCapture() {
  const state = useAppState();
  const history = useHistory();
  probe = { state, history };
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

async function uploadAndReachTakeover(container: HTMLElement, file: File) {
  const input = container.querySelector<HTMLInputElement>('#manuscript-file-upload');
  if (!input) throw new Error('manuscript file input not found');
  fireEvent.change(input, { target: { files: [file] } });
  await screen.findByText('Import Scrivener Project', {}, SLOW);
  fireEvent.click(screen.getByRole('button', { name: 'Import with this structure' }));
  return screen.findByRole('dialog', { name: 'Replace current manuscript?' }, SLOW);
}

describe('replace takeover in ManuscriptPanel', () => {
  beforeEach(() => {
    localStorage.clear();
    probe = null;
    uploadMock.mockReset();
    uploadMock.mockImplementation(async () => ({ imageId: 'img-1' }));
    deleteImageMock.mockClear();
  });

  afterEach(cleanup);

  it('(a) shows the takeover naming the file when a manuscript already exists', async () => {
    const { container } = renderPanel(RAW);
    const dialog = await uploadAndReachTakeover(
      container,
      await scrivenerFile(nestedDraft(), 'manual.scriv.zip'),
    );
    expect(
      within(dialog).getByText(
        'Importing "manual.scriv.zip" will replace the manuscript currently in the app.',
      ),
    ).toBeTruthy();
    expect(probe!.state.rawText).toBe(RAW);
  });

  it('(b) backdrop click leaves the takeover open and state unchanged', async () => {
    const { container } = renderPanel(RAW);
    const dialog = await uploadAndReachTakeover(
      container,
      await scrivenerFile(nestedDraft(), 'manual.scriv.zip'),
    );
    const historyLength = probe!.history.past.length;
    fireEvent.mouseDown(dialog);
    fireEvent.click(dialog);
    expect(screen.getByRole('dialog', { name: 'Replace current manuscript?' })).toBeTruthy();
    expect(probe!.state.rawText).toBe(RAW);
    expect(probe!.history.past.length).toBe(historyLength);
  });

  it('(c) Escape leaves the takeover open', async () => {
    const { container } = renderPanel(RAW);
    await uploadAndReachTakeover(container, await scrivenerFile(nestedDraft(), 'manual.scriv.zip'));
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'Replace current manuscript?' })).toBeTruthy();
    expect(probe!.state.rawText).toBe(RAW);
  });

  it('(d) Cancel closes it with zero state change and no new history entry', async () => {
    const { container } = renderPanel(RAW);
    const dialog = await uploadAndReachTakeover(
      container,
      await scrivenerFile(nestedDraft(), 'manual.scriv.zip'),
    );
    const historyLength = probe!.history.past.length;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Replace current manuscript?' })).toBeNull(),
    );
    expect(probe!.state.rawText).toBe(RAW);
    expect(probe!.history.past.length).toBe(historyLength);
  });

  it('(d2) Cancel deletes images stored while the import was prepared', async () => {
    const { container } = renderPanel(RAW);
    const dialog = await uploadAndReachTakeover(
      container,
      await scrivenerFile(
        nestedDraft('Before.\\par {\\pict\\pngblip 89504e470d0a1a0a}\\par After.'),
        'manual.scriv.zip',
      ),
    );
    expect(uploadMock).toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Replace current manuscript?' })).toBeNull(),
    );
    expect(deleteImageMock).toHaveBeenCalledWith('img-1');
    expect(probe!.state.rawText).toBe(RAW);
  });

  it('(d3) Cancel never deletes an image the current manuscript references', async () => {
    const seed = '# One\n\n![a](image:live-1)\n\nSeed text.';
    const { container } = renderPanel(seed);
    const input = container.querySelector<HTMLInputElement>('#manuscript-file-upload');
    if (!input) throw new Error('manuscript file input not found');
    const md = '# One\n\n![a](image:live-1)\n\n![b](image:fresh-2)\n\nImported text.';
    fireEvent.change(input, { target: { files: [new File([md], 're.md', { type: 'text/markdown' })] } });
    const dialog = await screen.findByRole('dialog', { name: 'Replace current manuscript?' }, SLOW);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Replace current manuscript?' })).toBeNull(),
    );
    expect(deleteImageMock).toHaveBeenCalledWith('fresh-2');
    expect(deleteImageMock).not.toHaveBeenCalledWith('live-1');
    expect(probe!.state.rawText).toBe(seed);
  });

  it('(e) Replace commits the import as one labelled history entry', async () => {
    const { container } = renderPanel(RAW);
    const dialog = await uploadAndReachTakeover(
      container,
      await scrivenerFile(nestedDraft(), 'manual.scriv.zip'),
    );
    const historyLength = probe!.history.past.length;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Replace' }));
    await waitFor(() => expect(probe!.state.rawText).toContain('Scene one text.'), SLOW);
    expect(screen.queryByRole('dialog', { name: 'Replace current manuscript?' })).toBeNull();
    expect(probe!.history.past.length).toBe(historyLength + 1);
    expect(probe!.history.past[probe!.history.past.length - 1]!.label).toBe(
      'Imported Scrivener project',
    );
    expect(deleteImageMock).not.toHaveBeenCalled();
  });

  it('does not show the takeover over an empty manuscript', async () => {
    const { container } = renderPanel('');
    const input = container.querySelector<HTMLInputElement>('#manuscript-file-upload');
    if (!input) throw new Error('manuscript file input not found');
    fireEvent.change(input, {
      target: { files: [await scrivenerFile(nestedDraft(), 'manual.scriv.zip')] },
    });
    await screen.findByText('Import Scrivener Project', {}, SLOW);
    fireEvent.click(screen.getByRole('button', { name: 'Import with this structure' }));
    await waitFor(() => expect(probe!.state.rawText).toContain('Scene one text.'), SLOW);
    expect(screen.queryByRole('dialog', { name: 'Replace current manuscript?' })).toBeNull();
  });
});
