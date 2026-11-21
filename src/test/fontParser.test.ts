// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { describe, it, expect } from 'vitest';

import { AppError } from '../dovepress/errors';
import { parseFontMetadata } from '../dovepress/parsers/fontParser';

/* ------------------------------------------------------------------ *
 * Synthetic font builders (real bytes, no mocks)
 * ------------------------------------------------------------------ */

const MAGIC_TTF = 0x00010000;
const MAGIC_OTTO = 0x4f54544f;
const MAGIC_WOFF = 0x774f4646;
const MAGIC_WOF2 = 0x774f4632;
const TAG_NAME = 0x6e616d65;

interface NameEntry {
  platformID: 1 | 3;
  nameID: number;
  value: string;
}

function encodeNameString(platformID: 1 | 3, value: string): Uint8Array {
  if (platformID === 3) {
    const out = new Uint8Array(value.length * 2);
    for (let i = 0; i < value.length; i += 1) {
      const unit = value.charCodeAt(i);
      out[i * 2] = (unit >> 8) & 0xff;
      out[i * 2 + 1] = unit & 0xff;
    }
    return out;
  }
  const out = new Uint8Array(value.length);
  for (let i = 0; i < value.length; i += 1) out[i] = value.charCodeAt(i) & 0xff;
  return out;
}

function buildNameTable(entries: NameEntry[]): Uint8Array {
  const encoded = entries.map((entry) => ({
    entry,
    bytes: encodeNameString(entry.platformID, entry.value),
  }));
  const stringsLength = encoded.reduce((sum, item) => sum + item.bytes.byteLength, 0);
  const stringsStart = 6 + encoded.length * 12;
  const table = new Uint8Array(stringsStart + stringsLength);
  const view = new DataView(table.buffer);

  view.setUint16(0, 0, false); // format
  view.setUint16(2, encoded.length, false); // count
  view.setUint16(4, stringsStart, false); // stringOffset

  let cursor = 0;
  encoded.forEach(({ entry, bytes }, index) => {
    const record = 6 + index * 12;
    view.setUint16(record, entry.platformID, false);
    view.setUint16(record + 2, entry.platformID === 3 ? 1 : 0, false); // encodingID
    view.setUint16(record + 4, entry.platformID === 3 ? 0x0409 : 0, false); // languageID
    view.setUint16(record + 6, entry.nameID, false);
    view.setUint16(record + 8, bytes.byteLength, false);
    view.setUint16(record + 10, cursor, false);
    table.set(bytes, stringsStart + cursor);
    cursor += bytes.byteLength;
  });

  return table;
}

function standardNames(family: string, subfamily: string, postScriptName: string): NameEntry[] {
  return [
    { platformID: 3, nameID: 1, value: family },
    { platformID: 3, nameID: 2, value: subfamily },
    { platformID: 3, nameID: 4, value: `${family} ${subfamily}` },
    { platformID: 3, nameID: 6, value: postScriptName },
  ];
}

/** Minimal SFNT (TTF/OTF) with an optional name table. */
function buildSfnt(magic: number, nameTable: Uint8Array | null): ArrayBuffer {
  const numTables = nameTable ? 1 : 0;
  const dataStart = 12 + numTables * 16;
  const buffer = new ArrayBuffer(dataStart + (nameTable ? nameTable.byteLength : 0));
  const view = new DataView(buffer);

  view.setUint32(0, magic, false);
  view.setUint16(4, numTables, false);
  view.setUint16(6, 0, false);
  view.setUint16(8, 0, false);
  view.setUint16(10, 0, false);

  if (nameTable) {
    view.setUint32(12, TAG_NAME, false);
    view.setUint32(16, 0, false); // checksum
    view.setUint32(20, dataStart, false); // offset
    view.setUint32(24, nameTable.byteLength, false); // length
    new Uint8Array(buffer).set(nameTable, dataStart);
  }

  return buffer;
}

