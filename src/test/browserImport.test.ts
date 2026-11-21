// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDocFile } from '../dovepress/parsers/docParser';

// Node has no FileReader; mirror the browser API so real app code runs unmodified.
class NodeFileReader {
  result: string | ArrayBuffer | null = null;
  error: Error | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;

  private async run(read: () => Promise<string | ArrayBuffer>) {
    try {
      this.result = await read();
      this.onload?.();
    } catch (err) {
      this.error = err as Error;
      this.onerror?.();
    }
  }

  readAsArrayBuffer(blob: Blob) {
    void this.run(() => blob.arrayBuffer());
  }

  readAsText(blob: Blob) {
    void this.run(() => blob.text());
  }
}

if (typeof (globalThis as { FileReader?: unknown }).FileReader === 'undefined') {
  (globalThis as { FileReader?: unknown }).FileReader = NodeFileReader;
}

const FIXTURE_TEXT =
  'The Lighthouse\n\nShe thought, I must leave, but he refused.\n\nSecond paragraph here.';

function realDocFile(): File {
  const b64 = readFileSync(
    join(process.cwd(), 'src', 'test', 'fixtures', 'minimal.doc.b64'),
    'utf-8',
  ).trim();
  return new File([Buffer.from(b64, 'base64')], 'minimal.doc', {
    type: 'application/msword',
  });
}

describe('browser legacy Word import', () => {
  it('extracts the full text of a real legacy .doc through the app parser', async () => {
    await expect(parseDocFile(realDocFile())).resolves.toBe(FIXTURE_TEXT);
  });

  it('rejects a corrupt DOC with an actionable error instead of a startup crash', async () => {
    const file = new File([new Uint8Array(512)], 'corrupt.doc', {
      type: 'application/msword',
    });
    await expect(parseDocFile(file)).rejects.toThrow('Unsupported or encrypted legacy .doc file');
  });
});