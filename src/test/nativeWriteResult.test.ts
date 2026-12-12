import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppState } from '../dovepress/types';
import type { NativeWriteResult } from '../dovepress/nativeStorage';

interface WriteGate {
  succeed: () => void;
  fail: (err: Error) => void;
}

const fakeNative = vi.hoisted(() => ({
  disk: new Map<string, string>(),
  // Every payload the bridge was asked to write, in call order (whether or
  // not the write later succeeds).
  writes: [] as string[],
  native: true,
  // Makes the dynamic import of @capacitor/core reject (probe null path).
  coreImportError: null as Error | null,
  // Makes Capacitor.isNativePlatform() throw (bridge unavailable, same null path).
  platformError: null as Error | null,
  // Makes every ungated Filesystem.writeFile reject with this error.
  writeError: null as Error | null,
  // When true, each writeFile parks until the test settles its gate.
  gated: false,
  gates: [] as WriteGate[],
}));

vi.mock('@capacitor/core', () => {
  if (fakeNative.coreImportError !== null) {
    throw fakeNative.coreImportError;
  }
  return {
    Capacitor: {
      isNativePlatform: () => {
        if (fakeNative.platformError !== null) {
          throw fakeNative.platformError;
        }
        return fakeNative.native;
      },
    },
  };
});

