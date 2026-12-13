import { StrictMode } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// External boundaries mocked ONLY (@capacitor/*). localStorage is the real
// jsdom one, seeded per test. Nothing in application code is mocked; the
// pre-load "edit" is a real dispatch of the real SET_RAW_TEXT action (a
// genuine document change that preserves the rest of the document), which
// is what the merge policy counts as "edited".
//
// WORKER FIX (cross-test leak, found 2026-11-23): the restore commit and its
// persistence-effect save can land ~1s AFTER a test's explicit flush (React
// does not commit the restore inside the resolving act block), arming a
// 500ms debounce timer in that test's module instance that fires during the
// NEXT test. With one shared hoisted boundary that stale write landed in the
// next test's `writes` and failed its assertions. So the boundary is
// PER-TEST: beforeEach installs a fresh object and re-registers the mocks
// (vi.doMock) closing over it, so each test's module instance writes to
// THAT test's boundary. A stale module keeps writing to its own dead
// boundary, never to the live test's. Helpers below read the module-level
// `boundary` (the current test's object).
type Boundary = {
  native: boolean;
  deferReads: boolean;
  quotaFails: boolean;
  pendingReads: Array<{ resolve: (value: { data: string }) => void; reject: (error: Error) => void }>;
  writes: Array<string>;
  disk: Map<string, string>;
};
function makeBoundary(): Boundary {
  return {
    native: true,
    deferReads: false,
    quotaFails: false,
    pendingReads: [],
    writes: [],
    disk: new Map<string, string>(),
  };
}
let boundary: Boundary = makeBoundary();

// Per-test mock registration (vi.doMock, NOT hoisted vi.mock): the mocked
// module instances are CACHED across vi.resetModules(), so a hoisted
// vi.mock factory runs once for the whole file and would pin the FIRST
// test's boundary forever. doMock re-registered in beforeEach takes effect
// for the next dynamic import, so each test's module graph gets a factory
// closing over THAT test's fresh boundary.
function registerMocks(b: Boundary): void {
  vi.doMock('@capacitor/core', () => ({
    Capacitor: { isNativePlatform: () => b.native },
  }));
  vi.doMock('@capacitor/filesystem', () => ({
    Filesystem: {
      readFile: (opts: { path: string }): Promise<{ data: string }> => {
        if (b.deferReads) {
          return new Promise((resolve, reject) => {
            b.pendingReads.push({ resolve, reject });
          });
        }
        const raw = b.disk.get(opts.path);
        if (raw === undefined) {
          return Promise.reject(new Error(`File does not exist: ${opts.path}`));
        }
        return Promise.resolve({ data: raw });
      },
      writeFile: (opts: { path: string; data: string }): Promise<void> => {
        b.writes.push(opts.data);
        b.disk.set(opts.path, opts.data);
        return Promise.resolve();
      },
    },
    Directory: { Documents: 'DOCUMENTS' },
    Encoding: { UTF8: 'UTF8' },
  }));
}

type Graph = {
  AppProvider: typeof import('../dovepress/store').AppProvider;
  useAppDispatch: typeof import('../dovepress/store').useAppDispatch;
  logger: typeof import('../dovepress/logger').logger;
  flushNativeSave: typeof import('../dovepress/nativeStorage').flushNativeSave;
  didLoadHoldTimeOut: typeof import('../dovepress/nativeStorage').didLoadHoldTimeOut;
  LOAD_HOLD_TIMEOUT_MS: typeof import('../dovepress/nativeStorage').LOAD_HOLD_TIMEOUT_MS;
};

