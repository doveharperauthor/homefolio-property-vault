import { Buffer } from 'buffer';
import { ERR_IMPORT_ENCRYPTED_FILE } from '../errors';

// word-extractor is text-only: no bold/italic runs available, so plain text only.
export async function parseDocFile(file: File): Promise<string> {
  let body: string;
  let footnotes: string;
  try {
    // Use the in-memory OLE reader, not the Node filesystem/ZIP entry point.
    // Load only for .doc imports so a legacy-reader failure cannot blank the app.
    const [{ default: WordOleExtractor }, { default: BufferReader }] = await Promise.all([
      import('word-extractor/lib/word-ole-extractor.js'),
      import('word-extractor/lib/buffer-reader.js'),
    ]);
    const extractor = new WordOleExtractor();
    const reader = new BufferReader(Buffer.from(await file.arrayBuffer()));
    await reader.open();
    const doc = await extractor.extract(reader).finally(() => reader.close());
    body = doc.getBody();
    footnotes = doc.getFootnotes();
  } catch {
    throw ERR_IMPORT_ENCRYPTED_FILE();
  }

  let text = body;
  if (footnotes.trim() !== '') {
    const lines = footnotes
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l !== '');
    if (lines.length > 0) {
      text += '\n\n> Footnotes\n';
      let i = 0;
      for (const line of lines) {
        text += `> ${i + 1}. ${line}\n`;
        i += 1;
      }
    }
  }

  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}