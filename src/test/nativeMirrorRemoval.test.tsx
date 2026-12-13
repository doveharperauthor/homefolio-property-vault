import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor, cleanup } from '@testing-library/react';
import React from 'react';

const h = vi.hoisted(() => ({
  native: false,
  files: new Map<string, string>(),
  writes: [] as string[],
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => h.native },
}));
vi.mock('@capacitor/filesystem', () => ({
  Directory: { Documents: 'DOCUMENTS' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: {
    readFile: vi.fn(async ({ path }: { path: string }) => {
      const data = h.files.get(path);
      if (data === undefined) throw new Error('File does not exist');
      return { data };
    }),
    writeFile: vi.fn(async ({ path, data }: { path: string; data: string }) => {
      h.files.set(path, data);
      h.writes.push(path);
      return { uri: path };
    }),
  },
}));

import { AppProvider } from '../dovepress/store';
import { useSaveStatus, deriveSaveStatus, createSaveTracking } from '../dovepress/saveStatus';
import type { SaveTracking, WriterResult } from '../dovepress/saveStatus';
import type { AppError } from '../dovepress/errors';

const KEY = 'dovepress-state';
const STATE_FILE = 'dovepress_state.json';

function Probe() {
  const { status } = useSaveStatus();
  return <div data-testid="status">{status.kind}</div>;
}
const mount = () =>
  render(
    <AppProvider>
      <Probe />
    </AppProvider>,
  );
const statusText = (c: ReturnType<typeof render>) => c.getByTestId('status').textContent;

beforeEach(async () => {
  cleanup();
  localStorage.clear();
  h.files.clear();
  h.writes.length = 0;
  h.native = false;
  vi.restoreAllMocks();
  await import('@capacitor/core'); // warm the dynamic import cache
  await import('@capacitor/filesystem');
});

const nativeFile = (lastSaved: number, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ rawText: 'native text', lastSaved, ...extra });
const localDoc = (lastSaved: number) => JSON.stringify({ rawText: 'local text', lastSaved });

describe('native: mirror stops, failure never published', () => {
  it('oversized state reaches saved, never failed; mirror stops once native known', async () => {
    h.native = true;
    h.files.set(STATE_FILE, nativeFile(1, { rawText: 'x'.repeat(5_200_000) }));
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const view = mount();
    // Attempt-and-hold: a mirror attempt may happen before the platform
    // probe resolves; its quota failure is held unpublished, never failed.
    await waitFor(() => expect(statusText(view)).toBe('saved'), { timeout: 5000 });
    expect(statusText(view)).not.toBe('failed');
    const attemptsAtSaved = setItem.mock.calls.filter((c) => c[0] === KEY).length;
    // No further mirror writes after native is known: force a re-render tick
    // by waiting past the native debounce; attempts must not grow.
    await new Promise((r) => setTimeout(r, 700));
    expect(setItem.mock.calls.filter((c) => c[0] === KEY).length).toBe(attemptsAtSaved);
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});

describe('native boot matrix', () => {
  const corruptedKey = 'dovepress-state-corrupted-1';
  beforeEach(() => {
    h.native = true;
    localStorage.setItem(corruptedKey, 'backup');
  });

  it('native newer, local stale -> restored, local deleted', async () => {
    h.files.set(STATE_FILE, nativeFile(5000));
    localStorage.setItem(KEY, localDoc(1000));
    mount();
    await waitFor(() => expect(localStorage.getItem(KEY)).toBeNull());
    expect(localStorage.getItem(corruptedKey)).toBe('backup');
  });

  it('local strictly newer -> local kept live, native seeded, local deleted after confirm', async () => {
    h.files.set(STATE_FILE, nativeFile(1000));
    localStorage.setItem(KEY, localDoc(9_000_000_000_000));
    mount();
    await waitFor(() => expect(localStorage.getItem(KEY)).toBeNull(), { timeout: 5000 });
    expect(h.files.get(STATE_FILE)).toContain('local text');
    expect(localStorage.getItem(corruptedKey)).toBe('backup');
  });

  it('native missing, local present -> seeded then local deleted', async () => {
    localStorage.setItem(KEY, localDoc(1000));
    mount();
    await waitFor(() => expect(localStorage.getItem(KEY)).toBeNull(), { timeout: 5000 });
    expect(h.files.get(STATE_FILE)).toContain('local text');
    expect(localStorage.getItem(corruptedKey)).toBe('backup');
  });

  it('native corrupt, local present -> local fallback seeded', async () => {
    h.files.set(STATE_FILE, '{not json');
    localStorage.setItem(KEY, localDoc(1000));
    mount();
    await waitFor(() => expect(h.files.get(STATE_FILE)).toContain('local text'), { timeout: 5000 });
    expect(localStorage.getItem(corruptedKey)).toBe('backup');
  });

  it('native present, local absent -> restored, nothing deleted', async () => {
    h.files.set(STATE_FILE, nativeFile(5000));
    const remove = vi.spyOn(Storage.prototype, 'removeItem');
    const view = mount();
    await waitFor(() => expect(statusText(view)).toBe('saved'), { timeout: 5000 });
    expect(remove.mock.calls.filter((c) => c[0] !== KEY)).toHaveLength(0);
    expect(localStorage.getItem(corruptedKey)).toBe('backup');
  });
});

describe('web unchanged', () => {
  it('writes localStorage', async () => {
    const view = mount();
    await waitFor(() => expect(localStorage.getItem(KEY)).not.toBeNull());
    await waitFor(() => expect(statusText(view)).toBe('saved'));
  });

  it('quota throw -> failed', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
    const view = mount();
    await waitFor(() => expect(statusText(view)).toBe('failed'));
  });
});

describe('platform unknown then native', () => {
  it('saving then saved; mirror key deleted once native known', async () => {
    h.native = true;
    const view = mount();
    expect(statusText(view)).toBe('saving');
    await waitFor(() => expect(statusText(view)).toBe('saved'), { timeout: 5000 });
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});

describe('deriveSaveStatus with not-applicable writers', () => {
  const err = { message: 'x' } as unknown as AppError;
  const ok = (revision: number): WriterResult => ({ revision, ok: true, error: null, stamp: 7 });
  const make = (p: Partial<SaveTracking>): SaveTracking => ({
    ...createSaveTracking(0, null),
    revision: 1,
    ...p,
  });

  it('local n/a + native ok -> saved', () => {
    const v = deriveSaveStatus(make({ local: 'not-applicable', native: ok(1) }));
    expect(v.status).toEqual({ kind: 'saved', savedAt: 7 });
  });
  it('both n/a -> never saved', () => {
    const v = deriveSaveStatus(make({ local: 'not-applicable', native: 'not-applicable' }));
    expect(v.status.kind).toBe('saving');
  });
  it('local n/a + native failed -> failed', () => {
    const v = deriveSaveStatus(
      make({ local: 'not-applicable', native: { revision: 1, ok: false, error: err, stamp: 7 } }),
    );
    expect(v.status.kind).toBe('failed');
  });
  it('no size warning when local n/a', () => {
    const v = deriveSaveStatus(
      make({ local: 'not-applicable', native: ok(1), otherKeysChars: 9_000_000 }),
    );
    expect(v.sizeWarning).toBeNull();
  });
});
