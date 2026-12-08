import { describe, it, expect, vi, beforeEach } from 'vitest';

const uploadMock = vi.hoisted(() => vi.fn());
vi.mock('../dovepress/imageUpload', () => ({
  ACCEPTED_IMAGE_MIME: new Set(['image/jpeg', 'image/png', 'image/webp']),
  uploadImageFile: uploadMock,
}));

describe('Kindle Create image extraction', () => {
  type ImageFormat = 'png' | 'gif' | 'jpg';
  type Parsed = Awaited<ReturnType<typeof parseManuscriptFile>>;

  const IMAGE_BYTES: Record<ImageFormat, Uint8Array> = {
    png: new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
      0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
      0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
      0x42, 0x60, 0x82,
    ]),
    gif: new Uint8Array([
      0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00, 0x00, 0x00, 0x00,
      0xff, 0xff, 0xff, 0x21, 0xf9, 0x04, 0x01, 0x00, 0x00, 0x00, 0x00, 0x2c, 0x00, 0x00, 0x00, 0x00,
      0x01, 0x00, 0x01, 0x00, 0x00, 0x02, 0x02, 0x44, 0x01, 0x00, 0x3b,
    ]),
    // 'jpg' declares ContentType image/jpg (non-standard) via the format template.
    jpg: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]),
  };

  const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

  // Image N uses relationship rId(N+4) and media/imageN.<format>, so the first image is rId5.
  function imageParagraph(index: number, format: ImageFormat): string {
    const rId = `rId${index + 4}`;
    const fileName = `image${index}.${format}`;
    return (
      '<w:p><w:r><w:drawing>' +
      '<wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0">' +
      '<wp:extent cx="9525" cy="9525"/>' +
      `<wp:docPr id="${index}" name="Picture ${index}" descr="A red square"/>` +
      '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
      '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
      '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
      `<pic:nvPicPr><pic:cNvPr id="0" name="${fileName}" descr="A red square"/><pic:cNvPicPr/></pic:nvPicPr>` +
      `<pic:blipFill><a:blip r:embed="${rId}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
      '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="9525" cy="9525"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>' +
      '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>'
    );
  }

  async function docxWithImageBytes(format: ImageFormat, imageCount = 1): Promise<Uint8Array> {
    const wNs = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const pkgRelNs = 'http://schemas.openxmlformats.org/package/2006/relationships';
    const indexes = Array.from({ length: imageCount }, (_, i) => i + 1);

    const textParagraph = (text: string) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
    const body = [
      '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Chapter One</w:t></w:r></w:p>',
      textParagraph('Before the picture.'),
      ...indexes.map((i) => imageParagraph(i, format)),
      textParagraph('After the picture.'),
    ].join('');

    const zip = new JSZip();
    zip.file(
      '[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        `<Default Extension="${format}" ContentType="image/${format}"/>` +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
        '</Types>',
    );
    zip.file(
      '_rels/.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        `<Relationships xmlns="${pkgRelNs}">` +
        `<Relationship Id="rId1" Type="${OFFICE_REL}/officeDocument" Target="word/document.xml"/>` +
        '</Relationships>',
    );
    zip.file(
      'word/_rels/document.xml.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        `<Relationships xmlns="${pkgRelNs}">` +
        `<Relationship Id="rId1" Type="${OFFICE_REL}/styles" Target="styles.xml"/>` +
        indexes
          .map(
            (i) =>
              `<Relationship Id="rId${i + 4}" Type="${OFFICE_REL}/image" Target="media/image${i}.${format}"/>`,
          )
          .join('') +
        '</Relationships>',
    );
    zip.file(
      'word/styles.xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        `<w:styles xmlns:w="${wNs}">` +
        '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
        '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/></w:style>' +
        '</w:styles>',
    );
    zip.file(
      'word/document.xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        `<w:document xmlns:w="${wNs}"><w:body>${body}</w:body></w:document>`,
    );
    for (const i of indexes) {
      zip.file(`word/media/image${i}.${format}`, IMAGE_BYTES[format]);
    }
    return zip.generateAsync({ type: 'uint8array' });
  }

  async function kpfWithImages(format: ImageFormat, imageCount = 1): Promise<File> {
    return buildFile(
      {
        'book.kcb': KCB,
        'book.docx': await docxWithImageBytes(format, imageCount),
        'resources/book.kdf': KDF,
      },
      'book.kpf',
    );
  }

  // Search the serialized result so the assertions do not depend on field names for warnings.
  const warningsText = (parsed: Parsed) => JSON.stringify(parsed.warnings ?? []);

  beforeEach(() => {
    uploadMock.mockReset();
    let n = 0;
    uploadMock.mockImplementation(async () => ({ imageId: `img-${++n}` }));
  });

  it('keeps image tokens verbatim when typography cleaning is on', async () => {
    const parsed = await parseManuscriptFile(await kpfWithImages('png'), OPTS_CLEAN);
    const content = parsed.chapters![0]!.content;
    const token = content.match(/!\[.*\]\(image:[^)]+\)/)?.[0];

    expect(token).toBe('![A red square](image:img-1)');
    const { parseInlineImageToken } = await import('../dovepress/markdownInline');
    expect(parseInlineImageToken(token!)).toBeTruthy();
    expect(content).toContain('After the picture.');
  });

  it('imports a JPEG labelled image/jpg as image/jpeg', async () => {
    const parsed = await parseManuscriptFile(await kpfWithImages('jpg'), OPTS);

    expect(parsed.format).toBe('KindleCreate');
    expect(uploadMock).toHaveBeenCalledTimes(1);
    const uploaded = uploadMock.mock.calls[0]![0] as File;
    expect(uploaded.type).toBe('image/jpeg');
    expect(uploaded.name.endsWith('.jpg')).toBe(true);
    expect(parsed.chapters![0]!.content).toContain('image:img-1');
  });

  it('stores a PNG and replaces it with an image token on its own line', async () => {
    const parsed = await parseManuscriptFile(await kpfWithImages('png'), OPTS);

    expect(parsed.format).toBe('KindleCreate');
    expect(uploadMock).toHaveBeenCalledTimes(1);
    const uploaded = uploadMock.mock.calls[0]![0] as File;
    expect(uploaded.type).toBe('image/png');

    const content = parsed.chapters![0]!.content;
    expect(content).toContain('image:img-1');
    expect(content).toMatch(/!\[.*\]\(image:img-1\)/);
    expect(content).toContain('Before the picture.');
    expect(content).toContain('After the picture.');

    const tokenLine = content.split('\n').find((line) => line.includes('image:img-1'));
    expect(tokenLine).toBeDefined();
    expect(tokenLine!.trim().startsWith('![')).toBe(true);
  });

  it('skips a GIF with a warning and keeps the text', async () => {
    const parsed = await parseManuscriptFile(await kpfWithImages('gif'), OPTS);

    expect(uploadMock).not.toHaveBeenCalled();
    expect(warningsText(parsed)).toMatch(/could not be imported/);

    const content = parsed.chapters![0]!.content;
    expect(content).not.toContain('image:');
    expect(content).toContain('Before the picture.');
    expect(content).toContain('After the picture.');
  });

  it('keeps the import when image storage fails', async () => {
    uploadMock.mockRejectedValue(new Error('storage full'));

    const parsed = await parseManuscriptFile(await kpfWithImages('png'), OPTS);

    expect(warningsText(parsed)).toMatch(/could not be imported/);
    const content = parsed.chapters![0]!.content;
    expect(content).toContain('Before the picture.');
    expect(content).toContain('After the picture.');
    expect(content).not.toContain('image:');
  });

  it('gives two PNGs two tokens', async () => {
    const parsed = await parseManuscriptFile(await kpfWithImages('png', 2), OPTS);

    expect(uploadMock).toHaveBeenCalledTimes(2);
    const content = parsed.chapters![0]!.content;
    expect(content).toContain('image:img-1');
    expect(content).toContain('image:img-2');
  });

  it('leaves a plain DOCX with images on the DOCX path', async () => {
    const file = new File([new Uint8Array(await docxWithImageBytes('png'))], 'manuscript.docx', {
      type: DOCX_MIME,
    });

    const parsed = await parseManuscriptFile(file, OPTS);

    expect(parsed.format).toBe('DOCX');
    expect(uploadMock).not.toHaveBeenCalled();
    const serialized = JSON.stringify(parsed);
    expect(serialized).toContain('Before the picture.');
    expect(serialized).not.toContain('(image:img-1)');
  });
});
import JSZip from 'jszip';
import { parseManuscriptFile } from '../dovepress/chapterDetector';
import type { AppError } from '../dovepress/errors';

// ---------------------------------------------------------------------------
// Fixture helpers
// ---------------------------------------------------------------------------

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const OFFICE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

interface DocxParagraph {
  text: string;
  heading?: boolean;
}

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function documentXml(paragraphs: DocxParagraph[]): string {
  const body = paragraphs
    .map((p) => {
      const pPr = p.heading ? '<w:pPr><w:pStyle w:val="Heading1"/></w:pPr>' : '';
      return `<w:p>${pPr}<w:r><w:t>${escapeXml(p.text)}</w:t></w:r></w:p>`;
    })
    .join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W_NS}"><w:body>${body}</w:body></w:document>`;
}

async function docxBytes(paragraphs: DocxParagraph[]): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
      '</Types>',
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${REL_NS}"><Relationship Id="rId1" Type="${OFFICE_REL}/officeDocument" Target="word/document.xml"/></Relationships>`,
  );
  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${REL_NS}"><Relationship Id="rId1" Type="${OFFICE_REL}/styles" Target="styles.xml"/></Relationships>`,
  );
  zip.file(
    'word/styles.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="${W_NS}"><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style></w:styles>`,
  );
  zip.file('word/document.xml', documentXml(paragraphs));
  return zip.generateAsync({ type: 'uint8array' });
}

