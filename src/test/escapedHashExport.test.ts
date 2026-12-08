import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { Buffer } from 'node:buffer';
import JSZip from 'jszip';
import { buildEpub, buildPdf } from '../dovepress/export';
import { detectChapters } from '../dovepress/chapterDetector';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { SAMPLE_FRONT_MATTER, SAMPLE_MANUSCRIPT } from '../dovepress/sample';
import type { AppState } from '../dovepress/types';

const FONTS_DIR = join(process.cwd(), 'public', 'fonts');

const ESCAPED_HASH_MANUSCRIPT = '# Chapter One\n\n\\#hashtag and more text here.\n\nA mid-line \\# mark too.\n';

function makeState(): AppState {
  const romance = DEFAULT_THEMES.find((t) => t.id === 'romance-regency')!;
  return {
    frontMatter: SAMPLE_FRONT_MATTER,
    chapters: detectChapters(SAMPLE_MANUSCRIPT),
    cover: null,
    themes: [
      ...DEFAULT_THEMES,
      { ...romance, id: 'verify-theme', name: 'Verify', bodyFont: 'Merriweather', headingFont: 'Playfair Display' },
    ],
    activeThemeId: 'verify-theme',
    series: [],
    books: [],
    activeBookId: 'default-book',
    viewMode: 'scroll',
    deviceMode: 'print',
    activePanel: 'export',
    rawText: SAMPLE_MANUSCRIPT,
    isSaving: false,
    lastSaved: 0,
  };
}

function escapedHashState(): AppState {
  return {
    ...makeState(),
    chapters: detectChapters(ESCAPED_HASH_MANUSCRIPT),
    rawText: ESCAPED_HASH_MANUSCRIPT,
  };
}

async function blobToArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

async function openZip(out: unknown): Promise<JSZip> {
  if (out instanceof JSZip) return out;
  if (out instanceof Blob) return JSZip.loadAsync(await blobToArrayBuffer(out));
  if (out instanceof ArrayBuffer) return JSZip.loadAsync(out);
  if (ArrayBuffer.isView(out)) return JSZip.loadAsync(out as Uint8Array);
  throw new Error(`Unexpected EPUB output type: ${Object.prototype.toString.call(out)}`);
}

// ---- Minimal PDF text extraction (jsPDF output) ----

interface PdfObject {
  dict: string;
  stream: string | null;
}

interface FontMap {
  bytesPerCode: number;
  map: Map<number, string>;
}

function readPdfObjects(raw: string): Map<number, PdfObject> {
  const objects = new Map<number, PdfObject>();
  for (const m of raw.matchAll(/(\d+)\s+0\s+obj\b([\s\S]*?)\bendobj\b/g)) {
    const body = m[2]!;
    const head = /\bstream\r?\n/.exec(body);
    if (!head) {
      objects.set(Number(m[1]!), { dict: body, stream: null });
      continue;
    }
    const dict = body.slice(0, head.index);
    const start = head.index + head[0].length;
    const length = /\/Length\s+(\d+)\s*(?=\/|>>)/.exec(dict);
    let data = length
      ? body.slice(start, start + Number(length[1]!))
      : body.slice(start, body.lastIndexOf('endstream')).replace(/\r?\n$/, '');
    if (dict.includes('/FlateDecode')) {
      try {
        data = inflateSync(Buffer.from(data, 'latin1')).toString('latin1');
      } catch {
        data = '';
      }
    }
    objects.set(Number(m[1]!), { dict, stream: data });
  }
  return objects;
}

function utf16Hex(hex: string): string {
  if (hex.length < 4) return String.fromCharCode(parseInt(hex, 16));
  let out = '';
  for (let i = 0; i + 4 <= hex.length; i += 4) out += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
  return out;
}

function parseToUnicode(cmap: string): FontMap {
  const map = new Map<number, string>();
  let hexWidth = 2;
  for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const p of block[1]!.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      hexWidth = p[1]!.length;
      map.set(parseInt(p[1]!, 16), utf16Hex(p[2]!));
    }
  }
  for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const r of block[1]!.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      hexWidth = r[1]!.length;
      const lo = parseInt(r[1]!, 16);
      const hi = parseInt(r[2]!, 16);
      const dst = parseInt(r[3]!, 16);
      for (let c = lo; c <= hi; c++) map.set(c, String.fromCharCode(dst + (c - lo)));
    }
  }
  return { bytesPerCode: Math.max(1, hexWidth / 2), map };
}

