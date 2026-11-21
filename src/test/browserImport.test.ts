import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { Buffer } from 'buffer';
import { parseDocFile } from '../dovepress/parsers/docParser';

describe('browser legacy Word import', () => {
  it('initializes the OLE header with a browser-provided Buffer', () => {
    const source = readFileSync('node_modules/word-extractor/lib/ole-header.js', 'utf8');
    // A browser has no Node Buffer; emulate the bundler-injected local import.
    const compiled = 'const Buffer = browserBuffer;\n' + source;
    const sandbox = { browserBuffer: Buffer, module: { exports: {} } };
    vm.runInNewContext(compiled, sandbox);
    const Header = sandbox.module.exports as new () => { load(buffer: Buffer): boolean };
    const header = new Header();
    expect(header.load(Buffer.alloc(512))).toBe(false);
    const valid = Buffer.alloc(512);
    Buffer.from('D0CF11E0A1B11AE1', 'hex').copy(valid);
    expect(header.load(valid)).toBe(true);
  });

  it('rejects a corrupt DOC with an actionable error instead of a startup crash', async () => {
    const file = { arrayBuffer: async () => new ArrayBuffer(512) } as File;
    await expect(parseDocFile(file)).rejects.toThrow('Unsupported or encrypted legacy .doc file');
  });
});