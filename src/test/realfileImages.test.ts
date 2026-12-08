import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vitest, beforeEach } from 'vitest';
import JSZip from 'jszip';
import {
  parseScrivenerProject,
  buildScrivenerProjection,
  commitScrivenerProjection,
} from '../dovepress/parsers/scrivenerParser';

// Round 27 D4: {$SCRImageLink[...]=target} placeholders. Fixtures are real
// extracts (see src/test/fixtures/realfile/README.md).

const uploadHoist = vitest.hoisted(() => ({
  mock: vitest.fn(async (..._args: unknown[]) => ({ imageId: 'unset' })),
}));
vitest.mock('../dovepress/imageUpload', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../dovepress/imageUpload')>();
  return { ...actual, uploadImageFile: uploadHoist.mock };
});

const FIXTURE_DIR = 'src/test/fixtures/realfile';
const fixture = (name: string) => readFileSync(join(process.cwd(), FIXTURE_DIR, name));

const DOC = 'B4000000-0000-4000-8000-000000000001';
const IMAGE_UUID = 'DE915325-6B87-4F2B-B439-7FF72F739B0C';
const OPTS = { includeExcluded: false, includeMatter: true };

async function projectWith(rtf: Uint8Array | string, extra: Record<string, Uint8Array> = {}) {
  const zip = new JSZip();
  zip.file(
    'Test.scriv/Test.scrivx',
    `<?xml version="1.0" encoding="UTF-8"?><ScrivenerProject Version="2.0" Creator="SCRWIN-3.1.6"><Binder><BinderItem UUID="DRAFT" Type="DraftFolder"><Title>Manuscript</Title><Children><BinderItem UUID="${DOC}" Type="Text"><Title>Chapter One</Title></BinderItem></Children></BinderItem></Binder></ScrivenerProject>`,
  );
  zip.file(`Test.scriv/Files/Data/${DOC}/content.rtf`, rtf);
  for (const [path, bytes] of Object.entries(extra)) zip.file(`Test.scriv/${path}`, bytes);
  return parseScrivenerProject(zip, 'Test.scriv.zip');
}

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const TINY_PNG_HEX = TINY_PNG.toString('hex');

