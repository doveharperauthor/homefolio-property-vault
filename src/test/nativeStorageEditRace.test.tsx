import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppState } from '../dovepress/types';

// F-10: NOTHING from application code is statically imported here.
// vi.resetModules() only affects SUBSEQUENT dynamic imports, so mixing a fresh
// store module with a stale AppProvider (or vice versa) breaks context
// identity ("useAppDispatch must be used within AppProvider"). Every module is
// therefore drawn from ONE fresh graph per test (see freshGraph below), and the
// mock factories hold per-run state on `fakeNative`, which beforeEach resets.

const fakeNative = vi.hoisted(() => ({
  native: true,
  deferReads: false,
  pendingReads: [] as Array<{ resolve: (value: { data: string }) => void; reject: (error: Error) => void }>,
  writes: [] as Array<string>,
  disk: new Map<string, string>(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => fakeNative.native },
}));

vi.mock('@capacitor/filesystem', () => ({
  Filesystem: {
    readFile: (opts: { path: string }): Promise<{ data: string }> => {
      if (fakeNative.deferReads) {
        return new Promise((resolve, reject) => {
          fakeNative.pendingReads.push({ resolve, reject });
        });
      }
      const raw = fakeNative.disk.get(opts.path);
      if (raw === undefined) {
        return Promise.reject(new Error(`File does not exist: ${opts.path}`));
      }
      return Promise.resolve({ data: raw });
    },
    writeFile: (opts: { path: string; data: string }): Promise<void> => {
      fakeNative.writes.push(opts.data);
      fakeNative.disk.set(opts.path, opts.data);
      return Promise.resolve();
    },
  },
  Directory: { Documents: 'DOCUMENTS' },
  Encoding: { UTF8: 'UTF8' },
}));

type Graph = {
  AppProvider: typeof import('../dovepress/store').AppProvider;
  useAppDispatch: typeof import('../dovepress/store').useAppDispatch;
  logger: typeof import('../dovepress/logger').logger;
  loadNativeState: typeof import('../dovepress/nativeStorage').loadNativeState;
  saveNativeState: typeof import('../dovepress/nativeStorage').saveNativeState;
  flushNativeSave: typeof import('../dovepress/nativeStorage').flushNativeSave;
};

