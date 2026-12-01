import { Chapter } from './types';
import mammoth from 'mammoth';
import { Buffer } from 'buffer';
import TurndownService from 'turndown';
import { normalizeImportedText } from './markdownInline';
import { parseRtfText } from './parsers/rtfParser';
import { parseDocFile } from './parsers/docParser';

// ---------------------------------------------------------------------------
// Chapter heading regex
// ---------------------------------------------------------------------------
const HEADING_RE =
  /^(chapter\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|[ivxlcdm]+)|prologue|epilogue|part\s+(one|two|three|four|five|\d+)|interlude|preface|introduction|afterword|acknowledgements?|dedication)/i;

// ---------------------------------------------------------------------------
// Scene-break regex (decision 17: exactly these ten markers, nothing else)
// ---------------------------------------------------------------------------
export const SCENE_BREAK_LINE_RE = /^([*]{1,3}|\* \* \*|#{1,3}|-{3,4}|❧)$/;

export function isSceneBreakLine(line: string): boolean {
  return SCENE_BREAK_LINE_RE.test(line.trim());
}

// Mirrors detectChapters' own heading test (see MD_HEADING_RE below).
export function isChapterHeadingLine(line: string): boolean {
  const trimmed = line.trim();
  if (isSceneBreakLine(trimmed)) return false;
  return (HEADING_RE.test(trimmed) && !trimmed.endsWith(':')) || MD_HEADING_RE.test(trimmed);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function makeId(): string {
  return 'ch-' + Date.now() + Math.random();
}

// ---------------------------------------------------------------------------
// detectChapters
// ---------------------------------------------------------------------------
// Decision 4B: any `#`/`##` heading starts a chapter; `###` does not.
const MD_HEADING_RE = /^#{1,2}\s+\S/;

// Strip only the leading heading markers; inline Markdown stays intact.
export function stripHeadingMarkers(line: string): string {
  return line.replace(/^#{1,2}\s+/, '');
}

// Decision 18A: epigraph (`> `) / short italic subtitle just below the title.
export function extractFrontMatter(lines: string[]): {
  epigraph?: string;
  subtitle?: string;
  rest: string[];
} {
  let epigraph: string | undefined;
  let subtitle: string | undefined;
  const rest: string[] = [];
  let atTop = true; // still in the block immediately under the title

  for (const line of lines) {
    const t = line.trim();
    if (atTop && t === '') continue;
    if (atTop && epigraph === undefined && t.startsWith('> ') && t.length > 2) {
      epigraph = t.slice(2).trim();
      continue;
    }
    if (
      atTop &&
      subtitle === undefined &&
      t.length > 2 &&
      t.length < 120 &&
      t.startsWith('*') &&
      t.endsWith('*') &&
      !t.startsWith('**') &&
      !isSceneBreakLine(t)
    ) {
      subtitle = t.slice(1, -1).trim();
      continue;
    }
    if (t !== '') atTop = false;
    rest.push(line);
  }

  return { ...(epigraph === undefined ? {} : { epigraph }), ...(subtitle === undefined ? {} : { subtitle }), rest };
}

export function detectChapters(text: string): Chapter[] {
  const lines = text.split('\n');

  // Collect segments: each segment = { heading, lines[] }
  const segments: Array<{ heading: string; lines: string[] }> = [];
  let current: { heading: string; lines: string[] } | null = null;

  for (const line of lines) {
    const t = line.trim();
    // Scene breaks are never headings; "Dedication:" labels are not either.
    const isHeading =
      !isSceneBreakLine(t) &&
      ((HEADING_RE.test(t) && !t.endsWith(':')) || MD_HEADING_RE.test(t));
    if (isHeading) {
      // Save previous segment
      if (current !== null) {
        segments.push(current);
      }
      current = { heading: stripHeadingMarkers(t), lines: [] };
    } else {
      if (current === null) {
        // Text before first heading
        current = { heading: '', lines: [] };
      }
      current.lines.push(line);
    }
  }
  // Push final segment
  if (current !== null) {
    segments.push(current);
  }

  // Fallback: no headings found
  if (segments.length === 0 || (segments.length === 1 && segments[0]?.heading === '')) {
    const trimmed = text.trim();
    const wordCount = trimmed === '' ? 0 : trimmed.split(/\s+/).length;
    if (wordCount === 0) {
      return [];
    }
    logger.warn(
      'PARSER',
      'No chapter headings found; wrapped entire text into a single chapter',
      { wordCount }
    );
    return [
      {
        id: 'ch-1',
        title: 'Chapter 1',
        content: trimmed,
        order: 0,
        epigraph: '',
        subtitle: '',
      },
    ];
  }

  const chapters: Chapter[] = [];
  let order = 0;
  // Text before the first heading (a dedication, epigraph, or title line)
  // is not a chapter — fold it into the first real chapter so the table
  // of contents stays clean and no text is lost.
  let pendingPreHeading = '';

  for (const seg of segments) {
    if (seg.heading === '') {
      const contentStr = seg.lines.join('\n').trim();
      if (contentStr) pendingPreHeading = contentStr;
      continue;
    }
    const { epigraph, subtitle, rest } = extractFrontMatter(seg.lines);
    const body = (pendingPreHeading ? pendingPreHeading + '\n\n' : '') + rest.join('\n').trim();
    pendingPreHeading = '';
    const chapter: Chapter = {
      id: makeId(),
      title: seg.heading,
      content: body,
      order: order++,
      epigraph: epigraph ?? '',
      subtitle: subtitle ?? '',
    };
    chapters.push(chapter);
  }
  // Only pre-heading text and nothing else: keep it as a single chapter.
  if (chapters.length === 0 && pendingPreHeading) {
    chapters.push({
      id: makeId(),
      title: 'Chapter One',
      content: pendingPreHeading,
      order: order++,
      epigraph: '',
      subtitle: '',
    });
  }

  return chapters;
}

// ---------------------------------------------------------------------------
// parseDocx
// ---------------------------------------------------------------------------
export async function parseDocx(file: File): Promise<string> {
  const arrayBuffer = await file.arrayBuffer();
  // HTML keeps bold/italic/headings; raw text would drop them.
  // Mammoth's browser build only accepts `arrayBuffer`, its node build only
  // `buffer` — pass both so import works in the app and in tests.
  const result = await mammoth.convertToHtml(
    { arrayBuffer, buffer: Buffer.from(arrayBuffer) },
    {
      styleMap: [
        "p[style-name='Heading 1'] => h1:fresh",
        "p[style-name='Heading 2'] => h2:fresh",
        "p[style-name='Chapter Title'] => h1:fresh",
        "p[style-name='Subtitle'] => p.subtitle:fresh",
        "p[style-name='Quote'] => blockquote:fresh",
        "p[style-name='Block Text'] => blockquote:fresh",
        "r[style-name='Emphasis'] => em",
        "r[style-name='Strong'] => strong",
        "r[style-name='Book Title'] => em",
      ],
    }
  );

  const td = new TurndownService({ emDelimiter: '*', strongDelimiter: '**' });
  // mammoth emits <p class="subtitle">; turndown has no rule for it.
  td.addRule('subtitle', {
    filter: (node) => node.nodeName === 'P' && (node as HTMLElement).classList.contains('subtitle'),
    replacement: (_content, node) => '\n\n*' + (node.textContent ?? '').trim() + '*\n\n',
  });

  let markdown = td.turndown(result.value);

  // Mammoth drops footnotes by default; if a section survives, move it to the end.
  const lines = markdown.split('\n');
  const fnIdx = lines.findIndex((l) => {
    const t = l.trim();
    return /^#{1,6}\s+.*footnote/i.test(t) || /^(footnotes?|endnotes?)\s*:?$/i.test(t);
  });
  if (fnIdx >= 0) {
    const notes = lines
      .slice(fnIdx + 1)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    markdown = lines.slice(0, fnIdx).join('\n').replace(/\s+$/, '');
    if (notes.length > 0) {
      markdown +=
        '\n\n> Footnotes\n' +
        notes.map((l, i) => `> ${i + 1}. ${l.replace(/^\d+[.)]\s*/, '')}`).join('\n');
    }
  }

  // Repeated Enter presses must not create phantom chapters.
  markdown = markdown.replace(/\n{3,}/g, '\n\n');

  return normalizeImportedText(markdown);
}

// ---------------------------------------------------------------------------
// parseTextFile
// ---------------------------------------------------------------------------
export async function parseTextFile(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  return normalizeImportedText(decodeBuffer(buffer));
}

// ---------------------------------------------------------------------------
// Encoding
// ---------------------------------------------------------------------------
export function detectEncoding(buffer: ArrayBuffer): string {
  const b = new Uint8Array(buffer.slice(0, 3));
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return 'utf-8';
  if (b[0] === 0xff && b[1] === 0xfe) return 'utf-16le';
  if (b[0] === 0xfe && b[1] === 0xff) return 'utf-16be';
  // Legacy default for .rtf/.doc/.txt exports.
  return 'windows-1252';
}

export function decodeBuffer(buffer: ArrayBuffer, encoding?: string): string {
  const label = encoding ?? detectEncoding(buffer);
  try {
    return new TextDecoder(label).decode(buffer);
  } catch {
    return new TextDecoder('windows-1252').decode(buffer);
  }
}

// ---------------------------------------------------------------------------
// Remaining format parsers
// ---------------------------------------------------------------------------
export async function parseRtf(file: File): Promise<string> {
  return normalizeImportedText(await parseRtfText(await file.arrayBuffer()));
}

export async function parseDoc(file: File): Promise<string> {
  return normalizeImportedText(await parseDocFile(file));
}

export async function parseHtmlFile(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  // Same emphasis config as parseDocx; no style map (plain HTML input).
  const td = new TurndownService({ emDelimiter: '*', strongDelimiter: '**' });
  td.addRule('sceneBreak', {
    filter: 'hr',
    replacement: () => '\n\n***\n\n',
  });
  return normalizeImportedText(td.turndown(decodeBuffer(buffer)));
}

export async function parseMarkdownFile(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  // Keep Markdown markers intact; normalization preserves * _ #.
  return normalizeImportedText(decodeBuffer(buffer));
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------
import { logger } from './logger';
import { ERR_IMPORT_EMPTY_FILE, ERR_IMPORT_INVALID_FORMAT } from './errors';

const SUPPORTED_IMPORT_EXTENSIONS = '.docx, .doc, .rtf, .md, .html, .txt';
const ZIP_SIGNATURE = [0x50, 0x4b, 0x03, 0x04] as const;
const OLE2_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const;
const RTF_SIGNATURE = [0x7b, 0x5c, 0x72, 0x74, 0x66] as const;

/** Leading bytes for magic-byte checks. Uses FileReader (not
 * arrayBuffer()): jsdom's Blob has no arrayBuffer(), and FileReader
 * works in real browsers and jsdom alike. Reads only the first 8
 * bytes, never the whole file. */
async function importHeadBytes(file: File): Promise<Uint8Array> {
  const head = file.slice(0, 8);
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read file'));
    reader.readAsArrayBuffer(head);
  });
}

function hasSignature(bytes: Uint8Array, signature: readonly number[]): boolean {
  if (bytes.length < signature.length) return false;
  for (let i = 0; i < signature.length; i += 1) {
    if (bytes[i] !== signature[i]) return false;
  }
  return true;
}

async function assertImportSignature(
  file: File,
  signature: readonly number[],
  expected: string,
  detected: string
): Promise<void> {
  if (!hasSignature(await importHeadBytes(file), signature)) {
    throw ERR_IMPORT_INVALID_FORMAT(expected, detected);
  }
}

/**
 * Same detection as detectChapters, plus whether the no-heading fallback was
 * used (the fallback chapter always carries the deterministic id 'ch-1').
 */
export function detectChaptersWithFallback(text: string): {
  chapters: ReturnType<typeof detectChapters>;
  usedFallback: boolean;
} {
  const chapters = detectChapters(text);
  const usedFallback = chapters.length === 1 && chapters[0]?.id === 'ch-1';
  return { chapters, usedFallback };
}

export interface ParsedManuscript {
  markdown: string;
  format: 'DOCX' | 'DOC' | 'RTF' | 'HTML' | 'Markdown' | 'TXT';
  warnings: string[];
}

async function parseManuscriptFileRaw(file: File): Promise<ParsedManuscript> {
  const lower = file.name.toLowerCase();
  const dot = lower.lastIndexOf('.');
  const ext = dot >= 0 ? lower.slice(dot) : '';
  const mime = (file.type || '').toLowerCase();
  const warnings: string[] = [];

  if (file.size === 0) {
    throw ERR_IMPORT_EMPTY_FILE();
  }

  // Advisory only: never fail an import because of a guess.
  const noteGuess = async (): Promise<void> => {
    try {
      if (detectEncoding(await file.arrayBuffer()) === 'windows-1252') {
        warnings.push(
          'Encoding guessed as Windows-1252 — use the encoding picker if the text looks wrong.'
        );
      }
    } catch {
      // ignore: warning path only
    }
  };

  // A known extension always wins: a file NAMED .xyz is rejected even if the
  // browser reports its MIME as text/plain. MIME is only a fallback for
  // extension-less files (e.g. pasted/dragged content with no name suffix).
  if (ext === '.docx') {
    await assertImportSignature(file, ZIP_SIGNATURE, 'DOCX', 'Non-Zip Binary');
    return { markdown: await parseDocx(file), format: 'DOCX', warnings };
  }
  if (ext === '.doc') {
    await assertImportSignature(file, OLE2_SIGNATURE, 'DOC', 'Non-OLE2 Binary');
    return { markdown: await parseDoc(file), format: 'DOC', warnings };
  }
  if (ext === '.rtf') {
    await assertImportSignature(file, RTF_SIGNATURE, 'RTF', 'Non-RTF Text');
    return { markdown: await parseRtf(file), format: 'RTF', warnings };
  }
  if (ext === '.html' || ext === '.htm') {
    await noteGuess();
    return { markdown: await parseHtmlFile(file), format: 'HTML', warnings };
  }
  if (ext === '.md' || ext === '.markdown') {
    await noteGuess();
    return { markdown: await parseMarkdownFile(file), format: 'Markdown', warnings };
  }
  if (ext === '.txt') {
    await noteGuess();
    return { markdown: await parseTextFile(file), format: 'TXT', warnings };
  }
  if (ext !== '') {
    throw ERR_IMPORT_INVALID_FORMAT(SUPPORTED_IMPORT_EXTENSIONS, ext);
  }
  if (mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    return { markdown: await parseDocx(file), format: 'DOCX', warnings };
  }
  if (mime === 'application/msword') {
    return { markdown: await parseDoc(file), format: 'DOC', warnings };
  }
  if (mime === 'text/rtf' || mime === 'application/rtf') {
    return { markdown: await parseRtf(file), format: 'RTF', warnings };
  }
  if (mime === 'text/html') {
    await noteGuess();
    return { markdown: await parseHtmlFile(file), format: 'HTML', warnings };
  }
  if (mime === 'text/markdown') {
    await noteGuess();
    return { markdown: await parseMarkdownFile(file), format: 'Markdown', warnings };
  }
  if (mime === 'text/plain') {
    await noteGuess();
    return { markdown: await parseTextFile(file), format: 'TXT', warnings };
  }
  throw ERR_IMPORT_INVALID_FORMAT(SUPPORTED_IMPORT_EXTENSIONS, 'unknown');
}

import { cleanTypographicText } from './typographyCleaner';

// Single choke point: every format path (extension and MIME fallback alike)
// passes through here, so typography cleaning is applied exactly once.
export async function parseManuscriptFile(
  file: File,
  options?: { autoCleanTypography?: boolean }
): Promise<ParsedManuscript> {
  const parsed = await parseManuscriptFileRaw(file);
  if (!options?.autoCleanTypography) {
    return parsed;
  }
  const cleaned = cleanTypographicText(parsed.markdown);
  return { ...parsed, markdown: cleaned.text };
}

// ---------------------------------------------------------------------------
// detectSceneBreaks
// ---------------------------------------------------------------------------
export function detectSceneBreaks(text: string): number[] {
  const offsets: number[] = [];
  const lines = text.split('\n');
  let charOffset = 0;

  for (const line of lines) {
    if (isSceneBreakLine(line)) {
      offsets.push(charOffset);
    }
    charOffset += line.length + 1; // +1 for the '\n'
  }

  return offsets;
}