function fontMaps(objects: Map<number, PdfObject>): Map<string, FontMap> {
  const result = new Map<string, FontMap>();
  for (const obj of objects.values()) {
    for (const ref of obj.dict.matchAll(/\/(F\d+)\s+(\d+)\s+0\s+R/g)) {
      const font = objects.get(Number(ref[2]!));
      const toUnicode = font && /\/ToUnicode\s+(\d+)\s+0\s+R/.exec(font.dict);
      const cmap = toUnicode ? objects.get(Number(toUnicode[1]!))?.stream : null;
      if (cmap) result.set(ref[1]!, parseToUnicode(cmap));
    }
  }
  return result;
}

function literalBytes(s: string): number[] {
  const simple: Record<string, number> = { n: 10, r: 13, t: 9, b: 8, f: 12 };
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '\\') {
      out.push(s.charCodeAt(i));
      continue;
    }
    const next = s[++i];
    if (next === undefined) break;
    if (simple[next] !== undefined) {
      out.push(simple[next]);
    } else if (/[0-7]/.test(next)) {
      let oct = next;
      while (oct.length < 3 && /[0-7]/.test(s[i + 1] ?? '')) oct += s[++i];
      out.push(parseInt(oct, 8) & 0xff);
    } else if (next === '\r' || next === '\n') {
      if (next === '\r' && s[i + 1] === '\n') i++;
    } else {
      out.push(next.charCodeAt(0));
    }
  }
  return out;
}

function hexBytes(s: string): number[] {
  let hex = s.replace(/\s+/g, '');
  if (hex.length % 2) hex += '0';
  const out: number[] = [];
  for (let i = 0; i < hex.length; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16));
  return out;
}

function decodeBytes(bytes: number[], font: FontMap | undefined): string {
  if (!font) return String.fromCharCode(...bytes);
  let out = '';
  for (let i = 0; i + font.bytesPerCode <= bytes.length; i += font.bytesPerCode) {
    let code = 0;
    for (let j = 0; j < font.bytesPerCode; j++) code = (code << 8) | bytes[i + j]!;
    out += font.map.get(code) ?? '';
  }
  return out;
}

const CONTENT_TOKEN = /\/([A-Za-z0-9_.+-]+)\s+[-\d.]+\s+Tf|\((?:\\[\s\S]|[^\\)])*\)|<[0-9A-Fa-f\s]*>/g;

// Decodes the text shown on each page, using each font's ToUnicode CMap when present.
async function pdfText(blob: Blob): Promise<string> {
  const raw = Buffer.from(await blobToArrayBuffer(blob)).toString('latin1');
  const objects = readPdfObjects(raw);
  const fonts = fontMaps(objects);

  const contentIds: number[] = [];
  for (const obj of objects.values()) {
    if (!/\/Type\s*\/Page\b/.test(obj.dict)) continue;
    const contents = /\/Contents\s+(\d+)\s+0\s+R/.exec(obj.dict);
    if (contents) contentIds.push(Number(contents[1]));
  }

  let text = '';
  for (const id of contentIds) {
    const stream = objects.get(id)?.stream ?? '';
    let font: FontMap | undefined;
    for (const token of stream.matchAll(CONTENT_TOKEN)) {
      if (token[1] !== undefined) {
        font = fonts.get(token[1]);
        continue;
      }
      const t = token[0];
      const bytes = t.startsWith('(') ? literalBytes(t.slice(1, -1)) : hexBytes(t.slice(1, -1));
      text += decodeBytes(bytes, font);
    }
    text += '\n';
  }
  return text;
}

describe('Escaped hash export', () => {
  beforeAll(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const file = url.replace('/fonts/', '');
        const buf = readFileSync(join(FONTS_DIR, file));
        return new Response(buf as unknown as BodyInit, { status: 200 });
      }),
    );
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it('renders \\# as a literal # in EPUB chapter XHTML', async () => {
    const zip = await openZip(await buildEpub(escapedHashState()));
    let chapterXhtml: string | null = null;
    for (const name of Object.keys(zip.files)) {
      if (!/\.x?html$/i.test(name)) continue;
      const content = await zip.file(name)!.async('string');
      if (content.includes('hashtag')) {
        chapterXhtml = content;
        break;
      }
    }

    expect(chapterXhtml).not.toBeNull();
    expect(chapterXhtml!).toContain('#hashtag');
    expect(chapterXhtml!).toContain('A mid-line # mark');
    expect(chapterXhtml!).not.toContain('\\#');
  });

  it('renders \\# as a literal # in PDF text', async () => {
    const pdf = (await buildPdf(escapedHashState(), '6x9')).blob;
    const text = await pdfText(pdf);

    // Sanity check that extraction found the paragraph before checking the mark.
    expect(text).toContain('hashtag');
    expect(text).toContain('#hashtag');
    expect(text).not.toContain('\\#');
  });
});