async function freshGraph(): Promise<Graph> {
  const store = await import('../dovepress/store');
  const nativeStorage = await import('../dovepress/nativeStorage');
  const { logger } = await import('../dovepress/logger');
  return {
    AppProvider: store.AppProvider,
    useAppDispatch: store.useAppDispatch,
    logger,
    loadNativeState: nativeStorage.loadNativeState,
    saveNativeState: nativeStorage.saveNativeState,
    flushNativeSave: nativeStorage.flushNativeSave,
  };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** F-5/F-6 — DETERMINISTIC warm-up (replaces the old polling guard and its
 * "probe" folklore): one sequential `await import()` per external module
 * BEFORE any code under test runs, so no concurrent import can race Vitest's
 * mock. `@capacitor/filesystem` is warmed too (F-6) so its first dynamic
 * import never resolves inside a test. The code under test still awaits the
 * (now cached) dynamic import, so the debounce and write-dedup stay exercised. */
async function settleNative(): Promise<void> {
  fakeNative.native = true;
  await import('@capacitor/core');
  await import('@capacitor/filesystem');
}

function resolvePendingRead(payload: unknown) {
  const data = JSON.stringify(payload);
  for (const read of fakeNative.pendingReads.splice(0)) {
    read.resolve({ data });
  }
}

function rejectPendingReadMissing(key: string) {
  for (const read of fakeNative.pendingReads.splice(0)) {
    read.reject(new Error(`File does not exist: ${key}`));
  }
}

function writtenRawTexts(): Array<string | undefined> {
  return fakeNative.writes.map((raw) => (JSON.parse(raw) as { rawText?: string }).rawText);
}

function makeEditProbe(graph: Graph, onReady: (dispatch: ReturnType<Graph['useAppDispatch']>) => void) {
  function EditProbe() {
    onReady(graph.useAppDispatch());
    return null;
  }
  return EditProbe;
}

describe('native edit-before-load race', () => {
  beforeEach(() => {
    localStorage.clear();
    fakeNative.disk.clear();
    fakeNative.writes.length = 0;
    fakeNative.pendingReads.length = 0;
    fakeNative.native = true;
    fakeNative.deferReads = false;
    vi.resetModules();
  });

  afterEach(() => {
    cleanup();
    vi.resetModules();
  });

  it('seeded localStorage: the pre-load edit survives a stale native snapshot', async () => {
    const graph = await freshGraph();
    await settleNative();
    localStorage.setItem('dovepress-state', JSON.stringify({ rawText: 'LOCAL', lastSaved: 5000 }));
    fakeNative.deferReads = true;
    fakeNative.disk.set('dovepress_state.json', JSON.stringify({ rawText: 'NATIVE-BACKUP', lastSaved: 0 }));

    let edit!: () => void;
    const Probe = makeEditProbe(graph, (dispatch) => {
      edit = () => dispatch({ type: 'SET_RAW_TEXT', payload: 'EDITED' });
    });
    await act(async () => {
      render(
        <graph.AppProvider>
          <Probe />
        </graph.AppProvider>,
      );
    });
    await act(async () => {
      edit();
    });
    expect(fakeNative.writes).toEqual([]);

    resolvePendingRead({ rawText: 'NATIVE-BACKUP', lastSaved: 0 });
    await sleep(10);
    await graph.flushNativeSave();

    expect(writtenRawTexts()).not.toContain('NATIVE-BACKUP');
    expect(writtenRawTexts()).toContain('EDITED');
  });

  it('purged localStorage: the first disk write after release is the native restore', async () => {
    // F-4: this test exists to break if the restore-preload
    // `saveNativeState(nativeState)` line in store.tsx is deleted. The pending
    // read is released OUTSIDE act() (act() would flush the RESTORE_BACKUP
    // commit and its persistence re-save before the hold's deferred
    // `setTimeout(0)` release, masking the ordering), and the assertion is on
    // the FIRST write after the release: byte-identical to the native payload,
    // which only the restore-preload can produce (the persistence effect always
    // re-stamps with Date.now()). The preload's assignment of pendingState runs
    // in microtasks (the @capacitor/core cache is already warm), i.e. before
    // the release macrotask — so the parked flush writes it first.
    // NOTE: if this test ever fails with the preload line PRESENT, React's
    // commit beat the release in this environment and the byte-exact claim
    // must be reworded (the rawText assertion below still holds).
    const graph = await freshGraph();
    await settleNative();
    localStorage.clear();
    fakeNative.deferReads = true;
    const nativeState = { rawText: 'NATIVE-BACKUP', lastSaved: 1234567890 };
    fakeNative.disk.set('dovepress_state.json', JSON.stringify(nativeState));

    let edit!: () => void;
    const Probe = makeEditProbe(graph, (dispatch) => {
      edit = () => dispatch({ type: 'SET_RAW_TEXT', payload: 'EDITED' });
    });
    await act(async () => {
      render(
        <graph.AppProvider>
          <Probe />
        </graph.AppProvider>,
      );
    });
    await act(async () => {
      edit();
    });
    // Let the 500 ms debounce fire so a flush PARKS on the load hold: its
    // write must happen the moment the hold releases.
    await act(async () => {
      await sleep(520);
    });
    expect(fakeNative.writes).toEqual([]);

    // Release the read OUTSIDE act().
    resolvePendingRead(nativeState);
    await sleep(10);

    expect(fakeNative.writes.length).toBeGreaterThan(0);
    expect(writtenRawTexts()[0]).toBe('NATIVE-BACKUP');
    expect(JSON.parse(fakeNative.writes[0] as string)).toEqual(nativeState);
    await graph.flushNativeSave();
  });

  it('module-level ordering: the preload replacement lands before the deferred release', async () => {
    // F-4 mechanism proof (deterministic, no React involved): the store
    // continuation is mirrored by `.then((s) => { if (s) void saveNativeState(s); })`
    // and the pending read is deferred. Microtasks run before the hold's
    // `setTimeout(0)` release, so the replacement snapshot — not the superseded
    // one — is what the parked flush writes first.
    const graph = await freshGraph();
    await settleNative();
    fakeNative.deferReads = true;
    const nativeState = { rawText: 'NATIVE-BACKUP', lastSaved: 1234567890 };

    const load = graph.loadNativeState().then((s) => {
      if (s) void graph.saveNativeState(s);
    });
    void graph.saveNativeState({ rawText: 'EDITED' } as AppState);
    await sleep(520);
    expect(fakeNative.writes).toEqual([]);

    resolvePendingRead(nativeState);
    await load;
    await sleep(10);

    expect(fakeNative.writes.length).toBe(1);
    expect(JSON.parse(fakeNative.writes[0] as string)).toEqual(nativeState);
  });

  it('missing native file: no restore; the pre-load edit is written', async () => {
    const graph = await freshGraph();
    await settleNative();
    localStorage.setItem('dovepress-state', JSON.stringify({ rawText: 'LOCAL', lastSaved: 5000 }));
    fakeNative.deferReads = true;

    let edit!: () => void;
    const Probe = makeEditProbe(graph, (dispatch) => {
      edit = () => dispatch({ type: 'SET_RAW_TEXT', payload: 'EDITED' });
    });
    await act(async () => {
      render(
        <graph.AppProvider>
          <Probe />
        </graph.AppProvider>,
      );
    });
    await act(async () => {
      edit();
    });

    rejectPendingReadMissing('dovepress_state.json');
    await sleep(10);
    await graph.flushNativeSave();

    expect(writtenRawTexts()).not.toContain('NATIVE-BACKUP');
    expect(writtenRawTexts()).toContain('EDITED');
  });
});
