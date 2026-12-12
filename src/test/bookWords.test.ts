import { beforeEach, describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import {
  countBookWords,
  countChapterWords,
  countTextWords,
  type WordCountChapter,
} from '../dovepress/bookWords';
import { parseScrivenerRtf, type ScrivenerRtfContext } from '../dovepress/parsers/rtfParser';
import {
  parseScrivenerProject,
  buildScrivenerProjection,
  commitScrivenerProjection,
} from '../dovepress/parsers/scrivenerParser';
import { detectChapters } from '../dovepress/chapterDetector';
import { serializeChaptersToMarkdown } from '../dovepress/chapterFormat';

// Uploader spy (scrivenerImport.test.ts pattern): keep the rest of the module real.
const uploadMock = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ imageId: 'unset' })));
vi.mock('../dovepress/imageUpload', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../dovepress/imageUpload')>();
  return { ...actual, uploadImageFile: uploadMock };
});

beforeEach(() => {
  uploadMock.mockReset();
  // The Nth upload call returns img-N.
  uploadMock.mockImplementation(async () => ({ imageId: `img-${uploadMock.mock.calls.length}` }));
});

const failUploads = () =>
  uploadMock.mockImplementation(async () => {
    throw new Error('upload failed');
  });

type Projection = Parameters<typeof commitScrivenerProjection>[0];
type DocResult = ReturnType<typeof parseScrivenerRtf>;

const PNG = String.raw`{\pict\pngblip 89504e470d0a1a0a}`;
const PROJECTION_OPTS = { includeExcluded: false, includeMatter: false };

const buf = (s: string): ArrayBuffer => new TextEncoder().encode(s).buffer as ArrayBuffer;

const parseDoc = (rtf: string, counter: { next: number }): DocResult => {
  const ctx: ScrivenerRtfContext = {
    projectTitle: 'Project',
    authorName: 'Author',
    resolveStyle: () => 'plain',
    comments: new Map(),
    imageCounter: counter,
  };
  return parseScrivenerRtf(buf(rtf), ctx);
};

// ---------------------------------------------------------------------------
// 1. Hand-counted fixture
// ---------------------------------------------------------------------------

const EPIGRAPH = 'Not all who wander are lost.';

// A. Titled chapter with subtitle and epigraph fields.
//    title "The Long Road" = 3
//    subtitle "A Beginning" = 2
//    epigraph "Not all who wander are lost." = 6
//    content "She walked out at dawn." = 5
//    total 3 + 2 + 6 + 5 = 16
const chapterA: WordCountChapter = {
  title: 'The Long Road',
  subtitle: 'A Beginning',
  epigraph: EPIGRAPH,
  content: 'She walked out at dawn.',
};

// B. Epigraph written as a "> " line inside content.
//    title "Second" = 1
//    "> Not all who wander are lost." = 6 (">" excluded)
//    "" = 0
//    "Body text here." = 3
//    total 1 + 6 + 0 + 3 = 10
const chapterB: WordCountChapter = {
  title: 'Second',
  content: `> ${EPIGRAPH}\n\nBody text here.`,
};

// C. Footnotes block.
//    title "Notes" = 1
//    "A claim needs support.[1]" = 4
//    "> Footnotes" = 0 (label)
//    "> 1. First source, page 12." = 4 ("1." stripped, ">" excluded, "12." counted)
//    "> 2. Second source." = 2
//    total 1 + 4 + 0 + 4 + 2 = 11
const chapterC: WordCountChapter = {
  title: 'Notes',
  content:
    'A claim needs support.[1]\n\n> Footnotes\n> 1. First source, page 12.\n> 2. Second source.',
};

// D. Images and a scene break.
//    title "Pictures" = 1
//    image alone on a line, with caption and attributes = 0
//    "Before <image> after the picture." = 4 (alt text excluded)
//    "* * *" = 0
//    "Next scene begins." = 3
//    total 1 + 0 + 4 + 0 + 3 = 8
const chapterD: WordCountChapter = {
  title: 'Pictures',
  content:
    '![A view of the harbour](image:img-9 "Harbour at dusk"){width=50%}\n' +
    'Before ![alt words here](image:img-10) after the picture.\n\n' +
    '* * *\n\n' +
    'Next scene begins.',
};

// E. Fenced code block with a language tag.
//    title "Code" = 1
//    "Run this:" = 2
//    "```typescript" = 0 (fence line)
//    "const total = 3;" = 3 ("=" excluded)
//    "```" = 0
//    "Done." = 1
//    total 1 + 2 + 0 + 3 + 0 + 1 = 7
const chapterE: WordCountChapter = {
  title: 'Code',
  content: 'Run this:\n\n```typescript\nconst total = 3;\n```\n\nDone.',
};

