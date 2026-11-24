import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppState } from '../dovepress/types';

const fakeNative = vi.hoisted(() => ({
  disk: new Map<string, string>(),
  writes: [] as string[],
  native: true,
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => fakeNative.native,
  },
}));

vi.mock('@capacitor/filesystem', () => ({
  Filesystem: {
    writeFile: (opts: { path: string; directory: string; data: string }) => {
      const key = `${opts.directory}/${opts.path}`;
      fakeNative.disk.set(key, opts.data);
      fakeNative.writes.push(opts.data);
      return Promise.resolve();
    },
    readFile: (opts: { path: string; directory: string }) => {
      const key = `${opts.directory}/${opts.path}`;
      const data = fakeNative.disk.get(key);
      if (data === undefined) {
        return Promise.reject(new Error(`File does not exist: ${key}`));
      }
      return Promise.resolve({ data });
    },
  },
  Directory: { Documents: 'Documents' },
  Encoding: { UTF8: 'utf8' },
}));

// Only `rawText` matters here: saveNativeState() serializes whatever state it
// is handed, and the test distinguishes saves by that field.
function mkState(rawText: string): AppState {
  return { rawText } as unknown as AppState;
}

/** WORKER FIX (F-6) — bounded poll on the OBSERVED write count. The model's
 * version targeted `writes.length + 1`, which throws at call sites where the
 * expected write has ALREADY landed (test 1: the v3 write is there by t=501;
 * test 2's first check expects exactly 1). Callers pass the EXACT count they
 * expect. Advances fake timers between iterations so the 500 ms debounce can
 * actually fire, and fails with a clear message instead of hanging if the
 * write never arrives. Call it ONLY inside the window where a write is
 * expected (i.e. after the debounce time has been advanced): advancing timers
 * here would otherwise fire the debounce early and invalidate the "no write
 * before 500 ms" assertions. */
async function waitForWrites(expected: number): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    if (fakeNative.writes.length >= expected) return;
    await vi.advanceTimersByTimeAsync(25);
  }
  throw new Error(
    `native write never arrived (bounded poll exhausted; expected ${expected} write(s), saw ${fakeNative.writes.length})`,
  );
}

/** F-5/F-6 — DETERMINISTIC warm-up (replaces the polling race guard and its
 * irreproducible "probe" folklore): one sequential `await import()` per
 * external module BEFORE any code under test runs, so no concurrent import can
 * race Vitest's mock and pin the wrong module instance. `@capacitor/filesystem`
 * is warmed too (F-6): the write path's first dynamic import of it must not
 * resolve inside a test. The code under test still awaits the (now cached)
 * dynamic import, so the debounce and write-dedup logic stay exercised. */
async function settleNative(): Promise<void> {
  fakeNative.native = true;
  await import('@capacitor/core');
  await import('@capacitor/filesystem');
}

describe('native save debounce', () => {
  beforeEach(() => {
    // Fresh module per test: pendingState / debounceTimer / inFlightWrite /
    // the load hold are module-level and must not leak between tests.
    vi.resetModules();
    vi.useFakeTimers();
    fakeNative.disk.clear();
    fakeNative.writes.length = 0;
    fakeNative.native = true;
  });

  afterEach(() => {
    // Restore real timers so later test files are never starved by a faked clock.
    vi.useRealTimers();
    vi.resetModules();
  });

  it('coalesces rapid saves into ONE filesystem write carrying the LATEST state', async () => {
    await settleNative();
    const { saveNativeState } = await import('../dovepress/nativeStorage');

    await saveNativeState(mkState('v1'));
    await vi.advanceTimersByTimeAsync(100);
    await saveNativeState(mkState('v2'));
    await vi.advanceTimersByTimeAsync(100);
    await saveNativeState(mkState('v3'));

    await vi.advanceTimersByTimeAsync(299); // t = 499 ms — inside the window
    expect(fakeNative.writes).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(2); // t = 501 ms — window elapsed
    await waitForWrites(1);

    expect(fakeNative.writes).toHaveLength(1);
    expect((JSON.parse(fakeNative.writes[0] as string) as { rawText?: string }).rawText).toBe('v3');
  });

  it('saves in separate debounce windows produce two writes', async () => {
    await settleNative();
    const { saveNativeState } = await import('../dovepress/nativeStorage');

    await saveNativeState(mkState('w1'));
    await vi.advanceTimersByTimeAsync(600);
    await waitForWrites(1);
    expect(fakeNative.writes).toHaveLength(1);

    await saveNativeState(mkState('w2'));
    await vi.advanceTimersByTimeAsync(600);
    await waitForWrites(2);

    expect(fakeNative.writes).toHaveLength(2);
    expect((JSON.parse(fakeNative.writes[1] as string) as { rawText?: string }).rawText).toBe('w2');
  });
});
