import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const SRC_ROOT = path.resolve(__dirname, '..', 'dovepress');

const NATIVE_DIALOG_PATTERNS: Array<{ name: string; regex: RegExp; local?: string }> = [
  { name: 'window.confirm', regex: /window\.confirm\s*\(/ },
  { name: 'window.alert', regex: /window\.alert\s*\(/ },
  { name: 'window.prompt', regex: /window\.prompt\s*\(/ },
  // Bare calls only count when the file does NOT declare a local binding of
  // that name (e.g. PromptPopover's local `const confirm = ...` is not a
  // native dialog). Without this, every dialog component false-positives.
  { name: 'bare confirm(', regex: /(?<!window\.)(?<![\w.])confirm\s*\(/, local: 'confirm' },
  { name: 'bare alert(', regex: /(?<!window\.)(?<![\w.])alert\s*\(/, local: 'alert' },
  { name: 'bare prompt(', regex: /(?<!window\.)(?<![\w.])prompt\s*\(/, local: 'prompt' },
];

function declaresLocal(contents: string, name: string): boolean {
  return new RegExp(`(?:const|let|var|function)\\s+${name}\\b|import[^;]*\\b${name}\\b`).test(contents);
}

function collectSourceFiles(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'test' || entry.name === 'node_modules') continue;
      files.push(...collectSourceFiles(full));
    } else if (
      (entry.name.endsWith('.tsx') || entry.name.endsWith('.ts')) &&
      !entry.name.endsWith('.test.ts') &&
      !entry.name.endsWith('.test.tsx')
    ) {
      files.push(full);
    }
  }
  return files;
}

describe('native dialog audit', () => {
  const files = collectSourceFiles(SRC_ROOT);

  it('found source files to audit', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it('includes the key panel files', () => {
    const basenames = files.map((f) => path.basename(f));
    expect(basenames).toContain('ThemesPanel.tsx');
    expect(basenames).toContain('ChaptersPanel.tsx');
    expect(basenames).toContain('FontManager.tsx');
  });

  for (const file of collectSourceFiles(SRC_ROOT)) {
    const rel = path.relative(SRC_ROOT, file);
    it(`${rel} contains no native dialog calls`, () => {
      const contents = fs.readFileSync(file, 'utf8');
      const offenders: string[] = [];
      for (const { name, regex, local } of NATIVE_DIALOG_PATTERNS) {
        if (!regex.test(contents)) continue;
        if (local && declaresLocal(contents, local)) continue;
        offenders.push(name);
      }
      expect(offenders, `${rel} uses native dialog(s): ${offenders.join(', ')}`).toEqual([]);
    });
  }
});