// F. Link, ordered list, escaped heading, em dashes.
//    title "Mixed" = 1
//    "Read [the full guide](https://example.com/guide-2024) today." = 5 (URL excluded)
//    "1. Pack light" = 2
//    "2) Leave early" = 2
//    "\# not a heading" = 3 ("\#" excluded)
//    "Wait — then go." = 3 (inline dash excluded)
//    "—" = 0
//    total 1 + 5 + 2 + 2 + 3 + 3 + 0 = 16
const chapterF: WordCountChapter = {
  title: 'Mixed',
  content:
    'Read [the full guide](https://example.com/guide-2024) today.\n\n' +
    '1. Pack light\n2) Leave early\n\n' +
    '\\# not a heading\n\n' +
    'Wait — then go.\n\n' +
    '—',
};

// G. Empty chapter = 0.
const chapterG: WordCountChapter = { content: '' };

// H. Only markdown syntax = 0.
const chapterH: WordCountChapter = {
  content: '#\n>\n* * *\n---\n***\n- \n```\n```\n— –\n**  **',
};

// Book: 16 + 10 + 11 + 8 + 7 + 16 + 0 + 0 = 68
const FIXTURE: Array<{ name: string; chapter: WordCountChapter; expected: number }> = [
  { name: 'A titled + subtitle + epigraph field', chapter: chapterA, expected: 16 },
  { name: 'B epigraph as "> " line', chapter: chapterB, expected: 10 },
  { name: 'C footnotes', chapter: chapterC, expected: 11 },
  { name: 'D images + scene break', chapter: chapterD, expected: 8 },
  { name: 'E fenced block', chapter: chapterE, expected: 7 },
  { name: 'F link, list, escape, dashes', chapter: chapterF, expected: 16 },
  { name: 'G empty', chapter: chapterG, expected: 0 },
  { name: 'H markdown only', chapter: chapterH, expected: 0 },
];

describe('bookWords: hand-counted fixture', () => {
  it('counts each chapter to the hand count', () => {
    expect(FIXTURE.map((f) => [f.name, countChapterWords(f.chapter)])).toEqual(
      FIXTURE.map((f) => [f.name, f.expected]),
    );
  });

  it('counts the whole book to 68', () => {
    expect(countBookWords(FIXTURE.map((f) => f.chapter))).toBe(68);
  });

  it('counts title, subtitle, epigraph and content fields', () => {
    expect(countTextWords(chapterA.title)).toBe(3);
    expect(countTextWords(chapterA.subtitle)).toBe(2);
    expect(countTextWords(chapterA.epigraph)).toBe(6);
    expect(countTextWords(chapterA.content)).toBe(5);
  });

  it('counts an epigraph "> " line the same as the epigraph field', () => {
    expect(countTextWords(`> ${EPIGRAPH}`)).toBe(countTextWords(EPIGRAPH));
    expect(countTextWords(`> ${EPIGRAPH}`)).toBe(6);
  });

  it('excludes the footnotes label and footnote numbers, counts entries', () => {
    expect(countTextWords('> Footnotes')).toBe(0);
    expect(countTextWords('> 1. First source, page 12.')).toBe(4);
    expect(countTextWords('> 2. Second source.')).toBe(2);
  });

  it('excludes image markdown including alt and caption', () => {
    expect(countTextWords('![A view of the harbour](image:img-9 "Harbour at dusk"){width=50%}')).toBe(0);
    expect(countTextWords('Before ![alt words here](image:img-10) after the picture.')).toBe(4);
  });

  it('excludes scene breaks, fence lines, list numbers, escapes and dashes', () => {
    expect(countTextWords('* * *')).toBe(0);
    expect(countTextWords('```typescript')).toBe(0);
    expect(countTextWords('~~~')).toBe(0);
    expect(countTextWords('```typescript\nconst total = 3;\n```')).toBe(3);
    expect(countTextWords('1. Pack light')).toBe(2);
    expect(countTextWords('2) Leave early')).toBe(2);
    expect(countTextWords('\\# not a heading')).toBe(3);
    expect(countTextWords('—')).toBe(0);
    expect(countTextWords('Wait — then go.')).toBe(3);
  });

  it('counts link text but not the link target', () => {
    expect(countTextWords('Read [the full guide](https://example.com/guide-2024) today.')).toBe(5);
  });
});

// ---------------------------------------------------------------------------
// 2. Empty and whitespace-only input
// ---------------------------------------------------------------------------

