// Round 28 phase E — empty chapters are skipped at import, with a warning;
// an all-empty import is refused and changes nothing.
// fake-indexeddb FIRST so the real image store works in the panel.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { dropEmptyChapters, emptyChaptersWarning } from '../dovepress/chapterDetector';
import { parseScrivenerProject, buildScrivenerProjection } from '../dovepress/parsers/scrivenerParser';
import { AppProvider, useAppDispatch, useAppState } from '../dovepress/store';
import ManuscriptPanel from '../dovepress/panels/ManuscriptPanel';
import { DEFAULT_THEMES } from '../dovepress/themes';
import type { BookPart, Chapter } from '../dovepress/types';
import JSZip from 'jszip';

const uploadMock = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ imageId: 'img-1' })));
vi.mock('../dovepress/imageUpload', () => ({ uploadImageFile: uploadMock }));
vi.setConfig({ testTimeout: 15000 });

// ---------------------------------------------------------------------------
// Unit: dropEmptyChapters
// ---------------------------------------------------------------------------

const chapter = (id: string, content: string, partId?: string): Chapter => ({
  id,
  title: id,
  content,
  order: 99,
  epigraph: '',
  subtitle: '',
  ...(partId ? { partId } : {}),
});

const part = (id: string, order: number): BookPart => ({ id, title: id, number: order + 1, order });

const ids = (chapters: Chapter[]) => chapters.map((c) => c.id);

describe('dropEmptyChapters', () => {
  it('drops whitespace-only chapters', () => {
    const result = dropEmptyChapters([chapter('a', 'Text.'), chapter('b', '  \n\t\n ')], []);
    expect(ids(result.chapters)).toEqual(['a']);
    expect(result.skipped).toBe(1);
  });

  it('drops chapters that hold only scene-break lines', () => {
    const result = dropEmptyChapters([chapter('a', 'Text.'), chapter('b', '***\n\n* * *\n---\n❧\n#')], []);
    expect(ids(result.chapters)).toEqual(['a']);
    expect(result.skipped).toBe(1);
  });

  it('keeps a chapter that holds only an image token', () => {
    const result = dropEmptyChapters([chapter('a', 'Text.'), chapter('b', '![](image:abc123)')], []);
    expect(ids(result.chapters)).toEqual(['a', 'b']);
    expect(result.skipped).toBe(0);
  });

  it('keeps a chapter that holds only a Footnotes block', () => {
    const footnotes = '> Footnotes\n>\n> 1. A note.';
    const result = dropEmptyChapters([chapter('a', 'Text.'), chapter('b', footnotes)], []);
    expect(ids(result.chapters)).toEqual(['a', 'b']);
    expect(result.skipped).toBe(0);
  });

  it('drops a part left with no chapters and keeps surviving partIds', () => {
    const chapters = [
      chapter('a', 'Text.', 'p1'),
      chapter('b', '   ', 'p2'),
      chapter('c', '', 'p2'),
      chapter('d', 'More text.', 'p3'),
    ];
    const result = dropEmptyChapters(chapters, [part('p1', 0), part('p2', 1), part('p3', 2)]);
    expect(ids(result.chapters)).toEqual(['a', 'd']);
    expect(result.chapters.map((c) => c.partId)).toEqual(['p1', 'p3']);
    expect(result.parts.map((p) => p.id)).toEqual(['p1', 'p3']);
    expect(result.skipped).toBe(2);
  });

  it('renumbers chapter order from 0 and part order contiguously', () => {
    const chapters = [chapter('a', 'Text.', 'p1'), chapter('b', '', 'p2'), chapter('c', 'More.', 'p3')];
    const result = dropEmptyChapters(chapters, [part('p1', 0), part('p2', 1), part('p3', 2)]);
    expect(result.chapters.map((c) => c.order)).toEqual([0, 1]);
    expect(result.parts.map((p) => p.order)).toEqual([0, 1]);
  });

  it('returns the inputs untouched when nothing is empty', () => {
    const chapters = [chapter('a', 'Text.')];
    const parts = [part('p1', 0)];
    const result = dropEmptyChapters(chapters, parts);
    expect(result.chapters).toBe(chapters);
    expect(result.parts).toBe(parts);
    expect(result.skipped).toBe(0);
  });

  it('keeps a part that already had no chapters before the skip', () => {
    const result = dropEmptyChapters([chapter('a', 'Text.'), chapter('b', '')], [part('p1', 0)]);
    expect(result.parts.map((p) => p.id)).toEqual(['p1']);
  });

  it('returns no chapters when every chapter is empty', () => {
    const result = dropEmptyChapters([chapter('a', ''), chapter('b', '***')], []);
    expect(result.chapters).toEqual([]);
    expect(result.skipped).toBe(2);
  });
});

