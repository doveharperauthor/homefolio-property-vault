/**
 * Pure binary font header parser (SFNT / OpenType / WOFF / WOFF2).
 *
 * Zero dependencies, 100% client-side: only DataView + the platform
 * DecompressionStream are used. No network, no font libraries.
 *
 * Honest limitation: WOFF2 stores its tables inside a Brotli stream and
 * browsers expose no Brotli decoder, so WOFF2 metadata comes from the
 * filename. WOFF2 files still import, register and export normally.
 */

import { AppError, ERR_FONT_PARSE_ERROR } from '../errors';

export type FontFormat = 'ttf' | 'otf' | 'woff' | 'woff2';
export type FontStyleVariant = 'normal' | 'bold' | 'italic' | 'bolditalic';

export interface ParsedFontMetadata {
  family: string;
  subfamily: string;
  fullName: string;
  postScriptName: string;
  style: FontStyleVariant;
  weight: 400 | 700;
  format: FontFormat;
  byteLength: number;
}

/* ------------------------------------------------------------------ *
 * Magic bytes
 * ------------------------------------------------------------------ */

const MAGIC_SFNT = 0x00010000;
const MAGIC_TRUE = 0x74727565; // "true"
const MAGIC_OTTO = 0x4f54544f; // "OTTO"
const MAGIC_WOFF = 0x774f4646; // "wOFF"
const MAGIC_WOF2 = 0x774f4632; // "wOF2"

const TAG_NAME = 0x6e616d65; // "name"

function detectFormat(magic: number): FontFormat | null {
  switch (magic) {
    case MAGIC_SFNT:
    case MAGIC_TRUE:
      return 'ttf';
    case MAGIC_OTTO:
      return 'otf';
    case MAGIC_WOFF:
      return 'woff';
    case MAGIC_WOF2:
      return 'woff2';
    default:
      return null;
  }
}

/* ------------------------------------------------------------------ *
 * Name table
 * ------------------------------------------------------------------ */

interface NameStrings {
  family: string;
  subfamily: string;
  fullName: string;
  postScriptName: string;
}

const EMPTY_NAMES: NameStrings = { family: '', subfamily: '', fullName: '', postScriptName: '' };

const NAME_ID_KEYS: Record<number, keyof NameStrings> = {
  1: 'family',
  2: 'subfamily',
  4: 'fullName',
  6: 'postScriptName',
};

function decodeUtf16Be(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i + 1 < bytes.byteLength; i += 2) {
    const unit = ((bytes[i] ?? 0) << 8) | (bytes[i + 1] ?? 0);
    if (unit === 0) continue;
    out += String.fromCharCode(unit);
  }
  return out;
}

/** Macintosh platform: plain Latin-1 byte mapping (acceptable per spec). */
function decodeMacRoman(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    if (bytes[i] === 0) continue;
    out += String.fromCharCode(bytes[i] ?? 0);
  }
  return out;
}

function readNameTable(table: Uint8Array): NameStrings {
  if (table.byteLength < 6) return { ...EMPTY_NAMES };

  const view = new DataView(table.buffer, table.byteOffset, table.byteLength);
  const count = view.getUint16(2, false);
  const stringOffset = view.getUint16(4, false);

  const windows: Partial<NameStrings> = {};
  const mac: Partial<NameStrings> = {};

  for (let i = 0; i < count; i += 1) {
    const record = 6 + i * 12;
    if (record + 12 > table.byteLength) break;

    const platformID = view.getUint16(record, false);
    if (platformID !== 3 && platformID !== 1) continue;

    const key = NAME_ID_KEYS[view.getUint16(record + 6, false)];
    if (!key) continue;

    const length = view.getUint16(record + 8, false);
    const offset = view.getUint16(record + 10, false);
    const start = stringOffset + offset;
    if (length === 0 || start + length > table.byteLength) continue;

    const raw = table.subarray(start, start + length);
    const value = (platformID === 3 ? decodeUtf16Be(raw) : decodeMacRoman(raw)).trim();
    if (value.length === 0) continue;

    const target = platformID === 3 ? windows : mac;
    if (target[key] === undefined) target[key] = value;
  }

  return {
    family: windows.family ?? mac.family ?? '',
    subfamily: windows.subfamily ?? mac.subfamily ?? '',
    fullName: windows.fullName ?? mac.fullName ?? '',
    postScriptName: windows.postScriptName ?? mac.postScriptName ?? '',
  };
}

