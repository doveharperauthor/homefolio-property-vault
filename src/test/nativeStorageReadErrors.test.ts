import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppState } from '../dovepress/types';

// F-9(a)/(b): non-"missing" read errors and a rejecting `@capacitor/filesystem`
// IMPORT must both release the write hold. External boundaries only; real
// loadNativeState()/saveNativeState()/flushNativeSave() under test. Lazy
// `vi.doMock` factories (as in hapticsImportFailure.test.ts) so a throwing
// factory surfaces at import-await time, not at collection time.
const boundary = vi.hoisted(() => ({
  writes: [] as Array<{ path: string; data: string }>,
}));

function makeFilesystemModule(mode: 'missing' | 'permission') {
  return {
    Filesystem: {
      readFile: async (): Promise<{ data: string }> => {
        if (mode === 'permission') {
          throw new Error('permission denied');
        }
        throw new Error('File does not exist: dovepress_state.json');
      },
      writeFile: async (opts: { path: string; data: string }): Promise<void> => {
        boundary.writes.push({ path: opts.path, data: opts.data });
      },
    },
    Directory: { Documents: 'DOCUMENTS' },
    Encoding: { UTF8: 'UTF8' },
  };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function expectFlushResolvesPromptly(flush: Promise<void>): Promise<'flush'> {
  const outcome = await Promise.race([
    flush.then(() => 'flush' as const),
    sleep(200).then(() => 'timeout' as const),
  ]);
  expect(outcome).toBe('flush');
  return 'flush';
}

describe('native load errors release the write hold', () => {
  beforeEach(() => {
    vi.resetModules();
    boundary.writes.length = 0;
  });

  afterEach(() => {
    vi.doUnmock('@capacitor/core');
    vi.doUnmock('@capacitor/filesystem');
    vi.resetModules();
  });

  it('a non-missing read error resolves null, writes no corrupt backup, and releases the hold', async () => {
    vi.doMock('@capacitor/core', () => ({
      Capacitor: { isNativePlatform: () => true },
    }));
    vi.doMock('@capacitor/filesystem', () => makeFilesystemModule('permission'));

    const { loadNativeState, saveNativeState, flushNativeSave } = await import('../dovepress/nativeStorage');

    await expect(loadNativeState()).resolves.toBeNull();
    // No corrupt backup: the bytes were never read, so nothing is preserved
    // under a dovepress_corrupt_* path.
    expect(boundary.writes.filter((w) => w.path.startsWith('dovepress_corrupt_'))).toEqual([]);

    // Hold released: a flush must complete promptly and a later save must land.
    const state = { rawText: 'AFTER-ERROR' } as AppState;
    void saveNativeState(state);
    await expectFlushResolvesPromptly(flushNativeSave());
    const landed = boundary.writes.filter((w) => w.path === 'dovepress_state.json');
    expect(landed.some((w) => (JSON.parse(w.data) as { rawText?: string }).rawText === 'AFTER-ERROR')).toBe(true);
  });

  it('a rejecting filesystem import rejects the load and releases the hold via finally', async () => {
    // Verified in readNativeState: the `await import('@capacitor/filesystem')`
    // sits OUTSIDE any try, so an import failure propagates out of
    // loadNativeState() and the `finally` releases the hold.
    vi.doMock('@capacitor/core', () => ({
      Capacitor: { isNativePlatform: () => true },
    }));
    vi.doMock('@capacitor/filesystem', async () => {
      throw new Error('filesystem module failed to load');
    });

    const { loadNativeState, saveNativeState, flushNativeSave } = await import('../dovepress/nativeStorage');

    // Vitest wraps a throwing mock factory in its own "[vitest] There was an
    // error when mocking a module" error; the real import failure is the cause.
    // Asserting on the cause proves the IMPORT itself rejected (not the read).
    let caught: unknown = null;
    try {
      await loadNativeState();
    } catch (err) {
      caught = err;
    }
    expect(caught).not.toBeNull();
    const cause = (caught as { cause?: unknown }).cause;
    expect(cause instanceof Error ? cause.message : String(cause ?? '')).toContain(
      'filesystem module failed to load',
    );

    const state = { rawText: 'AFTER-REJECTION' } as AppState;
    void saveNativeState(state);
    await expectFlushResolvesPromptly(flushNativeSave());
  });
});
