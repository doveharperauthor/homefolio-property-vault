import type { ReactNode } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppState } from '../dovepress/types';
import type { AppError } from '../dovepress/errors';
import { AppProvider, useAppState } from '../dovepress/store';
import { flushNativeSave, isNativeStorageAvailable, saveNativeState } from '../dovepress/nativeStorage';
import { Filesystem } from '@capacitor/filesystem';

// External-boundary fake: a tiny in-memory "disk" keyed by `directory/path`,
// mirroring src/test/iosMobileBridge.test.ts. Nothing else is mocked.
const fakeNative = vi.hoisted(() => ({
  disk: new Map<string, string>(),
  native: false,
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => fakeNative.native,
  },
}));

vi.mock('@capacitor/filesystem', () => ({
  Directory: { Documents: 'Documents' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: {
    readFile: vi.fn(async (options: { path: string; directory: string }) => {
      const key = `${options.directory}/${options.path}`;
      const data = fakeNative.disk.get(key);
      if (data === undefined) {
        throw new Error(`File does not exist: ${key}`);
      }
      return { data };
    }),
    writeFile: vi.fn(async (options: { path: string; directory: string; data: string }) => {
      fakeNative.disk.set(`${options.directory}/${options.path}`, options.data);
    }),
  },
}));

const STATE_KEY = 'dovepress-state';
const NATIVE_STATE_KEY = 'Documents/dovepress_state.json';
const CORRUPT_BYTES = '{"rawText": "oops"';

// StateProbe reads the REAL store through the real hook:
const StateProbe = () => {
  const state = useAppState();
  return <pre data-testid="raw-text">{state.rawText}</pre>;
};

function renderApp(ui: ReactNode) {
  return render(
    <AppProvider>
      {ui}
      <StateProbe />
    </AppProvider>,
  );
}

/**
 * Capture the real default AppState produced by the real store (no test
 * knowledge of the shape). Must be called with clean localStorage/disk.
 */
/** Settle the mocked '@capacitor/core' before a test's critical native call.
 * WORKER FIX (F-5): the old polling version masked the concurrent-import race
 * instead of removing it. Deterministic warm-up instead: one sequential
 * `await import()` per external module BEFORE any code under test runs, so no
 * concurrent dynamic import can race Vitest's mock and pin the wrong module
 * instance. `@capacitor/filesystem` is warmed too (F-6). */
async function settleNative(): Promise<void> {
  fakeNative.native = true;
  await import('@capacitor/core');
  await import('@capacitor/filesystem');
}

function captureDefaultState(): AppState {
  const holder: { current: AppState | null } = { current: null };
  const Capture = () => {
    holder.current = useAppState();
    return null;
  };
  const view = render(
    <AppProvider>
      <Capture />
    </AppProvider>,
  );
  view.unmount();
  if (holder.current === null) {
    throw new Error('failed to capture default AppState');
  }
  return holder.current;
}

describe('nativeStorage safety', () => {
  beforeEach(() => {
    localStorage.clear();
    fakeNative.disk.clear();
    fakeNative.native = false;
    vi.mocked(Filesystem.readFile).mockClear();
    vi.mocked(Filesystem.writeFile).mockClear();
  });

  afterEach(async () => {
    await flushNativeSave();
    cleanup();
    localStorage.clear();
    fakeNative.disk.clear();
    fakeNative.native = false;
    vi.clearAllMocks();
  });

  it('web: persists strictly to localStorage and performs zero filesystem calls', async () => {
    fakeNative.native = false;
    const base = captureDefaultState();
    await flushNativeSave();
    localStorage.clear();
    fakeNative.disk.clear();
    vi.mocked(Filesystem.readFile).mockClear();
    vi.mocked(Filesystem.writeFile).mockClear();

    localStorage.setItem(STATE_KEY, JSON.stringify({ ...base, rawText: 'web-seeded' }));

    renderApp(<div />);

    expect(screen.getByTestId('raw-text').textContent).toBe('web-seeded');

    await saveNativeState({ ...base, rawText: 'web-native-attempt' });
    await flushNativeSave();

    expect(Filesystem.readFile).not.toHaveBeenCalled();
    expect(Filesystem.writeFile).not.toHaveBeenCalled();
    expect(fakeNative.disk.size).toBe(0);
    expect(localStorage.getItem(STATE_KEY)).toContain('web-seeded');
  });

  it('native: saveNativeState writes persisted JSON to Documents/dovepress_state.json without storageError', async () => {
    fakeNative.native = true;
    const base = captureDefaultState();
    await flushNativeSave();
    fakeNative.disk.clear();
    vi.mocked(Filesystem.writeFile).mockClear();

    const stateWithError: AppState = {
      ...base,
      // Runtime-only error field; it must never reach disk.
      storageError: { code: 'TEST_ERROR', message: 'test' } as unknown as AppError,
    };

    await settleNative();
    await saveNativeState(stateWithError);
    await flushNativeSave();

    const raw = fakeNative.disk.get(NATIVE_STATE_KEY);
    expect(raw).toBeDefined();
    const parsed: Record<string, unknown> = JSON.parse(String(raw));
    expect(parsed['rawText']).toBe(base.rawText);
    expect('storageError' in parsed).toBe(false);
    expect(Filesystem.writeFile).toHaveBeenCalled();
  });

  it('native startup: Documents state wins over localStorage', async () => {
    fakeNative.native = true;
    const base = captureDefaultState();
    await flushNativeSave();
    localStorage.clear();
    fakeNative.disk.clear();
    vi.mocked(Filesystem.writeFile).mockClear();

    const fromLocal: AppState = { ...base, rawText: 'from-local' };
    const fromNative: AppState = { ...base, rawText: 'from-native' };
    localStorage.setItem(STATE_KEY, JSON.stringify(fromLocal));
    fakeNative.disk.set(NATIVE_STATE_KEY, JSON.stringify(fromNative));

    await settleNative();
    renderApp(<div />);

    await waitFor(() => {
      expect(screen.getByTestId('raw-text').textContent).toBe('from-native');
    });
  });

  it('native startup: corrupt native file is backed up verbatim and the app falls back to localStorage', async () => {
    fakeNative.native = true;
    const base = captureDefaultState();
    await flushNativeSave();
    localStorage.clear();
    fakeNative.disk.clear();
    vi.mocked(Filesystem.writeFile).mockClear();

    const fromLocal: AppState = { ...base, rawText: 'local-fallback' };
    localStorage.setItem(STATE_KEY, JSON.stringify(fromLocal));
    fakeNative.disk.set(NATIVE_STATE_KEY, CORRUPT_BYTES);

    await settleNative();
    renderApp(<div />);

    await waitFor(() => {
      const backupKey = [...fakeNative.disk.keys()].find((key) =>
        /^Documents\/dovepress_corrupt_\d+\.json$/.test(key),
      );
      expect(backupKey).toBeTypeOf('string');
      expect(fakeNative.disk.get(backupKey as string)).toBe(CORRUPT_BYTES);
      expect(screen.getByTestId('raw-text').textContent).toBe('local-fallback');
    });
  });
});