const STORY: DocxParagraph[] = [
  { text: 'Chapter One', heading: true },
  { text: 'It was a bright day.' },
];

const EMPTY_BODY: DocxParagraph[] = [{ text: '' }];

const KCB = '{"title":"My Book","version":1}';
const KDF = 'kdf-placeholder-content';

async function buildFile(
  entries: Record<string, string | Uint8Array>,
  name: string,
): Promise<File> {
  const zip = new JSZip();
  for (const [path, data] of Object.entries(entries)) {
    zip.file(path, data);
  }
  const blob = await zip.generateAsync({ type: 'blob' });
  return new File([blob], name, { type: 'application/octet-stream' });
}

async function catchError(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise;
  } catch (e) {
    return e as AppError;
  }
  throw new Error('expected rejection');
}

function expectAppError(err: AppError, code: string): void {
  expect(err.code).toBe(code);
  expect(err.title).toBeTruthy();
  expect(err.message).toBeTruthy();
  expect(err.remediation).toBeTruthy();
}

const OPTS = { autoCleanTypography: false };
const OPTS_CLEAN = { autoCleanTypography: true };

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Kindle Create import: successful routing', () => {
  it('imports a KPF that contains book.docx', async () => {
    const file = await buildFile(
      {
        'book.kcb': KCB,
        'book.docx': await docxBytes(STORY),
        'resources/book.kdf': KDF,
      },
      'MyBook.kpf',
    );

    const parsed = await parseManuscriptFile(file, OPTS);

    expect(parsed.format).toBe('KindleCreate');
    expect(parsed.markdown).toContain('bright day');
    expect(parsed.warnings[0]).toContain('Word document stored inside');
    expect(parsed.chapters?.length ?? 0).toBeGreaterThanOrEqual(1);
  });

  it('cleans typography in KPF Word text when cleaning is on', async () => {
    const { default: Zip } = await import('jszip');
    const zip = new Zip();
    zip.file('book.kcb', KCB);
    zip.file('resources/book.kdf', KDF);
    zip.file(
      'resources/book.docx',
      await docxBytes([
        { text: 'Chapter One', heading: true },
        { text: '"Wait," she said -- "don\'t go..."' },
      ]),
    );
    const blob = await zip.generateAsync({ type: 'blob' });
    const file = new File([blob], 'Typography.kpf', { type: 'application/octet-stream' });

    const parsed = await parseManuscriptFile(file, OPTS_CLEAN);
    const markdown = parsed.markdown ?? '';

    expect(markdown).toContain('“Wait,”');
    expect(markdown).toContain('—');
    expect(markdown).toContain('…');
    expect(markdown).toContain('don’t');
    expect(parsed.warnings?.[0]).toContain('Word document stored inside');
  });

  it('imports a project-folder zip where book.docx is one folder deep', async () => {
    const file = await buildFile(
      {
        'MyBook/book.kcb': KCB,
        'MyBook/resources/book.kdf': KDF,
        'MyBook/book.docx': await docxBytes(STORY),
      },
      'MyBook.zip',
    );

    const parsed = await parseManuscriptFile(file, OPTS);

    expect(parsed.format).toBe('KindleCreate');
    expect(parsed.markdown).toContain('bright day');
  });

  it('imports a KPF that stores the document as book_1.docx', async () => {
    const file = await buildFile(
      {
        'book.kcb': KCB,
        'book_1.docx': await docxBytes(STORY),
        'resources/book.kdf': KDF,
      },
      'MyBook.kpf',
    );

    const parsed = await parseManuscriptFile(file, OPTS);

    expect(parsed.format).toBe('KindleCreate');
    expect(parsed.markdown).toContain('bright day');
  });
});

