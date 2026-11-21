import { nodePolyfills } from 'vite-plugin-node-polyfills';
import type { Plugin } from 'vite';

// This package returns global aliases/injection from its config hook. Move
// those settings into client only; applyToEnvironment alone does not scope config.
export function browserPolyfills(): Plugin[] {
  let aliases: Record<string, string> = {};
  const plugins = nodePolyfills({
    include: ['buffer', 'stream', 'events', 'util', 'process'],
    globals: { Buffer: true, global: true, process: true },
  }).map((plugin) => {
    const originalConfig = plugin.config;
    const handler = typeof originalConfig === 'function' ? originalConfig : originalConfig?.handler;
    return {
      ...plugin,
      applyToEnvironment: (environment: { name: string }) => environment.name === 'client',
      ...(handler ? {
        async config(config, env) {
          const polyfillConfig = await handler.call(this, config, env);
          if (!polyfillConfig) return;
          // Dev dependency optimization consumes global aliases. Production
          // must instead resolve them through the client-only plugin below.
          if (env.command === 'serve') return polyfillConfig;
          const { resolve, optimizeDeps, build } = polyfillConfig;
          if (resolve?.alias) {
            aliases = Object.fromEntries(Object.entries(resolve.alias).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
          }
          return {
            environments: {
              client: {
                ...(optimizeDeps ? { optimizeDeps } : {}),
                ...(build ? { build } : {}),
              },
            },
          };
        },
      } satisfies Partial<Plugin> : {}),
    };
  });
  return [...plugins, {
    name: 'dovepress:client-polyfill-aliases',
    enforce: 'pre',
    applyToEnvironment: (environment) => environment.name === 'client',
    async resolveId(source, importer, options) {
      const replacement = aliases[source];
      if (!replacement) return;
      return this.resolve(replacement, importer, { ...options, skipSelf: true });
    },
  }];
}