/** TTF/OTF: 16-byte directory entries starting at offset 12. */
function findSfntNameTable(data: Uint8Array, view: DataView): Uint8Array | null {
  if (view.byteLength < 12) return null;
  const numTables = view.getUint16(4, false);
  for (let i = 0; i < numTables; i += 1) {
    const entry = 12 + i * 16;
    if (entry + 16 > view.byteLength) break;
    if (view.getUint32(entry, false) !== TAG_NAME) continue;
    const offset = view.getUint32(entry + 8, false);
    const length = view.getUint32(entry + 12, false);
    if (length === 0 || offset + length > data.byteLength) return null;
    return data.subarray(offset, offset + length);
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * WOFF (zlib) — platform DecompressionStream only, no dependencies
 * ------------------------------------------------------------------ */

interface DecompressionStreamLike {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
}

type DecompressionStreamConstructor = new (
  format: 'deflate' | 'deflate-raw' | 'gzip',
) => DecompressionStreamLike;

async function inflateNameTable(bytes: Uint8Array, fileName: string): Promise<Uint8Array> {
  const Ctor = (
    globalThis as unknown as { DecompressionStream?: DecompressionStreamConstructor }
  ).DecompressionStream;

  if (typeof Ctor !== 'function') {
    throw new AppError(
      'ERR_FONT_DECOMPRESSION_UNAVAILABLE',
      'Font name table cannot be decompressed',
      `DovePress could not read the compressed name table of "${fileName}" because this browser does not provide DecompressionStream('deflate').`,
      'Open DovePress in a current Chrome, Firefox, Safari or Edge, or convert the font to .ttf or .otf and add that file instead.',
      'FONTS',
      'recoverable',
    );
  }

  const stream = new Ctor('deflate');
  const writer = stream.writable.getWriter();
  const written = writer.write(bytes).then(() => writer.close());
  // Keep a handled branch so a write rejection never becomes an unhandled
  // rejection; the failure is still surfaced by awaiting `written` below.
  written.catch(() => undefined);

  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        chunks.push(value);
        total += value.byteLength;
      }
    }
    await written;
  } catch {
    throw ERR_FONT_PARSE_ERROR(
      fileName,
      'its zlib-compressed WOFF name table could not be inflated, so the file is truncated or corrupt',
    );
  }

  const out = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of chunks) {
    out.set(chunk, cursor);
    cursor += chunk.byteLength;
  }
  return out;
}

/** WOFF: 44-byte header, then 20-byte directory entries. */
async function readWoffNames(
  data: Uint8Array,
  view: DataView,
  fileName: string,
): Promise<NameStrings> {
  if (view.byteLength < 44) return { ...EMPTY_NAMES };
  const numTables = view.getUint16(12, false);

  for (let i = 0; i < numTables; i += 1) {
    const entry = 44 + i * 20;
    if (entry + 20 > view.byteLength) break;
    if (view.getUint32(entry, false) !== TAG_NAME) continue;

    const offset = view.getUint32(entry + 4, false);
    const compLength = view.getUint32(entry + 8, false);
    const origLength = view.getUint32(entry + 12, false);
    if (compLength === 0 || offset + compLength > data.byteLength) return { ...EMPTY_NAMES };

    const raw = data.subarray(offset, offset + compLength);
    const table = compLength < origLength ? await inflateNameTable(raw, fileName) : raw;
    return readNameTable(table);
  }

  return { ...EMPTY_NAMES };
}

/* ------------------------------------------------------------------ *
 * Subfamily → style mapping
 * ------------------------------------------------------------------ */