describe('Kindle Create import: errors', () => {
  it('rejects a bare .kcb descriptor', async () => {
    const file = new File([KCB], 'book.kcb', { type: 'application/octet-stream' });

    const err = await catchError(parseManuscriptFile(file, OPTS));

    expectAppError(err, 'IMPORT_KCB_DESCRIPTOR_ONLY');
  });

  it('reports a fixed-layout book when a PDF sits in resources/res and no DOCX exists', async () => {
    const file = await buildFile(
      {
        'book.kcb': KCB,
        'resources/book.kdf': KDF,
        'resources/res/page1.pdf': '%PDF-1.4 placeholder',
      },
      'MyBook.kpf',
    );

    const err = await catchError(parseManuscriptFile(file, OPTS));

    expectAppError(err, 'IMPORT_KCB_FIXED_LAYOUT');
  });

  it('reports no text when only a stray DOCX exists outside the expected location', async () => {
    const file = await buildFile(
      {
        'book.kcb': KCB,
        'resources/book.kdf': KDF,
        'resources/res/notes.docx': await docxBytes(STORY),
      },
      'MyBook.kpf',
    );

    const err = await catchError(parseManuscriptFile(file, OPTS));

    expectAppError(err, 'IMPORT_KCB_NO_TEXT');
  });

  it('treats a KDF with no DOCX anywhere as fixed layout', async () => {
    const file = await buildFile(
      {
        'book.kcb': KCB,
        'resources/book.kdf': KDF,
      },
      'MyBook.kpf',
    );

    const err = await catchError(parseManuscriptFile(file, OPTS));

    expectAppError(err, 'IMPORT_KCB_FIXED_LAYOUT');
  });

  it('reports no text when the embedded DOCX has zero words', async () => {
    const file = await buildFile(
      {
        'book.kcb': KCB,
        'book.docx': await docxBytes(EMPTY_BODY),
        'resources/book.kdf': KDF,
      },
      'MyBook.kpf',
    );

    const err = await catchError(parseManuscriptFile(file, OPTS));

    expectAppError(err, 'IMPORT_KCB_NO_TEXT');
  });

  it('rejects a zip with unrecognised contents', async () => {
    const file = await buildFile(
      {
        'a.txt': 'first file',
        'b.txt': 'second file',
      },
      'random.zip',
    );

    const err = await catchError(parseManuscriptFile(file, OPTS));

    expectAppError(err, 'ERR_IMPORT_INVALID_FORMAT');
    for (const ext of ['.doc', '.html', '.kcb', '.kpf', '.scriv.zip']) {
      expect(err.remediation).toContain(ext);
    }
  });

  it('reports a .kcb with ZIP magic that cannot be opened as a Kindle Create error', async () => {
    const bytes = new Uint8Array([
      0x50, 0x4b, 0x03, 0x04,
      ...Array.from({ length: 64 }, (_, i) => (i * 37) & 0xff),
    ]);
    const file = new File([bytes as unknown as BlobPart], 'book.kcb');

    const err = await catchError(parseManuscriptFile(file, OPTS));

    expectAppError(err, 'IMPORT_KCB_NO_TEXT');
  });

  it('reports a .zip with ZIP magic that cannot be opened as a Scrivener error', async () => {
    const bytes = new Uint8Array([
      0x50, 0x4b, 0x03, 0x04,
      ...Array.from({ length: 64 }, (_, i) => (i * 37) & 0xff),
    ]);
    const file = new File([bytes as unknown as BlobPart], 'book.zip');

    const err = await catchError(parseManuscriptFile(file, OPTS));

    expectAppError(err, 'IMPORT_SCRIVENER_NO_SCRIVX');
  });
});

describe('Kindle Create import: plain DOCX in a zip', () => {
  it('treats a renamed DOCX as a DOCX and warns about the zip wrapper', async () => {
    const bytes = await docxBytes(STORY);
    const file = new File([new Uint8Array(bytes)], 'manuscript.zip', { type: 'application/zip' });

    const parsed = await parseManuscriptFile(file, OPTS);

    expect(parsed.format).toBe('DOCX');
    expect(parsed.markdown).toContain('bright day');
    expect(parsed.warnings.some((w) => w.includes('contained a Word document'))).toBe(true);
  });
});