vi.mock('@capacitor/filesystem', () => ({
  Filesystem: {
    writeFile: (opts: { path: string; directory: string; data: string }) => {
      const key = `${opts.directory}/${opts.path}`;
      fakeNative.writes.push(opts.data);
      const commit = (): void => {
        fakeNative.disk.set(key, opts.data);
      };
      if (fakeNative.gated) {
        return new Promise<void>((resolve, reject) => {
          fakeNative.gates.push({
            succeed: () => {
              commit();
              resolve();
            },
            fail: (err) => reject(err),
          });
        });
      }
      if (fakeNative.writeError !== null) {
        return Promise.reject(fakeNative.writeError);
      }
      commit();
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

// Mirrors SAVE_DEBOUNCE_MS in nativeStorage.ts (not exported).
const DEBOUNCE_MS = 500;
const STATE_KEY = 'Documents/dovepress_state.json';

type NativeStorage = typeof import('../dovepress/nativeStorage');

// Only `rawText` matters: saves are told apart by that field.
function mkState(rawText: string): AppState {
  return { rawText } as unknown as AppState;
}

/** rawText of every payload the bridge received, in call order. */
function written(): string[] {
  return fakeNative.writes.map((w) => (JSON.parse(w) as { rawText: string }).rawText);
}

function onDisk(): string | undefined {
  const raw = fakeNative.disk.get(STATE_KEY);
  return raw === undefined ? undefined : (JSON.parse(raw) as { rawText: string }).rawText;
}

/** Records every result delivered to one saveNativeState() caller. */
function recorder(): { results: NativeWriteResult[]; cb: (r: NativeWriteResult) => void } {
  const results: NativeWriteResult[] = [];
  return { results, cb: (r) => results.push(r) };
}

/** Bounded poll that advances fake timers. Use only where advancing time
 * cannot fire a debounce the test still asserts on. */
async function until(cond: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    if (cond()) return;
    await vi.advanceTimersByTimeAsync(25);
  }
  throw new Error(`bounded poll exhausted waiting for ${what}`);
}

/** Sequential warm-up of both bridge modules before code under test runs
 * (same rationale as nativeStorageDebounce.test.ts). */
async function settleNative(): Promise<void> {
  fakeNative.native = true;
  await import('@capacitor/core');
  await import('@capacitor/filesystem');
}

async function loadModule(): Promise<NativeStorage> {
  return import('../dovepress/nativeStorage');
}

describe('native write results (NativeWriteResult contract)', () => {
  beforeEach(() => {
    // Fresh module per test: the write queue and load hold are module-level.
    vi.resetModules();
    vi.useFakeTimers();
    fakeNative.disk.clear();
    fakeNative.writes.length = 0;
    fakeNative.native = true;
    fakeNative.coreImportError = null;
    fakeNative.platformError = null;
    fakeNative.writeError = null;
    fakeNative.gated = false;
    fakeNative.gates.length = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.resetModules();
  });

  describe('web platform', () => {
    it('reports skipped immediately and never reaches the bridge', async () => {
      await settleNative();
      fakeNative.native = false;
      const ns = await loadModule();
      const rec = recorder();

      await ns.saveNativeState(mkState('web'), rec.cb);

      expect(rec.results).toStrictEqual([{ ok: true, skipped: true }]);

      // Nothing was queued: neither a flush nor the debounce window writes or
      // re-delivers anything.
      await ns.flushNativeSave();
      await vi.advanceTimersByTimeAsync(DEBOUNCE_MS + 100);
      expect(fakeNative.writes).toEqual([]);
      expect(rec.results).toHaveLength(1);
    });
  });

  describe('native platform, bridge write succeeds', () => {
    it('reports ok without skipped once the write lands', async () => {
      await settleNative();
      const ns = await loadModule();
      const rec = recorder();

      await ns.saveNativeState(mkState('v1'), rec.cb);
      // Queued behind the debounce: not settled yet.
      expect(rec.results).toEqual([]);

      await ns.flushNativeSave();

      expect(written()).toEqual(['v1']);
      expect(onDisk()).toBe('v1');
      // toStrictEqual also rejects a present-but-undefined `skipped` key.
      expect(rec.results).toStrictEqual([{ ok: true }]);
    });
  });

  describe('platform probe null path', () => {
    // The @capacitor/core import-rejection case funnels through the same
    // probeNativePlatform catch as the bridge-throws case below
    // (loadCapacitorCore propagates the rejection; the probe maps it to
    // { native: null } -> { ok: false }). It has no separate test: the
    // hoisted vi.mock factory result is cached across resetModules in this
    // runner, so a throwing factory cannot be made to reject the import
    // mid-file (verified 2026-12-11).

    it('reports failed, never skipped, when the bridge throws during the probe', async () => {
      await settleNative();
      fakeNative.platformError = new Error('bridge unavailable');
      const ns = await loadModule();
      const rec = recorder();

      await ns.saveNativeState(mkState('lost'), rec.cb);

      expect(rec.results).toStrictEqual([
        {
          ok: false,
          message: expect.stringMatching(/Could not detect the platform.*bridge unavailable/),
        },
      ]);
      await ns.flushNativeSave();
      expect(fakeNative.writes).toEqual([]);
    });
  });

  describe('bridge write rejects', () => {
    it('reports ok: false with the bridge error message and never throws', async () => {
      await settleNative();
      fakeNative.writeError = new Error('ENOSPC: disk full');
      const ns = await loadModule();
      const rec = recorder();

      await expect(ns.saveNativeState(mkState('v1'), rec.cb)).resolves.toBeUndefined();
      await expect(ns.flushNativeSave()).resolves.toBeUndefined();

      expect(written()).toEqual(['v1']);
      expect(onDisk()).toBeUndefined();
      expect(rec.results).toStrictEqual([{ ok: false, message: 'ENOSPC: disk full' }]);
    });
  });

  describe('coalescing at the flush swap point', () => {
    it('writes only the latest payload and gives every caller that write result', async () => {
      await settleNative();
      const ns = await loadModule();
      const a = recorder();
      const b = recorder();
      const c = recorder();

      await ns.saveNativeState(mkState('v1'), a.cb);
      await ns.saveNativeState(mkState('v2'), b.cb);
      await ns.saveNativeState(mkState('v3'), c.cb);

      // The debounce runs from the first call and is not extended by later ones.
      await vi.advanceTimersByTimeAsync(DEBOUNCE_MS - 1);
      expect(fakeNative.writes).toEqual([]);
      expect([a.results, b.results, c.results]).toEqual([[], [], []]);

      await vi.advanceTimersByTimeAsync(1);
      // The debounce flush has already swapped; this awaits its write.
      await ns.flushNativeSave();

      expect(written()).toEqual(['v3']);
      expect(onDisk()).toBe('v3');
      for (const rec of [a, b, c]) {
        expect(rec.results).toStrictEqual([{ ok: true }]);
      }
    });

    it('shares one failure across tracked callers, including around untracked calls', async () => {
      await settleNative();
      fakeNative.writeError = new Error('EIO');
      const ns = await loadModule();
      const a = recorder();
      const c = recorder();

      await ns.saveNativeState(mkState('v1'), a.cb);
      await ns.saveNativeState(mkState('v2'));
      await ns.saveNativeState(mkState('v3'), c.cb);
      await ns.flushNativeSave();

      expect(written()).toEqual(['v3']);
      expect(a.results).toStrictEqual([{ ok: false, message: 'EIO' }]);
      expect(c.results).toStrictEqual([{ ok: false, message: 'EIO' }]);
    });
  });

  describe('abandoned load (teardown drop)', () => {
    it('control: a pre-load save is written once a live load settles', async () => {
      await settleNative();
      const ns = await loadModule();
      const load = ns.loadNativeState(() => false);
      const rec = recorder();

      await ns.saveNativeState(mkState('pre-load'), rec.cb);
      await expect(load).resolves.toBeNull();
      // Load-hold release (deferred 0 ms) and the debounce both fire.
      await vi.advanceTimersByTimeAsync(DEBOUNCE_MS + 100);
      await ns.flushNativeSave();

      expect(written()).toEqual(['pre-load']);
      expect(rec.results).toStrictEqual([{ ok: true }]);
    });

    it('drops the queued snapshot and its callbacks uncalled when every load is abandoned', async () => {
      await settleNative();
      const ns = await loadModule();
      let unmounted = false;
      const load = ns.loadNativeState(() => unmounted);
      const stale = recorder();

      await ns.saveNativeState(mkState('pre-load'), stale.cb);
      // Provider torn down while the read is still in flight.
      unmounted = true;
      await expect(load).resolves.toBeNull();
      await vi.advanceTimersByTimeAsync(DEBOUNCE_MS + 100);
      await ns.flushNativeSave();

      expect(fakeNative.writes).toEqual([]);
      expect(stale.results).toEqual([]);

      // A later save is written normally and the stale callback is never
      // handed that write's result.
      const fresh = recorder();
      await ns.saveNativeState(mkState('after'), fresh.cb);
      await ns.flushNativeSave();

      expect(written()).toEqual(['after']);
      expect(fresh.results).toStrictEqual([{ ok: true }]);
      expect(stale.results).toEqual([]);
    });
  });

  describe('ordering behind a slow in-flight write', () => {
    it('serializes writes so the newer payload lands last and keeps its own result', async () => {
      await settleNative();
      fakeNative.gated = true;
      const ns = await loadModule();
      const first = recorder();
      const second = recorder();

      await ns.saveNativeState(mkState('v1'), first.cb);
      const flush1 = ns.flushNativeSave();
      await until(() => fakeNative.gates.length === 1, 'first write to reach the bridge');

      await ns.saveNativeState(mkState('v2'), second.cb);
      // Swap point: v2 and second.cb are taken now and chained behind write 1.
      const flush2 = ns.flushNativeSave();

      // Write 2 must not start while write 1 is in flight.
      await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
      expect(written()).toEqual(['v1']);
      expect(first.results).toEqual([]);
      expect(second.results).toEqual([]);

      fakeNative.gates[0]?.succeed();
      await flush1;
      expect(first.results).toStrictEqual([{ ok: true }]);
      expect(second.results).toEqual([]);
      expect(onDisk()).toBe('v1');

      await until(() => fakeNative.gates.length === 2, 'second write to reach the bridge');
      expect(second.results).toEqual([]);

      fakeNative.gates[1]?.succeed();
      await flush2;

      expect(written()).toEqual(['v1', 'v2']);
      expect(onDisk()).toBe('v2');
      expect(second.results).toStrictEqual([{ ok: true }]);
      expect(first.results).toHaveLength(1);
    });

    it('does not let an older write failure leak into the newer caller result', async () => {
      await settleNative();
      fakeNative.gated = true;
      const ns = await loadModule();
      const first = recorder();
      const second = recorder();

      await ns.saveNativeState(mkState('v1'), first.cb);
      const flush1 = ns.flushNativeSave();
      await until(() => fakeNative.gates.length === 1, 'first write to reach the bridge');

      await ns.saveNativeState(mkState('v2'), second.cb);
      const flush2 = ns.flushNativeSave();

      fakeNative.gates[0]?.fail(new Error('EIO'));
      await flush1;
      expect(first.results).toStrictEqual([{ ok: false, message: 'EIO' }]);
      expect(second.results).toEqual([]);

      await until(() => fakeNative.gates.length === 2, 'second write to reach the bridge');
      fakeNative.gates[1]?.succeed();
      await flush2;

      expect(onDisk()).toBe('v2');
      expect(second.results).toStrictEqual([{ ok: true }]);
      expect(first.results).toHaveLength(1);
    });
  });
});