describe('emptyChaptersWarning', () => {
  it('uses the singular for one chapter', () => {
    expect(emptyChaptersWarning(1)).toBe('1 empty chapter was skipped.');
  });

  it('uses the plural otherwise', () => {
    expect(emptyChaptersWarning(3)).toBe('3 empty chapters were skipped.');
  });
});

// ---------------------------------------------------------------------------
// Scrivener projection: empty docs never reach the outline
// ---------------------------------------------------------------------------

function rtf(body: string): string {
  return `{\\rtf1\\ansi\\ansicpg1252\\deff0 {\\fonttbl {\\f0 Times New Roman;}}\\f0\\fs24 ${body}\\par}`;
}

async function flatProject(docs: Array<{ uuid: string; title: string; body: string }>) {
  const items = docs
    .map((d) => `<BinderItem UUID="${d.uuid}" Type="Text"><Title>${d.title}</Title></BinderItem>`)
    .join('');
  const scrivx =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<ScrivenerProject Version="2.0"><Binder>' +
    `<BinderItem UUID="DRAFT" Type="DraftFolder"><Title>Draft</Title><Children>${items}</Children></BinderItem>` +
    '<BinderItem UUID="RESEARCH" Type="ResearchFolder"><Title>Research</Title></BinderItem>' +
    '<BinderItem UUID="TRASH" Type="TrashFolder"><Title>Trash</Title></BinderItem>' +
    '</Binder></ScrivenerProject>';
  const zip = new JSZip();
  zip.file('MyBook.scriv/MyBook.scrivx', scrivx);
  for (const d of docs) zip.file(`MyBook.scriv/Files/Data/${d.uuid}/content.rtf`, rtf(d.body));
  return parseScrivenerProject(zip, 'mybook.scriv.zip');
}

describe('Scrivener projection empty-chapter skip', () => {
  it('skips the empty document, warns once, and outlines only real chapters', async () => {
    const project = await flatProject([
      { uuid: 'D1', title: 'Chapter 1', body: 'Real text one.' },
      { uuid: 'D2', title: 'References', body: '' },
      { uuid: 'D3', title: 'Chapter 2', body: 'Real text two.' },
    ]);
    const projection = buildScrivenerProjection(project, 'B', { includeExcluded: false, includeMatter: true });
    expect(projection.chapterCount).toBe(2);
    expect(projection.outline.map((e) => e.title)).toEqual(['Chapter 1', 'Chapter 2']);
    expect(projection.warnings).toContain('1 empty chapter was skipped.');
  });

  it('an all-empty project is refused at parse time', async () => {
    await expect(flatProject([{ uuid: 'D1', title: 'Blank', body: '' }])).rejects.toThrow(
      /no readable documents/,
    );
  });
});

// ---------------------------------------------------------------------------
// Panel: generic imports
// ---------------------------------------------------------------------------

const FRONT_MATTER = {
  title: 'Test Book', subtitle: '', author: 'Test Author', copyrightYear: '2024',
  publisher: '', isbn: '', dedication: '', epigraph: '', acknowledgments: '', aboutAuthor: '',
};
const RAW_A = '# Chapter One\n\nFirst alpha text.';
const CHAPTERS_A = [
  { id: 'a1', title: 'Chapter One', content: 'First alpha text.', order: 0, epigraph: '', subtitle: '' },
];

let probe: { state: any } | null = null;
function ProbeCapture() {
  probe = { state: useAppState() };
  useAppDispatch();
  return null;
}

function renderPanel() {
  localStorage.setItem('dovepress-state', JSON.stringify({
    frontMatter: FRONT_MATTER,
    chapters: CHAPTERS_A,
    parts: [],
    cover: null,
    series: [],
    themes: DEFAULT_THEMES,
    activeThemeId: 'modern-minimal',
    books: [{ id: 'book-1', title: 'Test Book', rawText: RAW_A, chapters: CHAPTERS_A, parts: [] }],
    activeBookId: 'book-1',
    viewMode: 'scroll',
    deviceMode: 'print',
    activePanel: 'manuscript',
    rawText: RAW_A,
    isSaving: false,
    lastSaved: 0,
    setupDone: true,
  }));
  probe = null;
  return render(
    <AppProvider>
      <ProbeCapture />
      <ManuscriptPanel />
    </AppProvider>,
  );
}

