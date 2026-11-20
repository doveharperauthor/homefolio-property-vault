import WordExtractor from 'word-extractor';
import { Buffer } from 'buffer';

const ERR = 'Unsupported or encrypted legacy .doc file. Please re-save as .docx.';

// word-extractor is text-only: no bold/italic runs available, so plain text only.
export async function parseDocFile(file: File): Promise<string> {
  let body: string;
  let footnotes: string;
  try {
    const extractor = new WordExtractor();
    const doc = await extractor.extract(Buffer.from(await file.arrayBuffer()));
    body = doc.getBody();
    footnotes = doc.getFootnotes();
  } catch {
    throw new Error(ERR);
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