describe('Round 27 D4: SCRImageLink linked images', () => {
  beforeEach(() => {
    uploadHoist.mock.mockReset();
    let calls = 0;
    uploadHoist.mock.mockImplementation(async () => {
      calls += 1;
      return { imageId: `img-${calls}` };
    });
  });

  it('imports a $PROJECT image from the bundle (real Mac extract)', async () => {
    const png = fixture('workflow-image.png');
    const project = await projectWith(new Uint8Array(fixture('workflow-image.rtf')), {
      [`Files/Data/${IMAGE_UUID}/content.png`]: new Uint8Array(png),
    });
    const projection = buildScrivenerProjection(project, 'C', OPTS);

    const content = projection.chapters.map((c) => c.content).join('\n');
    expect(content).toContain('![Image](image:pending-');
    expect(content).not.toContain('SCRImageLink');
    expect(projection.pendingImages).toHaveLength(1);
    expect(projection.pendingImages[0]!.mimeType).toBe('image/png');
    expect(projection.pendingImages[0]!.bytes.byteLength).toBe(png.byteLength);

    const committed = await commitScrivenerProjection(projection);
    expect(uploadHoist.mock).toHaveBeenCalledTimes(1);
    expect(committed.markdown).toContain('image:img-1');
    expect(committed.markdown).not.toContain('SCRImageLink');
  });

  it('drops external image references and warns (real Windows extract)', async () => {
    const project = await projectWith(new Uint8Array(fixture('manual-external-image.rtf')));
    const projection = buildScrivenerProjection(project, 'C', OPTS);

    const content = projection.chapters.map((c) => c.content).join('\n');
    expect(content).not.toContain('SCRImageLink');
    expect(projection.pendingImages).toHaveLength(0);
    expect(projection.warnings).toContain('1 image referenced outside the project could not be imported.');
    // The caption line survives (lifted to the chapter subtitle by the round-trip).
    const chapter = projection.chapters[0]!;
    expect(`${chapter.content} ${chapter.subtitle ?? ''} ${chapter.epigraph ?? ''}`).toContain('Appearance');
  });

  it('removes a $PROJECT placeholder whose bytes are missing, keeping text', async () => {
    const rtf = `{\\rtf1\\ansi\\deff0 Before \\{$SCRImageLink[w:10;h:10]=$PROJECT://${IMAGE_UUID}.png\\} after.\\par}`;
    const project = await projectWith(rtf);
    const projection = buildScrivenerProjection(project, 'C', OPTS);

    const content = projection.chapters.map((c) => c.content).join('\n');
    expect(content).not.toContain('SCRImageLink');
    expect(content).toContain('Before');
    expect(content).toContain('after.');
    expect(projection.pendingImages).toHaveLength(0);
    // A $PROJECT reference with missing bytes is "skipped", not "outside the project".
    expect(projection.warnings).toContain('1 image could not be imported and was skipped.');
  });

  it('counts an unsupported bundle format (tiff) as skipped', async () => {
    const rtf = `{\\rtf1\\ansi\\deff0 Before \\{$SCRImageLink=$PROJECT://${IMAGE_UUID}.tiff\\} after.\\par}`;
    const project = await projectWith(rtf, {
      [`Files/Data/${IMAGE_UUID}/content.tiff`]: new Uint8Array([0x49, 0x49, 0x2a, 0x00]),
    });
    const projection = buildScrivenerProjection(project, 'C', OPTS);
    expect(projection.pendingImages).toHaveLength(0);
    expect(projection.warnings).toContain('1 image could not be imported and was skipped.');
  });

  it('an unclosed placeholder mention stays literal text', async () => {
    const rtf =
      '{\\rtf1\\ansi\\deff0 The placeholder looks like \\{$SCRImageLink and then text follows.\\par ' +
      `A real one: \\{$SCRImageLink=$PROJECT://${IMAGE_UUID}.png\\} end.\\par}`;
    const project = await projectWith(rtf, {
      [`Files/Data/${IMAGE_UUID}/content.png`]: new Uint8Array(TINY_PNG),
    });
    const projection = buildScrivenerProjection(project, 'C', OPTS);
    const content = projection.chapters.map((c) => c.content).join('\n');
    expect(content).toContain('and then text follows.');
    expect(projection.pendingImages).toHaveLength(1);
  });

  it('a placeholder inside a table row goes inline, not block', async () => {
    const rtf =
      `{\\rtf1\\ansi\\deff0 Before.\\par\\trowd\\cellx1000\\cellx2000 Fig \\{$SCRImageLink=$PROJECT://${IMAGE_UUID}.png\\}\\cell caption\\cell\\row After.\\par}`;
    const project = await projectWith(rtf, {
      [`Files/Data/${IMAGE_UUID}/content.png`]: new Uint8Array(TINY_PNG),
    });
    const projection = buildScrivenerProjection(project, 'C', OPTS);
    const content = projection.chapters.map((c) => c.content).join('\n');
    expect(projection.pendingImages).toHaveLength(1);
    expect(content).toContain('![Image](image:pending-');
    expect(content).toContain('caption');
  });

  it('allocates distinct ids for embedded and linked images in one document', async () => {
    const rtf =
      `{\\rtf1\\ansi\\deff0 One {\\pict\\pngblip\\picw1\\pich1 ${TINY_PNG_HEX}} two ` +
      `\\{$SCRImageLink[w:1;h:1]=$PROJECT://${IMAGE_UUID}.png\\} three.\\par}`;
    const project = await projectWith(rtf, {
      [`Files/Data/${IMAGE_UUID}/content.png`]: new Uint8Array(TINY_PNG),
    });
    const projection = buildScrivenerProjection(project, 'C', OPTS);

    expect(projection.pendingImages).toHaveLength(2);
    const ids = projection.pendingImages.map((p) => p.placeholderId);
    expect(new Set(ids).size).toBe(2);
    const content = projection.chapters.map((c) => c.content).join('\n');
    for (const id of ids) expect(content).toContain(`![Image](image:${id})`);
    expect(content).not.toContain('SCRImageLink');
  });

  it('strips placeholders from footnote text and counts them', async () => {
    const rtf =
      `{\\rtf1\\ansi\\deff0 Body \\{\\\\Scrv_fn=Note \\{$SCRImageLink[w:1;h:1]=/gfx/x.png\\} end.\\\\end_Scrv_fn\\} tail.\\par}`;
    const project = await projectWith(rtf);
    const projection = buildScrivenerProjection(project, 'C', OPTS);

    const content = projection.chapters.map((c) => c.content).join('\n');
    expect(content).not.toContain('SCRImageLink');
    expect(content).toContain('Note');
    expect(projection.warnings).toContain('1 image referenced outside the project could not be imported.');
  });
});
