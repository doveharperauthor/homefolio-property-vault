import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AppProvider, useAppState } from '../dovepress/store';
import ManuscriptPanel from '../dovepress/panels/ManuscriptPanel';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { detectChapters } from '../dovepress/chapterDetector';
import JSZip from 'jszip';

const uploadMock = vi.hoisted(() =>
  vi.fn(async (..._args: unknown[]) => ({ imageId: 'img-1' })),
);

vi.mock('../dovepress/imageUpload', () => ({
  ACCEPTED_IMAGE_MIME: new Set(['image/jpeg', 'image/png', 'image/webp']),
  uploadImageFile: uploadMock,
}));

vi.setConfig({ testTimeout: 15000 });

// ---------------------------------------------------------------------------
// Scrivener fixture helpers (mirroring scrivenerModal.test.tsx)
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

async function pictFixture(): Promise<File> {
  const draft: FixtureDoc[] = [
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
          ],
        },
      ],
    },
  ];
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
  return new File([blob], 'MyBook.scriv.zip', { type: 'application/zip' });
}

// ---------------------------------------------------------------------------
// App seeding and probing (mirroring scrivenerModal.test.tsx)
// ---------------------------------------------------------------------------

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

function getState(probe: ProbeRef): Snapshot {
  const raw = probe.current as Record<string, unknown> | null;
  if (!raw) throw new Error('State probe has not captured state yet');
  const inner =
    raw['state'] && typeof raw['state'] === 'object' ? (raw['state'] as Record<string, unknown>) : raw;
  return inner as unknown as Snapshot;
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

const SLOW = { timeout: 5000 };
const TYPED = 'Words typed while the images were uploading.';

describe('Scrivener commit and text typed during image upload (F1)', () => {
  beforeEach(() => {
    localStorage.clear();
    uploadMock.mockReset();
    uploadMock.mockImplementation(async () => ({ imageId: 'img-1' }));
  });

  afterEach(() => {
    cleanup();
  });

  it('asks before replacing, imports on Replace, and undo restores the typed text', async () => {
    let resolveUpload: ((value: { imageId: string }) => void) | undefined;
    uploadMock.mockImplementationOnce(
      () =>
        new Promise<{ imageId: string }>((resolve) => {
          resolveUpload = resolve;
        }),
    );

    const { container, probe } = renderPanel('');
    upload(container, await pictFixture());
    await screen.findByText('Import Scrivener Project', {}, SLOW);

    fireEvent.click(screen.getByRole('button', { name: 'Import with this structure' }));
    await waitFor(() => expect(uploadMock).toHaveBeenCalled(), SLOW);

    // Type while the image upload is still in flight.
    const textarea = container.querySelector<HTMLTextAreaElement>('textarea');
    if (!textarea) throw new Error('Write textarea not found');
    fireEvent.change(textarea, { target: { value: TYPED } });
    await waitFor(() => expect(getState(probe).rawText).toBe(TYPED), SLOW);

    await act(async () => {
      resolveUpload?.({ imageId: 'img-1' });
    });

    // The typed text is a manuscript now, so replacing it needs confirmation.
    await screen.findByText('Replace current manuscript?', {}, SLOW);
    expect(getState(probe).rawText).toBe(TYPED);

    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    await waitFor(
      () => expect(getState(probe).chapters.map((c) => c.title)).toEqual(['Chapter 1']),
      SLOW,
    );
    expect(getState(probe).rawText).toContain('Before.');

    fireEvent.click(await screen.findByRole('button', { name: /Undo import/ }, SLOW));
    await waitFor(() => expect(getState(probe).rawText).toBe(TYPED), SLOW);
  });
});
