import { describe, expect, it } from 'vitest';
import { resolveConfig } from 'vite';
import { browserPolyfills } from '../../config/browserPolyfills';

describe('browser polyfill environment isolation', () => {
  it('keeps buffer aliases and injection out of server and Nitro builds', async () => {
    const config = await resolveConfig({
      configFile: false,
      plugins: browserPolyfills(),
      environments: { client: {}, ssr: {}, nitro: {} },
    }, 'build');
    const client = config.environments['client'];
    expect(client?.build.rollupOptions.transform?.inject).toHaveProperty('Buffer');
    expect(config.resolve.alias.some((alias) => alias.find === 'buffer' || alias.find === 'node:buffer')).toBe(false);
    for (const name of ['ssr', 'nitro']) {
      const environment = config.environments[name];
      expect(environment).toBeDefined();
      expect(environment?.build.rollupOptions.transform?.inject).toBeUndefined();
    }
  });
});