async function uploadTxt(container: HTMLElement, text: string, name: string): Promise<void> {
  const input = container.querySelector<HTMLInputElement>('#manuscript-file-upload');
  if (!input) throw new Error('manuscript file input not found');
  fireEvent.change(input, { target: { files: [new File([text], name, { type: 'text/plain' })] } });
}

describe('panel empty-chapter skip', () => {
  afterEach(() => cleanup());

  it('imports a txt with a blank middle chapter, skipping it', async () => {
    const { container } = renderPanel();
    await uploadTxt(container, '# One\n\nFirst text.\n\n# Two\n\n# Three\n\nThird text.', 'book.txt');
    const replace = await screen.findByRole('button', { name: 'Replace' }, { timeout: 5000 });
    fireEvent.click(replace);
    await waitFor(() => {
      expect(probe!.state.chapters.map((c: any) => c.title)).toEqual(['One', 'Three']);
    });
    expect(probe!.state.rawText).not.toContain('# Two');
  });

  it('refuses an all-empty txt and changes nothing', async () => {
    const { container } = renderPanel();
    await uploadTxt(container, '# One\n\n# Two\n\n', 'empty.txt');
    await screen.findByText(/Every chapter in this file is empty/, {}, { timeout: 5000 });
    expect(screen.queryByRole('button', { name: 'Replace' })).toBeNull();
    expect(probe!.state.chapters.map((c: any) => c.title)).toEqual(['Chapter One']);
    expect(probe!.state.rawText).toBe(RAW_A);
  });
});

import { commitScrivenerProjection } from '../dovepress/parsers/scrivenerParser';
import { dropEmptyChapters as dropEmpty } from '../dovepress/chapterDetector';

describe('commit-time emptying (fix round)', () => {
  it('an image-only chapter emptied by a failed upload is skipped by the final filter', async () => {
    const project = await flatProject([
      { uuid: 'D1', title: 'Chapter 1', body: 'Real text.' },
      { uuid: 'D2', title: 'Plate', body: '{\\pict\\pngblip 89504e470d0a1a0a}' },
    ]);
    const projection = buildScrivenerProjection(project, 'B', { includeExcluded: false, includeMatter: true });
    expect(projection.chapterCount).toBe(2);
    // Upload fails at commit: the token line is stripped, emptying the chapter.
    uploadMock.mockRejectedValueOnce(new Error('store unavailable'));
    const committed = await commitScrivenerProjection(projection);
    const plate = committed.chapters.find((c) => c.title === 'Plate');
    expect(plate?.content.trim()).toBe('');
    expect(committed.warnings.some((w) => w.includes('could not be imported'))).toBe(true);
    // The panel's final filter (finishImport) drops it with one skip warning.
    const result = dropEmpty(committed.chapters, committed.parts);
    expect(result.chapters.map((c) => c.title)).toEqual(['Chapter 1']);
    expect(result.skipped).toBe(1);
  });

  it('an empty matter document is skipped like any other', async () => {
    const project = await flatProject([
      { uuid: 'D1', title: 'Chapter 1', body: 'Real text.' },
      { uuid: 'D2', title: 'References', body: '' },
    ]);
    const projection = buildScrivenerProjection(project, 'B', { includeExcluded: false, includeMatter: true });
    expect(projection.chapters.map((c) => c.title)).toEqual(['Chapter 1']);
    expect(projection.skippedEmpty).toBe(1);
    expect(projection.warnings.filter((w) => w.includes('empty chapter'))).toEqual([
      '1 empty chapter was skipped.',
    ]);
  });
});

describe('subtitle/epigraph chapters are not empty (fix round)', () => {
  it('keeps a chapter whose only text is its subtitle', () => {
    const withSubtitle = { ...chapter('a', ''), subtitle: 'Appearance' };
    const result = dropEmptyChapters([withSubtitle, chapter('b', '')], []);
    expect(ids(result.chapters)).toEqual(['a']);
    expect(result.skipped).toBe(1);
  });

  it('keeps a chapter whose only text is its epigraph', () => {
    const withEpigraph = { ...chapter('a', '  '), epigraph: 'A quotation.' };
    const result = dropEmptyChapters([withEpigraph], []);
    expect(result.skipped).toBe(0);
  });
});