/** Minimal WOFF with one 'name' entry, optionally zlib-compressed. */
function buildWoff(nameTable: Uint8Array, compress: boolean): ArrayBuffer {
  const payload = compress ? new Uint8Array(deflateSync(nameTable)) : nameTable;
  const dataStart = 44 + 20;
  const buffer = new ArrayBuffer(dataStart + payload.byteLength);
  const view = new DataView(buffer);

  view.setUint32(0, MAGIC_WOFF, false); // signature
  view.setUint32(4, MAGIC_TTF, false); // flavor
  view.setUint32(8, buffer.byteLength, false); // length
  view.setUint16(12, 1, false); // numTables
  view.setUint16(14, 0, false); // reserved
  view.setUint32(16, 12 + 16 + nameTable.byteLength, false); // totalSfntSize
  view.setUint16(20, 1, false); // majorVersion
  view.setUint16(22, 0, false); // minorVersion
  // metaOffset/metaLength/metaOrigLength/privOffset/privLength stay 0.

  view.setUint32(44, TAG_NAME, false);
  view.setUint32(48, dataStart, false); // offset
  view.setUint32(52, payload.byteLength, false); // compLength
  view.setUint32(56, nameTable.byteLength, false); // origLength
  view.setUint32(60, 0, false); // origChecksum

  new Uint8Array(buffer).set(payload, dataStart);
  return buffer;
}

function buildWoff2Header(): ArrayBuffer {
  const buffer = new ArrayBuffer(48);
  const view = new DataView(buffer);
  view.setUint32(0, MAGIC_WOF2, false);
  view.setUint32(4, MAGIC_TTF, false);
  view.setUint32(8, buffer.byteLength, false);
  return buffer;
}

function bufferFromFile(path: string): ArrayBuffer {
  const nodeBuffer = readFileSync(path);
  const out = new ArrayBuffer(nodeBuffer.byteLength);
  new Uint8Array(out).set(nodeBuffer);
  return out;
}

async function captureError(data: ArrayBuffer, fileName: string): Promise<AppError> {
  try {
    await parseFontMetadata(data, fileName);
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    return err as AppError;
  }
  throw new Error(`Expected parseFontMetadata to reject for "${fileName}", but it resolved.`);
}

/* ------------------------------------------------------------------ *
 * TTF / OTF headers
 * ------------------------------------------------------------------ */