describe('bookWords: empty input', () => {
  it('returns 0 for empty, whitespace-only and undefined text', () => {
    // Regression: ''.split(/\s+/) yields [''], which a naive count reported as 1.
    expect(countTextWords('')).toBe(0);
    expect(countTextWords('   ')).toBe(0);
    expect(countTextWords('\t \n \r\n ')).toBe(0);
    expect(countTextWords(undefined)).toBe(0);
    expect(countChapterWords({})).toBe(0);
    expect(countBookWords([])).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 3. Cross-path equality on a synthetic Scrivener project
// ---------------------------------------------------------------------------

const rtf = (body: string): string => String.raw`{\rtf1\ansi ` + body + '}';

const WORDS_XML =
  '<?xml version="1.0" encoding="UTF-8"?><ScrivenerProject Version="1.0"><Binder>' +
  '<BinderItem ID="1" Type="DraftFolder"><Title>Manuscript</Title><Children>' +
  '<BinderItem ID="7" Type="Text"><Title>Harbour Chapter</Title></BinderItem>' +
  '<BinderItem ID="8" Type="Text"><Title>Quiet Chapter</Title></BinderItem>' +
  '</Children></BinderItem>' +
  '<BinderItem ID="2" Type="ResearchFolder"><Title>Research</Title></BinderItem>' +
  '<BinderItem ID="3" Type="TrashFolder"><Title>Trash</Title></BinderItem>' +
  '</Binder></ScrivenerProject>';

// Doc 7: "Harbour Chapter" 2 + "Opening line here." 3 + image line 0
//        + "Before <image> after the picture." 4 + "* * *" 0 + "Closing words." 2 = 11
// Doc 8: "Quiet Chapter" 2 + "Second chapter text." 3 + "Plain ending." 2 = 7
// Book: 11 + 7 = 18
const SYNTHETIC_TOTAL = 18;

async function wordsZip(): Promise<JSZip> {
  const zip = new JSZip();
  zip.file('Words.scriv/Words.scrivx', WORDS_XML);
  zip.file(
    'Words.scriv/Files/Docs/7.rtf',
    rtf(
      String.raw`Opening line here.\par ${PNG}\par Before ${PNG} after the picture.\par * * *\par Closing words.\par`,
    ),
  );
  zip.file('Words.scriv/Files/Docs/8.rtf', rtf(String.raw`Second chapter text.\par Plain ending.\par`));
  return zip;
}

async function loadProject() {
  return await parseScrivenerProject(await wordsZip(), 'words.scriv.zip');
}

describe('bookWords: cross-path equality (Scrivener)', () => {
  it('projection totals and outline rows use the canonical count', async () => {
    const project = await loadProject();
    const projection = buildScrivenerProjection(project, 'B', PROJECTION_OPTS);

    expect(projection.pendingImages).toHaveLength(2);
    expect(countBookWords(projection.chapters)).toBe(SYNTHETIC_TOTAL);
    expect(projection.totalWords).toBe(countBookWords(projection.chapters));

    const rowCounts = projection.outline.map((row) => row.wordCount);
    expect(rowCounts).toEqual(projection.chapters.map((chapter) => countChapterWords(chapter)));
    expect(rowCounts.reduce((sum, n) => sum + n, 0)).toBe(projection.totalWords);
  });

  it('projection, successful commit, failed commit and markdown round trip all count the same', async () => {
    const project = await loadProject();
    const projection = buildScrivenerProjection(project, 'B', PROJECTION_OPTS);
    const projected = countBookWords(projection.chapters);

    // Fresh projections per commit so one commit cannot affect the next.
    const ok = await commitScrivenerProjection(buildScrivenerProjection(project, 'B', PROJECTION_OPTS));
    expect(uploadMock).toHaveBeenCalledTimes(2);
    expect(ok.markdown).not.toContain('pending-');

    failUploads();
    const failed = await commitScrivenerProjection(buildScrivenerProjection(project, 'B', PROJECTION_OPTS));
    expect(failed.chapters[0]!.content).toMatch(/Before[\s\S]*after the picture\./);

    const roundTrip = detectChapters(serializeChaptersToMarkdown(ok.chapters));

    expect({
      projected,
      committedOk: countBookWords(ok.chapters),
      committedFailed: countBookWords(failed.chapters),
      roundTrip: countBookWords(roundTrip),
    }).toEqual({
      projected: SYNTHETIC_TOTAL,
      committedOk: SYNTHETIC_TOTAL,
      committedFailed: SYNTHETIC_TOTAL,
      roundTrip: SYNTHETIC_TOTAL,
    });
  });
});

// ---------------------------------------------------------------------------
// 4. Failed image upload keeps the text on the image line
// ---------------------------------------------------------------------------

describe('bookWords: failed image upload', () => {
  it('keeps the text around a failed inline image and leaves the count unchanged', async () => {
    // Take a real pending-image entry from the RTF parser, then place its token inline.
    const doc = parseDoc(String.raw`{\rtf1\ansi Before ${PNG} after\par}`, { next: 0 });
    const pending = doc.pendingImages[0]!;
    expect(pending.placeholderId).toBe('pending-1');

    const content = `Before ![x](image:${pending.placeholderId}) after`;
    const projection = {
      chapters: [{ id: 'ch-1', title: 'Chapter 1', content }],
      parts: [],
      pendingImages: [pending],
      warnings: [],
    } as unknown as Projection;

    // "Chapter 1" 2 + "Before <image> after" 2 = 4
    const before = countChapterWords({ title: 'Chapter 1', content });
    expect(before).toBe(4);

    failUploads();
    const committed = await commitScrivenerProjection(projection);

    expect(uploadMock).toHaveBeenCalledTimes(1);
    // Regression: the old commit dropped the whole line when the upload failed.
    expect(committed.chapters[0]!.content).toMatch(/Before[\s\S]*after/);
    expect(countChapterWords(committed.chapters[0]!)).toBe(before);
  });
});
