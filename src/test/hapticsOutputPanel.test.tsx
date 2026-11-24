import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// F-9(e)(b): one error haptic per storage-quota dialog APPEARANCE. Only
// external boundaries are mocked: @capacitor/* (spies) and
// Storage.prototype.setItem (a quota failure — which is exactly what puts the
// dialog on screen through the real saveToStorage path). The error is also set
// with the REAL `{ type: 'SET_STORAGE_ERROR', payload: ERR_STORAGE_QUOTA_EXCEEDED() }`
// action from ../dovepress/errors through a captured dispatch.
const boundary = vi.hoisted(() => ({
  quotaFails: true,
  calls: [] as Array<{ name: string; arg: unknown }>,
  disk: new Map<string, string>(),
}));

// WORKER FIX: the model mocked isNativePlatform() as FALSE (web), which makes
// every haptics helper a no-op — the tests would count 0 haptics forever.
// Native must be TRUE here so the dialog-appearance haptic actually fires.
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true },
}));

// WORKER FIX: with native=true the store startup effect calls loadNativeState,
// which dynamically imports @capacitor/filesystem. Without this mock the real
// module loads and the read fails nondeterministically; mock the external
// boundary with the same in-memory disk the other storage tests use.
vi.mock('@capacitor/filesystem', () => ({
  Filesystem: {
    readFile: (opts: { path: string }): Promise<{ data: string }> => {
      const raw = boundary.disk.get(opts.path);
      if (raw === undefined) {
        return Promise.reject(new Error(`File does not exist: ${opts.path}`));
      }
      return Promise.resolve({ data: raw });
    },
    writeFile: (opts: { path: string; data: string }): Promise<void> => {
      boundary.disk.set(opts.path, opts.data);
      return Promise.resolve();
    },
  },
  Directory: { Documents: 'DOCUMENTS' },
  Encoding: { UTF8: 'UTF8' },
}));

vi.mock('@capacitor/haptics', () => {
  const record = (name: string) => (arg: unknown) => {
    boundary.calls.push({ name, arg });
    return Promise.resolve();
  };
  return {
    Haptics: {
      impact: record('impact'),
      selectionChanged: record('selectionChanged'),
      notification: record('notification'),
    },
    ImpactStyle: { Light: 'LIGHT', Medium: 'MEDIUM', Heavy: 'HEAVY' },
    NotificationType: { Success: 'SUCCESS', Warning: 'WARNING', Error: 'ERROR' },
  };
});

type Graph = {
  AppProvider: typeof import('../dovepress/store').AppProvider;
  useAppDispatch: typeof import('../dovepress/store').useAppDispatch;
  // WORKER FIX: OutputPanel is a DEFAULT export, not a named one.
  OutputPanel: typeof import('../dovepress/panels/OutputPanel').default;
  ERR_STORAGE_QUOTA_EXCEEDED: typeof import('../dovepress/errors').ERR_STORAGE_QUOTA_EXCEEDED;
};

async function freshGraph(): Promise<Graph> {
  const store = await import('../dovepress/store');
  const panels = await import('../dovepress/panels/OutputPanel');
  const errors = await import('../dovepress/errors');
  return {
    AppProvider: store.AppProvider,
    useAppDispatch: store.useAppDispatch,
    OutputPanel: panels.default,
    ERR_STORAGE_QUOTA_EXCEEDED: errors.ERR_STORAGE_QUOTA_EXCEEDED,
  };
}

// The storage-quota path is the only `Haptics.notification` (hapticError)
// source in these tests, so counting notification calls counts hapticError.
function errorHapticCount(): number {
  return boundary.calls.filter((c) => c.name === 'notification').length;
}

describe('storage-quota dialog appearance haptics', () => {
  let realSetItem: typeof Storage.prototype.setItem;

  beforeEach(() => {
    vi.resetModules();
    boundary.quotaFails = true;
    boundary.calls.length = 0;
    boundary.disk.clear();
    localStorage.clear();
    realSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (boundary.quotaFails) {
        // WORKER FIX: saveToStorage() only reports quota when the error is a
        // genuine QuotaExceededError (name) or carries code 22/1014. A plain
        // Error is swallowed as a non-quota failure (returns null), so the
        // storage-error dialog never appears and no haptic fires.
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
    vi.resetModules();
  });

  async function setup() {
    const graph = await freshGraph();
    // WORKER FIX (F-5): warm the mocked @capacitor/* imports sequentially
    // BEFORE rendering, so the store's startup load and the haptics loader
    // cannot race the mock with concurrent dynamic imports.
    await import('@capacitor/core');
    await import('@capacitor/filesystem');
    await import('@capacitor/haptics');
    const holder: { dispatch: ReturnType<Graph['useAppDispatch']> | null } = { dispatch: null };
    function Probe() {
      holder.dispatch = graph.useAppDispatch();
      return null;
    }
    function Shell({ show }: { show: boolean }) {
      return (
        <graph.AppProvider>
          <Probe />
          {show ? <graph.OutputPanel /> : null}
        </graph.AppProvider>
      );
    }
    const view = render(<Shell show />);
    await act(async () => {
      /* let the quota failure and its dialog commit */
    });
    return { graph, holder, Shell, view };
  }

  it('fires one error haptic when the dialog appears, and not again for the same code', async () => {
    const { graph, holder } = await setup();
    expect(errorHapticCount()).toBe(1);
    const dispatch = holder.dispatch;
    if (!dispatch) throw new Error('probe did not capture a dispatch');
    await act(async () => {
      dispatch({ type: 'SET_STORAGE_ERROR', payload: graph.ERR_STORAGE_QUOTA_EXCEEDED() });
    });
    expect(errorHapticCount()).toBe(1);
  });

  it('does not re-buzz when the panel remounts while the error is still set', async () => {
    const { Shell, view } = await setup();
    expect(errorHapticCount()).toBe(1);
    await act(async () => {
      view.rerender(<Shell show={false} />);
    });
    await act(async () => {
      view.rerender(<Shell show />);
    });
    expect(errorHapticCount()).toBe(1);
  });

  it('buzzes once per appearance: close adds none, re-setting the same code buzzes again', async () => {
    const { graph, holder } = await setup();
    expect(errorHapticCount()).toBe(1);
    const dispatch = holder.dispatch;
    if (!dispatch) throw new Error('probe did not capture a dispatch');

    // Close and STAY closed: with the quota failure off, saveToStorage
    // succeeds and the persistence guard no longer re-sets the error.
    boundary.quotaFails = false;
    await act(async () => {
      dispatch({ type: 'SET_STORAGE_ERROR', payload: null });
    });
    expect(errorHapticCount()).toBe(1);

    boundary.quotaFails = true;
    await act(async () => {
      dispatch({ type: 'SET_STORAGE_ERROR', payload: graph.ERR_STORAGE_QUOTA_EXCEEDED() });
    });
    expect(errorHapticCount()).toBe(2);
  });
});