describe('parseFontMetadata — SFNT headers', () => {
  it('reads family, subfamily, full name and PostScript name from a TTF', async () => {
    const nameTable = buildNameTable(
      standardNames('Test Serif', 'Regular', 'TestSerif-Regular'),
    );
    const data = buildSfnt(MAGIC_TTF, nameTable);

    const meta = await parseFontMetadata(data, 'TestSerif-Regular.ttf');

    expect(meta.format).toBe('ttf');
    expect(meta.family).toBe('Test Serif');
    expect(meta.subfamily).toBe('Regular');
    expect(meta.fullName).toBe('Test Serif Regular');
    expect(meta.postScriptName).toBe('TestSerif-Regular');
    expect(meta.style).toBe('normal');
    expect(meta.weight).toBe(400);
    expect(meta.byteLength).toBe(data.byteLength);
  });

  it('detects OTTO magic as otf and reads the PostScript name', async () => {
    const nameTable = buildNameTable(
      standardNames('Test Sans CJK', 'Bold', 'TestSansCJK-Bold'),
    );
    const data = buildSfnt(MAGIC_OTTO, nameTable);

    const meta = await parseFontMetadata(data, 'TestSansCJK-Bold.otf');

    expect(meta.format).toBe('otf');
    expect(meta.family).toBe('Test Sans CJK');
    expect(meta.postScriptName).toBe('TestSansCJK-Bold');
    expect(meta.style).toBe('bold');
    expect(meta.weight).toBe(700);
  });

  it('prefers Windows (platform 3) records over Macintosh (platform 1) records', async () => {
    const nameTable = buildNameTable([
      { platformID: 1, nameID: 1, value: 'Mac Name' },
      { platformID: 1, nameID: 2, value: 'Italic' },
      { platformID: 3, nameID: 1, value: 'Windows Name' },
      { platformID: 3, nameID: 2, value: 'Bold' },
    ]);

    const meta = await parseFontMetadata(buildSfnt(MAGIC_TTF, nameTable), 'Whatever.ttf');

    expect(meta.family).toBe('Windows Name');
    expect(meta.subfamily).toBe('Bold');
    expect(meta.style).toBe('bold');
  });

  it('falls back to Macintosh records when no Windows records exist', async () => {
    const nameTable = buildNameTable([
      { platformID: 1, nameID: 1, value: 'Mac Only Serif' },
      { platformID: 1, nameID: 2, value: 'Oblique' },
      { platformID: 1, nameID: 6, value: 'MacOnlySerif-Oblique' },
    ]);

    const meta = await parseFontMetadata(buildSfnt(MAGIC_TTF, nameTable), 'MacOnly.ttf');

    expect(meta.family).toBe('Mac Only Serif');
    expect(meta.postScriptName).toBe('MacOnlySerif-Oblique');
    expect(meta.style).toBe('italic');
    expect(meta.weight).toBe(400);
  });

  it('ignores platforms other than 1 and 3', async () => {
    const nameTable = buildNameTable([{ platformID: 3, nameID: 1, value: 'Real Family' }]);
    // Append a platform 0 record claiming a different family.
    const extra = buildNameTable([{ platformID: 3, nameID: 1, value: 'Bogus Family' }]);
    const patched = new Uint8Array(extra);
    new DataView(patched.buffer).setUint16(6, 0, false); // platformID = 0
    const combined = new Uint8Array(nameTable.byteLength);
    combined.set(nameTable);

    const meta = await parseFontMetadata(buildSfnt(MAGIC_TTF, combined), 'Real.ttf');
    expect(meta.family).toBe('Real Family');

    const bogusMeta = await parseFontMetadata(buildSfnt(MAGIC_TTF, patched), 'Real.ttf');
    expect(bogusMeta.family).toBe('Real'); // filename fallback, not "Bogus Family"
  });
});

/* ------------------------------------------------------------------ *
 * Subfamily → style mapping
 * ------------------------------------------------------------------ */

describe('parseFontMetadata — subfamily mapping', () => {
  it('maps Regular to normal / 400', async () => {
    const data = buildSfnt(
      MAGIC_TTF,
      buildNameTable(standardNames('Mapping Serif', 'Regular', 'MappingSerif-Regular')),
    );
    const meta = await parseFontMetadata(data, 'MappingSerif-Regular.ttf');
    expect(meta.style).toBe('normal');
    expect(meta.weight).toBe(400);
  });

  it('maps Bold to bold / 700', async () => {
    const data = buildSfnt(
      MAGIC_TTF,
      buildNameTable(standardNames('Mapping Serif', 'Bold', 'MappingSerif-Bold')),
    );
    const meta = await parseFontMetadata(data, 'MappingSerif-Bold.ttf');
    expect(meta.style).toBe('bold');
    expect(meta.weight).toBe(700);
  });

  it('maps Italic to italic / 400', async () => {
    const data = buildSfnt(
      MAGIC_TTF,
      buildNameTable(standardNames('Mapping Serif', 'Italic', 'MappingSerif-Italic')),
    );
    const meta = await parseFontMetadata(data, 'MappingSerif-Italic.ttf');
    expect(meta.style).toBe('italic');
    expect(meta.weight).toBe(400);
  });

  it('maps Bold Italic to bolditalic / 700', async () => {
    const data = buildSfnt(
      MAGIC_TTF,
      buildNameTable(standardNames('Mapping Serif', 'Bold Italic', 'MappingSerif-BoldItalic')),
    );
    const meta = await parseFontMetadata(data, 'MappingSerif-BoldItalic.ttf');
    expect(meta.style).toBe('bolditalic');
    expect(meta.weight).toBe(700);
  });

  it('maps Heavy Slanted to bolditalic / 700', async () => {
    const data = buildSfnt(
      MAGIC_TTF,
      buildNameTable(standardNames('Mapping Serif', 'Heavy Slanted', 'MappingSerif-HeavySlanted')),
    );
    const meta = await parseFontMetadata(data, 'MappingSerif-HeavySlanted.ttf');
    expect(meta.style).toBe('bolditalic');
    expect(meta.weight).toBe(700);
  });
});

