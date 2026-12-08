import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { parseDocx, parseZipImport } from '../dovepress/chapterDetector';
import { ERR_KINDLE_CREATE_NO_TEXT } from '../dovepress/errors';
import { parseInlineImageToken } from '../dovepress/markdownInline';
import {
  buildDocx,
  buildKindleCreateProjectZip,
  buildScrivener1ProjectZip,
  DOCX_MIME,
  KINDLE_BODY,
  zipToFile,
} from './fixtures/importFixtures';

const uploadMock = vi.hoisted(() => vi.fn(async () => ({ imageId: 'img-1' })));
vi.mock('../dovepress/imageUpload', () => ({
  ACCEPTED_IMAGE_MIME: new Set(['image/jpeg', 'image/png', 'image/webp']),
  uploadImageFile: uploadMock,
}));

describe('DOCX image alt text (F23)', () => {
  it('collapses a newline in alt text so the image token stays on one line', async () => {
    const docx = await buildDocx({ paragraphs: ['Text before the picture.'], imageAltText: 'first line\nsecond line' });
    const markdown = await parseDocx(new File([docx], 'book.docx', { type: DOCX_MIME }), {
      extractImages: true,
      warnings: [],
    });
    const token = markdown.match(/!\[[^\]]*\]\(image:[^)]*\)/)?.[0] ?? '';
    expect(token).toMatch(/^!\[first line second line\]\(image:[^)\s]+\)$/);
    expect(parseInlineImageToken(token)).toBeTruthy();
  });
});

describe('Kindle Create guidance text (Decision 1)', () => {
  it('ERR_KINDLE_CREATE_NO_TEXT points to the newest Word file, not EPUB', () => {
    const err = ERR_KINDLE_CREATE_NO_TEXT();
    expect(err.remediation).toContain('newest Word (.docx)');
    expect(err.remediation).not.toMatch(/EPUB/i);
    expect(err.message).not.toMatch(/EPUB/i);
  });
});

describe('Scrivener 1 routing (Decision 3)', () => {
  it('routes a project with binder.scrivproj to the unsupported-version error', async () => {
    const file = await zipToFile(buildScrivener1ProjectZip(), 'MyBook.zip');
    await expect(parseZipImport(file, '.zip')).rejects.toMatchObject({ code: 'IMPORT_SCRIVENER_OLD_FORMAT' });
  });

  it('still rejects a zip with no manuscript as invalid format', async () => {
    const zip = new JSZip();
    zip.file('notes/ideas.txt', 'Plot ideas for the sequel.');
    zip.file('photos/harbor.txt', 'Caption list for the cover shoot.');
    const file = await zipToFile(zip, 'Notes.zip');
    await expect(parseZipImport(file, '.zip')).rejects.toMatchObject({ code: 'ERR_IMPORT_INVALID_FORMAT' });
  });
});

describe('Kindle Create book file depth (Decision 4)', () => {
  it('imports a project folder nested three folders deep, with the Tier 1 warning', async () => {
    const file = await zipToFile(await buildKindleCreateProjectZip('a/b/c/'), 'MyBook.zip');
    const result = await parseZipImport(file, '.zip');
    expect(result.format).toBe('KindleCreate');
    expect(result.markdown).toContain(KINDLE_BODY);
    expect(result.warnings[0]).toContain('newest Word');
    expect(result.warnings.join('\n')).not.toMatch(/EPUB/);
  });

  it('does not route a project folder four folders deep as Kindle Create', async () => {
    const file = await zipToFile(await buildKindleCreateProjectZip('a/b/c/d/'), 'MyBook.zip');
    await expect(parseZipImport(file, '.zip')).rejects.toMatchObject({ code: 'ERR_IMPORT_INVALID_FORMAT' });
  });
});
