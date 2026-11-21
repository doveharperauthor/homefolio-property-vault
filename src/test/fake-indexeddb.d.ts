// fake-indexeddb ships auto.d.ts but its package.json "exports" map blocks
// TypeScript from resolving it; the runtime import works fine.
declare module 'fake-indexeddb/auto';