/* ------------------------------------------------------------------ *
 * WOFF / WOFF2
 * ------------------------------------------------------------------ */

describe('parseFontMetadata — WOFF and WOFF2', () => {
  it('inflates a zlib-compressed WOFF name table with DecompressionStream', async () => {
    const nameTable = buildNameTable(
      standardNames('Compressed WOFF Serif', 'Bold', 'CompressedWOFFSerif-Bold'),
    );
    const data = buildWoff(nameTable, true);

    const meta = await parseFontMetadata(data, 'CompressedWOFFSerif-Bold.woff');

    expect(meta.format).toBe('woff');
    expect(meta.family).toBe('Compressed WOFF Serif');
    expect(meta.subfamily).toBe('Bold');
    expect(meta.postScriptName).toBe('CompressedWOFFSerif-Bold');
    expect(meta.style).toBe('bold');
    expect(meta.weight).toBe(700);
  });

  it('reads an uncompressed WOFF name table directly', async () => {
    const nameTable = buildNameTable(
      standardNames('Plain WOFF Serif', 'Italic', 'PlainWOFFSerif-Italic'),
    );
    const data = buildWoff(nameTable, false);

    const meta = await parseFontMetadata(data, 'PlainWOFFSerif-Italic.woff');

    expect(meta.format).toBe('woff');
    expect(meta.family).toBe('Plain WOFF Serif');
    expect(meta.style).toBe('italic');
    expect(meta.weight).toBe(400);
  });

  it('detects wOF2 magic and uses the filename fallback (Brotli is unreadable client-side)', async () => {
    const meta = await parseFontMetadata(buildWoff2Header(), 'Cinzel-Bold.woff2');

    expect(meta.format).toBe('woff2');
    expect(meta.family).toBe('Cinzel');
    expect(meta.style).toBe('bold');
    expect(meta.weight).toBe(700);
  });

  it('uses normal / 400 for a Regular woff2 filename', async () => {
    const meta = await parseFontMetadata(buildWoff2Header(), 'Cinzel-Regular.woff2');

    expect(meta.format).toBe('woff2');
    expect(meta.family).toBe('Cinzel');
    expect(meta.style).toBe('normal');
    expect(meta.weight).toBe(400);
  });
});

/* ------------------------------------------------------------------ *
 * Filename fallback
 * ------------------------------------------------------------------ */