function styleFromSubfamily(subfamily: string): { style: FontStyleVariant; weight: 400 | 700 } {
  const value = subfamily.toLowerCase();
  const bold = value.includes('bold') || value.includes('black') || value.includes('heavy');
  const italic =
    value.includes('italic') || value.includes('oblique') || value.includes('slanted');

  if (bold && italic) return { style: 'bolditalic', weight: 700 };
  if (bold) return { style: 'bold', weight: 700 };
  if (italic) return { style: 'italic', weight: 400 };
  return { style: 'normal', weight: 400 };
}

/* ------------------------------------------------------------------ *
 * Filename fallback
 * ------------------------------------------------------------------ */

const TRAILING_STYLE_TOKEN =
  /[-_ ]?(BoldItalic|BoldOblique|Regular|Bold|Italic|Black|Heavy|Oblique|Slanted)$/i;

function splitWords(stem: string): string {
  return stem
    .replace(/[-_]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

interface FilenameFallback {
  family: string;
  subfamily: string;
  postScriptName: string;
}

function fallbackFromFileName(fileName: string): FilenameFallback {
  const base = (fileName.split(/[\\/]/).pop() ?? '').replace(/\.[A-Za-z0-9]+$/, '');
  let stem = base;
  const tokens: string[] = [];

  for (let i = 0; i < 2; i += 1) {
    const match = TRAILING_STYLE_TOKEN.exec(stem);
    if (!match) break;
    const remainder = stem.slice(0, match.index);
    if (remainder.length === 0) break; // never strip the whole name away
    const token = match[1];
    if (token === undefined) break;
    tokens.unshift(token);
    stem = remainder;
  }

  return {
    family: splitWords(stem) || splitWords(base) || base,
    subfamily: tokens.join(' '),
    postScriptName: base.replace(/\s+/g, ''),
  };
}

/* ------------------------------------------------------------------ *
 * Public API
 * ------------------------------------------------------------------ */

/**
 * Reads family / subfamily / style / weight from the font header.
 *
 * Async because WOFF name tables are zlib-compressed and the only
 * dependency-free inflate available in the browser is the asynchronous
 * DecompressionStream API.
 */
export async function parseFontMetadata(
  data: ArrayBuffer,
  fileName: string,
): Promise<ParsedFontMetadata> {
  const byteLength = data.byteLength;

  if (byteLength < 12) {
    throw ERR_FONT_PARSE_ERROR(
      fileName,
      `the file is only ${byteLength} byte${byteLength === 1 ? '' : 's'} long, which is too short to hold a font header`,
    );
  }

  const bytes = new Uint8Array(data);
  const view = new DataView(data);
  const magic = view.getUint32(0, false);
  const format = detectFormat(magic);

  if (!format) {
    const hex = `0x${magic.toString(16).toUpperCase().padStart(8, '0')}`;
    throw ERR_FONT_PARSE_ERROR(
      fileName,
      `its first four bytes are ${hex}, which is not a TrueType (0x00010000 or "true"), OpenType ("OTTO"), WOFF ("wOFF") or WOFF2 ("wOF2") signature`,
    );
  }

  let names: NameStrings = { ...EMPTY_NAMES };

  if (format === 'ttf' || format === 'otf') {
    const table = findSfntNameTable(bytes, view);
    if (table) names = readNameTable(table);
  } else if (format === 'woff') {
    names = await readWoffNames(bytes, view, fileName);
  }
  // format === 'woff2': Brotli-packed tables, no browser decoder → filename fallback.

  const fallback = fallbackFromFileName(fileName);
  const family = names.family || fallback.family;
  const subfamily = names.subfamily || fallback.subfamily || 'Regular';
  const { style, weight } = styleFromSubfamily(subfamily);
  const fullName = names.fullName || [family, subfamily].filter(Boolean).join(' ');
  const postScriptName = names.postScriptName || fallback.postScriptName;

  return {
    family,
    subfamily,
    fullName,
    postScriptName,
    style,
    weight,
    format,
    byteLength,
  };
}