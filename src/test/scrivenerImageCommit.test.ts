import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseScrivenerRtf, type ScrivenerRtfContext } from '../dovepress/parsers/rtfParser';
import { commitScrivenerProjection } from '../dovepress/parsers/scrivenerParser';

const uploadMock = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ imageId: 'img-1' })));
vi.mock('../dovepress/imageUpload', () => ({ uploadImageFile: uploadMock }));

type Projection = Parameters<typeof commitScrivenerProjection>[0];
type DocResult = ReturnType<typeof parseScrivenerRtf>;

const PNG = String.raw`{\pict\pngblip 89504e470d0a1a0a}`;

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

// One chapter per parsed document, images merged in document order (as finalizeProjection does).
const projectionOf = (docs: DocResult[]): Projection =>
  ({
    chapters: docs.map((d, i) => ({ id: `ch-${i + 1}`, title: `Chapter ${i + 1}`, content: d.markdown })),
    parts: [],
    pendingImages: docs.flatMap((d) => d.pendingImages),
    warnings: [],
  }) as unknown as Projection;

const tokenIds = (content: string): string[] =>
  content
    .split('\n')
    .map((line) => /^!\[Image\]\(image:([A-Za-z0-9_-]+)\)$/.exec(line.trim())?.[1])
    .filter((id): id is string => id !== undefined);

const twelveImageDoc = String.raw`{\rtf1\ansi ${Array.from(
  { length: 12 },
  (_, i) => String.raw`Para ${i + 1}.\par ${PNG}\par`,
).join(' ')}}`;

describe('commitScrivenerProjection image tokens', () => {
  beforeEach(() => {
    uploadMock.mockReset();
    // Ids keyed by call order: the Nth upload call returns img-N.
    uploadMock.mockImplementation(async () => ({ imageId: `img-${uploadMock.mock.calls.length}` }));
  });

  it('gives each document its own image when two documents each hold one image', async () => {
    const counter = { next: 0 };
    const one = parseDoc(String.raw`{\rtf1\ansi First doc.\par ${PNG}\par End one.\par}`, counter);
    const two = parseDoc(String.raw`{\rtf1\ansi Second doc.\par ${PNG}\par End two.\par}`, counter);
    expect(one.pendingImages[0]!.placeholderId).not.toBe(two.pendingImages[0]!.placeholderId);

    const result = await commitScrivenerProjection(projectionOf([one, two]));

    expect(uploadMock).toHaveBeenCalledTimes(2);
    expect(tokenIds(result.chapters[0]!.content)).toEqual(['img-1']);
    expect(tokenIds(result.chapters[1]!.content)).toEqual(['img-2']);
    expect(result.markdown).not.toContain('pending-');
  });

  it('replaces 12 images in one document by whole token, without prefix corruption', async () => {
    // A suffix makes the old prefix bug visible: pending-1 inside pending-10 would yield img-1-ok0.
    uploadMock.mockImplementation(async () => ({ imageId: `img-${uploadMock.mock.calls.length}-ok` }));
    const doc = parseDoc(twelveImageDoc, { next: 0 });
    expect(doc.pendingImages).toHaveLength(12);

    const result = await commitScrivenerProjection(projectionOf([doc]));
    const content = result.chapters[0]!.content;

    expect(tokenIds(content)).toEqual(Array.from({ length: 12 }, (_, i) => `img-${i + 1}-ok`));
    expect(content).not.toMatch(/image:img-\d+-ok\d/);
    expect(content).not.toContain('pending-');
    for (let i = 1; i <= 12; i++) expect(content).toContain(`Para ${i}.`);
  });

  it('removes only the failed image token and names the failed file', async () => {
    uploadMock.mockImplementation(async () => ({ imageId: `img-${uploadMock.mock.calls.length}-ok` }));
    // Fail the first upload: its id (pending-1) is a prefix of pending-10..12, which the old
    // line.includes() filter also deleted.
    uploadMock.mockRejectedValueOnce(new Error('network down'));
    const doc = parseDoc(twelveImageDoc, { next: 0 });

    const result = await commitScrivenerProjection(projectionOf([doc]));
    const content = result.chapters[0]!.content;

    expect(tokenIds(content)).toEqual(Array.from({ length: 11 }, (_, i) => `img-${i + 2}-ok`));
    expect(content).not.toContain('pending-');
    for (let i = 1; i <= 12; i++) expect(content).toContain(`Para ${i}.`);
    const failed = result.warnings.filter((w) => w.includes('could not be imported'));
    expect(failed).toHaveLength(1);
    expect(failed[0]).toContain('scrivener-image-1.png');
  });
});