describe('parseFontMetadata — filename fallback', () => {
  it('derives family and bold style when the font has no name table', async () => {
    const data = buildSfnt(MAGIC_TTF, null); // numTables = 0

    const meta = await parseFontMetadata(data, 'EB-Garamond-Bold.ttf');

    expect(meta.family).toBe('EB Garamond');
    expect(meta.style).toBe('bold');
    expect(meta.weight).toBe(700);
    expect(meta.format).toBe('ttf');
  });

  it('strips a Regular token and yields normal / 400', async () => {
    const meta = await parseFontMetadata(buildSfnt(MAGIC_TTF, null), 'Cinzel-Regular.ttf');

    expect(meta.family).toBe('Cinzel');
    expect(meta.style).toBe('normal');
    expect(meta.weight).toBe(400);
  });

  it('splits CamelCase and maps a joined BoldItalic token', async () => {
    const meta = await parseFontMetadata(buildSfnt(MAGIC_TTF, null), 'EBGaramond-BoldItalic.ttf');

    expect(meta.family).toBe('EB Garamond');
    expect(meta.style).toBe('bolditalic');
    expect(meta.weight).toBe(700);
  });

  it('maps underscore-separated Black and Slanted tokens through the same rules', async () => {
    const black = await parseFontMetadata(buildSfnt(MAGIC_TTF, null), 'Archivo_Black.ttf');
    expect(black.family).toBe('Archivo');
    expect(black.style).toBe('bold');
    expect(black.weight).toBe(700);

    const slanted = await parseFontMetadata(buildSfnt(MAGIC_TTF, null), 'Archivo_Slanted.ttf');
    expect(slanted.family).toBe('Archivo');
    expect(slanted.style).toBe('italic');
    expect(slanted.weight).toBe(400);
  });

  it('falls back per field when name ID 1 is missing but other IDs exist', async () => {
    const nameTable = buildNameTable([
      { platformID: 3, nameID: 2, value: 'Bold' },
      { platformID: 3, nameID: 6, value: 'EBGaramond-Bold' },
    ]);

    const meta = await parseFontMetadata(
      buildSfnt(MAGIC_TTF, nameTable),
      'EB-Garamond-Bold.ttf',
    );

    expect(meta.family).toBe('EB Garamond');
    expect(meta.subfamily).toBe('Bold');
    expect(meta.postScriptName).toBe('EBGaramond-Bold');
    expect(meta.style).toBe('bold');
    expect(meta.weight).toBe(700);
  });
});

/* ------------------------------------------------------------------ *
 * Errors
 * ------------------------------------------------------------------ */

describe('parseFontMetadata — invalid input', () => {
  it('throws an actionable AppError for non-font bytes', async () => {
    const junk = new ArrayBuffer(64);
    new Uint8Array(junk).fill(0x2a);

    const err = await captureError(junk, 'not-a-font.bin');

    expect(err.code).toBe('PARSE_ERROR');
    expect(err.title).toBe('Unsupported or Corrupt Font Format');
    expect(err.subsystem).toBe('FONTS');
    expect(err.message).toContain('not-a-font.bin');
    expect(err.message).toContain('font header');
    expect(err.message).toContain('0x2A2A2A2A');
    expect(err.remediation).toContain('.ttf');
    expect(err.remediation).toContain('.woff2');
    expect(err.remediation.length).toBeGreaterThan(40);
    expect(err.message.toLowerCase()).not.toContain('try again');
    expect(err.message.toLowerCase()).not.toContain('something went wrong');
    expect(err.remediation.toLowerCase()).not.toContain('an error occurred');
  });

  it('throws an actionable AppError for a truncated header', async () => {
    const err = await captureError(new ArrayBuffer(4), 'tiny.ttf');

    expect(err.code).toBe('PARSE_ERROR');
    expect(err.message).toContain('tiny.ttf');
    expect(err.message).toContain('4 bytes');
    expect(err.remediation).toContain('.ttf');
  });
});

/* ------------------------------------------------------------------ *
 * Real bundled font
 * ------------------------------------------------------------------ */

describe('parseFontMetadata — real bundled font', () => {
  it('parses public/fonts/CrimsonText-Regular.ttf', async () => {
    const data = bufferFromFile(resolve(process.cwd(), 'public/fonts/CrimsonText-Regular.ttf'));

    const meta = await parseFontMetadata(data, 'CrimsonText-Regular.ttf');

    expect(meta.family).toBe('Crimson Text');
    expect(meta.style).toBe('normal');
    expect(meta.weight).toBe(400);
    expect(meta.format).toBe('ttf');
    expect(meta.byteLength).toBe(data.byteLength);
    expect(meta.postScriptName.length).toBeGreaterThan(0);
  });
});