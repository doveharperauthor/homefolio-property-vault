import { existsSync, readFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import vm from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import { build, resolveConfig } from 'vite';
import { browserPolyfills } from '../../config/browserPolyfills';

const tmpDir = join(process.cwd(), 'src', 'test', '__tmp-polyfill-entry');
const nodeRequire = createRequire(import.meta.url);

async function injectedBufferPath(): Promise<string> {
  const config = await resolveConfig({
    configFile: false,
    plugins: browserPolyfills(),
    environments: { client: {}, ssr: {}, nitro: {} },
  }, 'build');
  const injected = config.environments['client']?.build.rollupOptions.transform?.inject?.['Buffer'];
  const injectedSource = Array.isArray(injected) ? injected[0] : injected;
  return nodeRequire.resolve(injectedSource as string);
}

describe('browser polyfill environment isolation', () => {
  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });
  it('keeps buffer aliases and injection out of server and Nitro builds', async () => {
    const config = await resolveConfig({
      configFile: false,
      plugins: browserPolyfills(),
      environments: { client: {}, ssr: {}, nitro: {} },
    }, 'build');
    const client = config.environments['client'];
    const injected = client?.build.rollupOptions.transform?.inject?.['Buffer'];
    const injectedSource = Array.isArray(injected) ? injected[0] : injected;
    expect(typeof injectedSource).toBe('string');
    const resolved = nodeRequire.resolve(injectedSource as string);
    expect(existsSync(resolved)).toBe(true);
    expect(resolved).toContain('vite-plugin-node-polyfills/shims/buffer');
    for (const name of ['ssr', 'nitro']) {
      const environment = config.environments[name];
      expect(environment).toBeDefined();
      expect(environment?.build.rollupOptions.transform?.inject).toBeUndefined();
    }
  });

  it('bundles a working Buffer polyfill into the client build', async () => {
    mkdirSync(tmpDir, { recursive: true });
    const entry = join(tmpDir, 'entry.mjs');
    writeFileSync(entry, [
      "import { Buffer } from 'buffer';",
      "export const ok = typeof Buffer !== 'undefined' && Buffer.from('aGVsbG8=', 'base64').toString() === 'hello';",
      "export const isRealBuffer = Buffer.isBuffer(Buffer.from('x'));",
      '',
    ].join('\n'));

    const built = await build({
      configFile: false,
      plugins: browserPolyfills(),
      logLevel: 'silent',
      build: { write: false, lib: { entry, formats: ['cjs'] } },
    }) as unknown as
      | { output: { type: string; code?: string }[] }
      | { output: { type: string; code?: string }[] }[];
    const outputs = Array.isArray(built) ? built : [built];
    const code = outputs.flatMap((o) => o.output).find((item) => item.type === 'chunk')?.code;
    expect(typeof code).toBe('string');
    const bundle = code as string;

    // Distinctive implementation marker taken from the injected polyfill shim source.
    const shimPath = await injectedBufferPath();
    expect(existsSync(shimPath)).toBe(true);
    const marker = readFileSync(shimPath, 'utf8').match(/['"]([A-Za-z0-9+/]{64})['"]/)?.[1];
    expect(marker).toBeTruthy();
    expect(bundle).toContain(marker as string);
    expect(bundle).not.toMatch(/require\(\s*['"](node:)?buffer['"]\s*\)/);

    const sandbox: Record<string, unknown> = { module: { exports: {} } };
    sandbox['exports'] = (sandbox['module'] as { exports: unknown }).exports;
    vm.runInNewContext(bundle, sandbox);
    const exported = (sandbox['module'] as { exports: { ok: boolean; isRealBuffer: boolean } }).exports;
    expect(exported.ok).toBe(true);
    expect(exported.isRealBuffer).toBe(true);
  });
});