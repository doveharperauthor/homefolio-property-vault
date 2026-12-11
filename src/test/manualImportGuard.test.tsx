// src/test/manualImportGuard.test.tsx
// Round 28 phase G: manual-scale Scrivener import, end to end through the real
// ManuscriptPanel commit path: upload -> structure modal -> takeover -> Replace
// -> type-driven structure -> one history entry -> one Undo restores the seed.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AppProvider, useAppDispatch, useAppState } from '../dovepress/store';
import { useHistory } from '../dovepress/historyStore';
import ManuscriptPanel from '../dovepress/panels/ManuscriptPanel';
import { DEFAULT_THEMES } from '../dovepress/themes';

const uploadMock = vi.hoisted(() =>
  vi.fn(async (..._args: unknown[]) => ({ imageId: 'img-1' })),
);
vi.mock('../dovepress/imageUpload', () => ({ uploadImageFile: uploadMock }));

vi.setConfig({ testTimeout: 30000 });

const SLOW = { timeout: 10000 };
const IMPORT_LABEL = 'Imported Scrivener project';

// ---------------------------------------------------------------------------
// Seed book (same shape as importUndoRepro.test.tsx)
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

// ---------------------------------------------------------------------------
// Panel harness
// ---------------------------------------------------------------------------

interface Ch {
  id: string;
  title: string;
  content: string;
  partId?: string;
  includeInToc?: boolean;
}
interface Pt {
  id: string;
  title: string;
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

async function renderPanel() {
  seedBookA();
  probe = null;
  const utils = render(
    <AppProvider>
      <ProbeCapture />
      <ManuscriptPanel />
    </AppProvider>,
  );
  await waitFor(() => expect(chapters()).toHaveLength(CHAPTERS_A.length));
  return utils;
}

const chapters = (): Ch[] => probe!.state.chapters;
const parts = (): Pt[] => probe!.state.parts ?? [];

/** Deep copy of the book fields, so later state changes cannot alias it. */
function book() {
  const { rawText, chapters: ch, parts: pt } = probe!.state;
  return JSON.parse(JSON.stringify({ rawText, chapters: ch, parts: pt ?? [] }));
}

/** Labels of the history entries. Single place to adapt if the history shape differs. */
function historyLabels(): string[] {
  return probe!.history.past.map((e) => e.label);
}

function undo(): void {
  act(() => {
    probe!.history.undo();
  });
}

// ---------------------------------------------------------------------------
// Manual-style Scrivener project builder
// ---------------------------------------------------------------------------

const MANUAL_TYPES = readFileSync(
  process.cwd() + '/src/test/fixtures/realfile/manual-sectiontypes.xml',
  'utf8',
);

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

const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

interface Shape {
  parts: number;
  chaptersPerPart: number;
  scenesPerChapter: number;
  /** 1 adds a level-4 'Chapter + ToC' folder inside the last chapter folder. */
  deepChapters: 0 | 1;
  appendixChapters: number;
  /** Titles of root-level docs typed 'Appendix' (matter override). */
  frontDocs: string[];
}

const DEEP_SCENES = 2;
const APPENDIX_DOCS_PER_CHAPTER = 2;

async function buildManualProject(shape: Shape) {
  const APPENDIX = typeId(MANUAL_TYPES, 'Appendix');
  const CHAPTER_TOC = typeId(MANUAL_TYPES, 'Chapter + ToC');
  const PART = typeId(MANUAL_TYPES, 'Part');

  const bodies: Record<string, string> = {};
  const sceneText = (uuid: string) => `Unique line for scene ${uuid.replace(/-/g, 'x')} here.`;
  const doc = (uuid: string, title: string, sectionType?: string): string => {
    bodies[uuid] = sceneText(uuid);
    return item(uuid, title, sectionType ? { sectionType } : {});
  };

  const partTitles: string[] = [];
  const regularTitles: string[] = [];
  const deepTitles: string[] = [];
  const appendixTitles: string[] = [];

  const partsXml = range(shape.parts)
    .map((p) => {
      const partTitle = `Part Folder ${p + 1}`;
      partTitles.push(partTitle);
      const chaptersXml = range(shape.chaptersPerPart)
        .map((c) => {
          const title = `Chapter ${p + 1}.${c + 1}`;
          regularTitles.push(title);
          let kids = range(shape.scenesPerChapter)
            .map((s) => doc(`SC-${p + 1}-${c + 1}-${s + 1}`, `Scene ${p + 1}.${c + 1}.${s + 1}`))
            .join('');
          const isLast = p === shape.parts - 1 && c === shape.chaptersPerPart - 1;
          if (shape.deepChapters === 1 && isLast) {
            deepTitles.push('Deep Chapter');
            kids += item('DEEP', 'Deep Chapter', {
              type: 'Folder',
              sectionType: CHAPTER_TOC,
              children: range(DEEP_SCENES)
                .map((s) => doc(`DP-${s + 1}`, `Deep Scene ${s + 1}`))
                .join(''),
            });
          }
          return item(`CH-${p + 1}-${c + 1}`, title, { type: 'Folder', sectionType: CHAPTER_TOC, children: kids });
        })
        .join('');
      return item(`PT-${p + 1}`, partTitle, { type: 'Folder', sectionType: PART, children: chaptersXml });
    })
    .join('');

  const frontXml = shape.frontDocs
    .map((title, i) => doc(`FM-${i + 1}`, title, APPENDIX))
    .join('');
  const appendixXml =
    shape.appendixChapters > 0
      ? item('APP', 'Appendices', {
          type: 'Folder',
          sectionType: APPENDIX,
          children: range(shape.appendixChapters)
            .map((i) => {
              const title = `Appendix Chapter ${i + 1}`;
              appendixTitles.push(title);
              return item(`AP-${i + 1}`, title, {
                type: 'Folder',
                sectionType: CHAPTER_TOC,
                children: range(APPENDIX_DOCS_PER_CHAPTER)
                  .map((d) => doc(`AD-${i + 1}-${d + 1}`, `Appendix Doc ${i + 1}.${d + 1}`))
                  .join(''),
              });
            })
            .join(''),
        })
      : '';

  const zip = new JSZip();
  zip.file(
    'MyBook.scriv/MyBook.scrivx',
    '<?xml version="1.0" encoding="UTF-8"?>' +
      `<ScrivenerProject Version="2.0">${MANUAL_TYPES}<Binder>` +
      '<BinderItem UUID="DRAFT" Type="DraftFolder"><Title>Manuscript</Title>' +
      `<Children>${frontXml}${partsXml}${appendixXml}</Children></BinderItem></Binder></ScrivenerProject>`,
  );
  for (const [uuid, body] of Object.entries(bodies)) {
    zip.file(`MyBook.scriv/Files/Data/${uuid}/content.rtf`, rtf(body));
  }
  const blob = await zip.generateAsync({ type: 'blob' });
  const file = new File([blob], 'MyBook.scriv.zip', { type: 'application/zip' });

  const matterTitles = [...appendixTitles, ...shape.frontDocs];
  return {
    file,
    sceneText,
    partTitles,
    regularTitles,
    deepTitles,
    appendixTitles,
    frontTitles: shape.frontDocs,
    matterTitles,
    docCount: Object.keys(bodies).length,
    expected: {
      chapters: regularTitles.length + deepTitles.length + matterTitles.length,
      parts: partTitles.length,
      matter: matterTitles.length,
    },
  };
}

// ---------------------------------------------------------------------------
// Flow steps
// ---------------------------------------------------------------------------

/** Upload, accept the default structure, stop at the takeover confirm. */
async function uploadToTakeover(container: HTMLElement, file: File): Promise<void> {
  const input = container.querySelector<HTMLInputElement>('#manuscript-file-upload');
  if (!input) throw new Error('manuscript file input not found');
  fireEvent.change(input, { target: { files: [file] } });

  await screen.findByText('Import Scrivener Project', {}, SLOW);
  fireEvent.click(screen.getByRole('button', { name: 'Import with this structure' }));
  await screen.findByText('Replace your current book?', {}, SLOW);
}

async function replaceAndDismissDetails(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
  await waitFor(() => expect(screen.queryByText('Replace your current book?')).toBeNull(), SLOW);
  // The details popover only appears once the import has committed.
  fireEvent.click(await screen.findByRole('button', { name: 'Keep old details' }, SLOW));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Keep old details' })).toBeNull(), SLOW);
}

const SEED_TITLES = CHAPTERS_A.map((c) => c.title);

beforeEach(() => {
  localStorage.clear();
  uploadMock.mockClear();
});

afterEach(() => {
  cleanup();
});

describe('Round 28 G: manual-scale Scrivener import guard', () => {
  it('imports a manual-shaped project: structure lands, one history entry, one Undo restores the seed', async () => {
    const built = await buildManualProject({
      parts: 4,
      chaptersPerPart: 8,
      scenesPerChapter: 4,
      deepChapters: 1,
      appendixChapters: 12,
      frontDocs: ['Title Page', 'Copyright'],
    });

    const { container } = await renderPanel();
    const before = book();
    expect(historyLabels()).toEqual([]);

    await uploadToTakeover(container, built.file);
    await replaceAndDismissDetails();

    // Chapters: counts come from construction (32 + 1 + 12 + 2).
    const titles = chapters().map((c) => c.title);
    expect(titles).toHaveLength(built.expected.chapters);
    expect(titles).toContain(built.deepTitles[0]);
    expect(titles).toContain(built.appendixTitles[0]);
    for (const seed of SEED_TITLES) expect(titles).not.toContain(seed);

    // Parts and part membership.
    expect(parts()).toHaveLength(built.expected.parts);
    for (const t of built.partTitles) expect(parts().map((p) => p.title)).toContain(t);
    const firstPart = parts().find((p) => p.title === built.partTitles[0])!;
    expect(chapters().find((c) => c.title === 'Chapter 1.1')!.partId).toBe(firstPart.id);

    // Matter stays out of the contents page; regular chapters stay in it.
    for (const t of built.matterTitles) {
      const ch = chapters().find((c) => c.title === t);
      expect(ch, `matter chapter "${t}"`).toBeDefined();
      expect(ch!.includeInToc, `includeInToc of "${t}"`).toBe(false);
    }
    expect(chapters().filter((c) => c.includeInToc === false)).toHaveLength(built.expected.matter);
    for (const t of built.regularTitles) {
      expect(chapters().find((c) => c.title === t)!.includeInToc, `includeInToc of "${t}"`).not.toBe(false);
    }

    // Scene text lands inside its own chapter (also for the deeper chapter).
    const ch1 = chapters().find((c) => c.title === 'Chapter 1.1')!;
    for (const s of [1, 2, 3, 4]) expect(ch1.content).toContain(built.sceneText(`SC-1-1-${s}`));
    const deep = chapters().find((c) => c.title === built.deepTitles[0])!;
    expect(deep.content).toContain(built.sceneText('DP-1'));

    // Exactly one history entry for the whole import.
    expect(historyLabels()).toEqual([IMPORT_LABEL]);

    // One Undo restores the seed book whole.
    undo();
    expect(chapters().map((c) => c.title)).toEqual(SEED_TITLES);
    expect(parts()).toHaveLength(PARTS_A.length);
    expect(book()).toEqual(before);
  });

  it('Cancel on the takeover leaves the seed book untouched and records no import', async () => {
    const built = await buildManualProject({
      parts: 2,
      chaptersPerPart: 2,
      scenesPerChapter: 2,
      deepChapters: 0,
      appendixChapters: 0,
      frontDocs: [],
    });

    const { container } = await renderPanel();
    const before = book();

    await uploadToTakeover(container, built.file);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByText('Replace your current book?')).toBeNull(), SLOW);

    expect(book()).toEqual(before);
    expect(chapters().map((c) => c.title)).toEqual(SEED_TITLES);
    expect(historyLabels()).not.toContain(IMPORT_LABEL);
    expect(historyLabels()).toEqual([]);
  });
});
