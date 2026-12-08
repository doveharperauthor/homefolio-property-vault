import type JSZip from 'jszip';
import { parseDocx } from '../chapterDetector';
import { ERR_KINDLE_CREATE_FIXED_LAYOUT, ERR_KINDLE_CREATE_NO_TEXT } from '../errors';

export interface KindleCreateResult {
  markdown: string;
  warnings: string[];
}

const TIER1_WARNING =
  'Imported the Word document stored inside this Kindle Create file. Edits made inside Kindle Create after the Word file was imported are not included. For the latest text, import your newest Word (.docx) file.';

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export type KindleBookFile = 'book.docx' | 'book_1.docx' | 'book.kcb' | 'book.kdf';

// A Kindle Create project folder keeps book.kcb and book.docx at its root and
// book.kdf in resources/. Zipping can wrap the project folder in other folders,
// so the project root may sit up to three folders deep.
const MAX_PROJECT_DEPTH = 3;

export function isKindleBookFile(name: string, baseName: KindleBookFile): boolean {
  const folders = name.split('/');
  const file = folders.pop() ?? '';
  if (file.toLowerCase() !== baseName) return false;
  if (baseName === 'book.kdf' && folders[folders.length - 1]?.toLowerCase() === 'resources') folders.pop();
  return folders.length <= MAX_PROJECT_DEPTH;
}

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed === '' ? 0 : trimmed.split(/\s+/).length;
}

function findBookDocx(names: string[]): string | undefined {
  const rank = (name: string): number => (/book_1\.docx$/i.test(name) ? 1 : 0);
  const depth = (name: string): number => name.split('/').length;
  return names
    .filter((name) => isKindleBookFile(name, 'book.docx') || isKindleBookFile(name, 'book_1.docx'))
    .sort((a, b) => rank(a) - rank(b) || depth(a) - depth(b))[0];
}

export async function parseKindleCreate(zip: JSZip): Promise<KindleCreateResult> {
  const names = Object.keys(zip.files).filter(
    (n) => !n.split('/').includes('__MACOSX') && n.split('/').pop() !== '.DS_Store',
  );

  const docxName = findBookDocx(names);
  const entry = docxName === undefined ? null : zip.file(docxName);
  if (entry) {
    const buffer = await entry.async('arraybuffer');
    const imageWarnings: string[] = [];
    const markdown = await parseDocx(new File([buffer], 'book.docx', { type: DOCX_MIME }), {
      extractImages: true,
      warnings: imageWarnings,
    });
    if (countWords(markdown) === 0) {
      throw ERR_KINDLE_CREATE_NO_TEXT();
    }
    return { markdown, warnings: [TIER1_WARNING, ...imageWarnings] };
  }

  const hasKdf = names.some((n) => isKindleBookFile(n, 'book.kdf'));
  if (!hasKdf) {
    throw ERR_KINDLE_CREATE_NO_TEXT();
  }
  const hasResPdf = names.some((n) => /(^|\/)resources\/res\/[^/]+\.pdf$/i.test(n));
  const hasAnyDocx = names.some((n) => n.toLowerCase().endsWith('.docx'));
  if (hasResPdf || !hasAnyDocx) {
    throw ERR_KINDLE_CREATE_FIXED_LAYOUT();
  }
  throw ERR_KINDLE_CREATE_NO_TEXT();
}