async function freshGraph(): Promise<Graph> {
  const store = await import('../dovepress/store');
  const nativeStorage = await import('../dovepress/nativeStorage');
  const { logger } = await import('../dovepress/logger');
  return {
    AppProvider: store.AppProvider,
    useAppDispatch: store.useAppDispatch,
    logger,
    flushNativeSave: nativeStorage.flushNativeSave,
    didLoadHoldTimeOut: nativeStorage.didLoadHoldTimeOut,
    LOAD_HOLD_TIMEOUT_MS: nativeStorage.LOAD_HOLD_TIMEOUT_MS,
  };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function settleNative(): Promise<void> {
  boundary.native = true;
  await import('@capacitor/core');
  await import('@capacitor/filesystem');
}

function resolvePendingRead(payload: unknown) {
  const data = JSON.stringify(payload);
  for (const read of boundary.pendingReads.splice(0)) {
    read.resolve({ data });
  }
}

function resolveFirstPendingRead(payload: unknown) {
  const data = JSON.stringify(payload);
  const read = boundary.pendingReads.shift();
  read?.resolve({ data });
}

function writtenRawTexts(): Array<string | undefined> {
  return boundary.writes.map((raw) => (JSON.parse(raw) as { rawText?: string }).rawText);
}

function loggedText(logger: { getEntries: () => unknown[] }): string[] {
  return logger.getEntries().map((entry) => JSON.stringify(entry));
}

function makeEditProbe(graph: Graph, onReady: (dispatch: ReturnType<Graph['useAppDispatch']>) => void) {
  function EditProbe() {
    onReady(graph.useAppDispatch());
    return null;
  }
  return EditProbe;
}

const EDIT_PAYLOAD = 'PRE-LOAD-EDIT';
const POST_TIMEOUT_EDIT = 'POST-TIMEOUT-EDIT';

describe('native startup merge policy', () => {
  let realSetItem: typeof Storage.prototype.setItem;

  beforeEach(() => {
    boundary = makeBoundary();
    vi.resetModules();
    registerMocks(boundary);
    localStorage.clear();
    realSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (boundary.quotaFails) {
        // Genuine QuotaExceededError: saveToStorage() only reports quota for
        // this name (or code 22/1014); a plain Error is swallowed as a
        // non-quota failure and storageError is never set.
        const err = new Error('quota exceeded');
        err.name = 'QuotaExceededError';
        throw err;
      }
      realSetItem.call(this, key, value);
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.doUnmock('@capacitor/core');
    vi.doUnmock('@capacitor/filesystem');
    vi.resetModules();
  });

  it('restores a strictly newer native snapshot over a pre-load edit (F-2/F-3)', async () => {
    const graph = await freshGraph();
    await settleNative();
    graph.logger.clear();
    localStorage.setItem('dovepress-state', JSON.stringify({ rawText: 'LOCAL', lastSaved: 1000 }));
    boundary.disk.set('dovepress_state.json', JSON.stringify({ rawText: 'NATIVE-BACKUP', lastSaved: 2000 }));
    boundary.deferReads = true;

    let edit!: () => void;
    const Probe = makeEditProbe(graph, (dispatch) => {
      edit = () => dispatch({ type: 'SET_RAW_TEXT', payload: EDIT_PAYLOAD });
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
    expect(boundary.writes).toEqual([]);

    await act(async () => {
      resolvePendingRead({ rawText: 'NATIVE-BACKUP', lastSaved: 2000 });
      await sleep(5);
      await graph.flushNativeSave();
    });

    expect(
      loggedText(graph.logger).some((t) => t.includes('Newer native snapshot restored over pre-load edit')),
    ).toBe(true);
    expect(
      loggedText(graph.logger).some((t) => t.includes('Pre-load edit kept; native snapshot discarded')),
    ).toBe(false);
    expect(writtenRawTexts()).toContain('NATIVE-BACKUP');
  });

  it('keeps the pre-load edit when the native snapshot is older (F-2/F-3)', async () => {
    const graph = await freshGraph();
    await settleNative();
    graph.logger.clear();
    localStorage.setItem('dovepress-state', JSON.stringify({ rawText: 'LOCAL', lastSaved: 5000 }));
    boundary.disk.set('dovepress_state.json', JSON.stringify({ rawText: 'NATIVE-BACKUP', lastSaved: 2000 }));
    boundary.deferReads = true;

    let edit!: () => void;
    const Probe = makeEditProbe(graph, (dispatch) => {
      edit = () => dispatch({ type: 'SET_RAW_TEXT', payload: EDIT_PAYLOAD });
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

    await act(async () => {
      resolvePendingRead({ rawText: 'NATIVE-BACKUP', lastSaved: 2000 });
      await sleep(5);
      await graph.flushNativeSave();
    });

    // Round 30: a strictly-newer local copy now seeds native from the live
    // state (edit included) instead of discarding the native snapshot.
    expect(
      loggedText(graph.logger).some((t) => t.includes('Local copy newer than native file')),
    ).toBe(true);
    expect(writtenRawTexts()).not.toContain('NATIVE-BACKUP');
    expect(writtenRawTexts()).toContain('PRE-LOAD-EDIT');
  });

  it('exact stamp tie: local wins (F-2)', async () => {
    const graph = await freshGraph();
    await settleNative();
    graph.logger.clear();
    localStorage.setItem('dovepress-state', JSON.stringify({ rawText: 'LOCAL', lastSaved: 5000 }));
    boundary.disk.set('dovepress_state.json', JSON.stringify({ rawText: 'NATIVE-BACKUP', lastSaved: 5000 }));
    boundary.deferReads = true;

    let edit!: () => void;
    const Probe = makeEditProbe(graph, (dispatch) => {
      edit = () => dispatch({ type: 'SET_RAW_TEXT', payload: EDIT_PAYLOAD });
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

    await act(async () => {
      resolvePendingRead({ rawText: 'NATIVE-BACKUP', lastSaved: 5000 });
      await sleep(5);
      await graph.flushNativeSave();
    });

    expect(loggedText(graph.logger).some((t) => t.includes('Pre-load edit kept; native snapshot discarded'))).toBe(
      true,
    );
    expect(writtenRawTexts()).not.toContain('NATIVE-BACKUP');
  });

  it('quota-failure direction: native holds the newer document and wins (F-2)', async () => {
    const graph = await freshGraph();
    await settleNative();
    graph.logger.clear();
    localStorage.setItem('dovepress-state', JSON.stringify({ rawText: 'LOCAL', lastSaved: 1000 }));
    // From here on the local writer fails (quota) while the native writer
    // succeeds — exactly the state the recency signal must resolve.
    boundary.quotaFails = true;
    boundary.disk.set('dovepress_state.json', JSON.stringify({ rawText: 'NATIVE-BACKUP', lastSaved: 2000 }));
    boundary.deferReads = true;

    let edit!: () => void;
    const Probe = makeEditProbe(graph, (dispatch) => {
      edit = () => dispatch({ type: 'SET_RAW_TEXT', payload: EDIT_PAYLOAD });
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

    await act(async () => {
      resolvePendingRead({ rawText: 'NATIVE-BACKUP', lastSaved: 2000 });
      await sleep(5);
      await graph.flushNativeSave();
    });

    expect(
      loggedText(graph.logger).some((t) => t.includes('Newer native snapshot restored over pre-load edit')),
    ).toBe(true);
    expect(writtenRawTexts()).toContain('NATIVE-BACKUP');
  });

  it('post-timeout edits survive a late native restore (F-1)', async () => {
    const graph = await freshGraph();
    await settleNative();
    graph.logger.clear();
    localStorage.setItem('dovepress-state', JSON.stringify({ rawText: 'LOCAL', lastSaved: 1000 }));
    boundary.disk.set('dovepress_state.json', JSON.stringify({ rawText: 'NATIVE-BACKUP', lastSaved: 2000 }));
    boundary.deferReads = true;

    let edit!: () => void;
    const Probe = makeEditProbe(graph, (dispatch) => {
      edit = () => dispatch({ type: 'SET_RAW_TEXT', payload: POST_TIMEOUT_EDIT });
    });
    await act(async () => {
      render(
        <graph.AppProvider>
          <Probe />
        </graph.AppProvider>,
      );
    });

    await act(async () => {
      await sleep(graph.LOAD_HOLD_TIMEOUT_MS + 200);
    });
    // The timeout must NOT release the hold: no write may have landed.
    expect(boundary.writes).toEqual([]);
    expect(graph.didLoadHoldTimeOut()).toBe(true);
    expect(loggedText(graph.logger).some((t) => t.includes('Load hold timed out'))).toBe(true);

    await act(async () => {
      edit();
    });
    await act(async () => {
      resolvePendingRead({ rawText: 'NATIVE-BACKUP', lastSaved: 2000 });
      await sleep(5);
      await graph.flushNativeSave();
    });

    expect(
      loggedText(graph.logger).some((t) => t.includes('Late native restore skipped (post-timeout edits kept)')),
    ).toBe(true);
    expect(writtenRawTexts()).not.toContain('NATIVE-BACKUP');
    expect(writtenRawTexts()).toContain('POST-TIMEOUT-EDIT');
  });

  it('a hung load blocks writes past the timeout and restores once it settles (F-9d)', async () => {
    const graph = await freshGraph();
    await settleNative();
    graph.logger.clear();
    localStorage.setItem('dovepress-state', JSON.stringify({ rawText: 'LOCAL', lastSaved: 1000 }));
    boundary.disk.set('dovepress_state.json', JSON.stringify({ rawText: 'NATIVE-BACKUP', lastSaved: 2000 }));
    boundary.deferReads = true;

    await act(async () => {
      render(
        <graph.AppProvider>
          <span>app</span>
        </graph.AppProvider>,
      );
    });

    await act(async () => {
      await sleep(graph.LOAD_HOLD_TIMEOUT_MS + 200);
    });
    expect(boundary.writes).toEqual([]);
    expect(loggedText(graph.logger).some((t) => t.includes('Load hold timed out'))).toBe(true);

    await act(async () => {
      resolvePendingRead({ rawText: 'NATIVE-BACKUP', lastSaved: 2000 });
      await sleep(5);
      await graph.flushNativeSave();
    });
    expect(writtenRawTexts()).toContain('NATIVE-BACKUP');
  });

  it('StrictMode double-mount: one hold, no premature release, exactly one restore (F-9c)', async () => {
    const graph = await freshGraph();
    await settleNative();
    graph.logger.clear();
    localStorage.clear();
    boundary.deferReads = true;

    let edit!: () => void;
    const Probe = makeEditProbe(graph, (dispatch) => {
      edit = () => dispatch({ type: 'SET_RAW_TEXT', payload: EDIT_PAYLOAD });
    });
    await act(async () => {
      render(
        <StrictMode>
          <graph.AppProvider>
            <Probe />
          </graph.AppProvider>
        </StrictMode>,
      );
    });
    await act(async () => {
      edit();
    });
    expect(boundary.writes).toEqual([]);
    // StrictMode arms a second load; requires the development React build.
    expect(boundary.pendingReads.length).toBe(2);

    // Settling ONE load must not release the hold for the other.
    await act(async () => {
      resolveFirstPendingRead({ rawText: 'NATIVE-BACKUP', lastSaved: 2000 });
      await sleep(5);
    });
    expect(boundary.writes).toEqual([]);

    await act(async () => {
      resolvePendingRead({ rawText: 'NATIVE-BACKUP', lastSaved: 2000 });
      await sleep(5);
      await graph.flushNativeSave();
    });

    const superseded = loggedText(graph.logger).filter((t) =>
      t.includes('Pre-load edits superseded by native restore'),
    );
    expect(superseded).toHaveLength(1);
    expect(writtenRawTexts()).toContain('NATIVE-BACKUP');
  });
});
