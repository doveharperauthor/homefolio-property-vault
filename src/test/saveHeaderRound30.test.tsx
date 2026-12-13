import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor, cleanup, act } from '@testing-library/react';
import React from 'react';

const h = vi.hoisted(() => ({
  native: false,
  failWrites: false,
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
      if (h.failWrites) throw new Error('disk full');
      h.files.set(path, data);
      h.writes.push(path);
      return { uri: path };
    }),
  },
}));

import { AppProvider, useAppDispatch } from '../dovepress/store';
import { useSaveStatus, deriveSaveStatus, createSaveTracking } from '../dovepress/saveStatus';
import type { SaveTracking, WriterResult } from '../dovepress/saveStatus';
import type { AppState } from '../dovepress/types';

const STATE_FILE = 'dovepress_state.json';

let dispatchRef: ReturnType<typeof useAppDispatch> | null = null;

function Probe() {
  const { status } = useSaveStatus();
  const dispatch = useAppDispatch();
  dispatchRef = dispatch;
  const savedAt = status.kind === 'saved' ? String((status as { savedAt: number }).savedAt) : '';
  return (
    <div>
      <div data-testid="status">{status.kind}</div>
      <div data-testid="saved-at">{savedAt}</div>
    </div>
  );
}
const mount = () =>
  render(
    <AppProvider>
      <Probe />
    </AppProvider>,
  );
const statusText = (c: ReturnType<typeof render>) => c.getByTestId('status').textContent;
const savedAtOf = (c: ReturnType<typeof render>) => Number(c.getByTestId('saved-at').textContent);

beforeEach(async () => {
  cleanup();
  localStorage.clear();
  h.files.clear();
  h.writes.length = 0;
  h.native = false;
  h.failWrites = false;
  dispatchRef = null;
  vi.restoreAllMocks();
  await import('@capacitor/core');
  await import('@capacitor/filesystem');
});

const seedNative = () =>
  h.files.set(STATE_FILE, JSON.stringify({ rawText: 'native', lastSaved: 1 }));

async function mountSaved() {
  h.native = true;
  seedNative();
  const view = mount();
  await waitFor(() => expect(statusText(view)).toBe('saved'), { timeout: 5000 });
  return view;
}

describe('native save header', () => {
  it('edit -> saving synchronously, then saved with savedAt >= edit time', async () => {
    const view = await mountSaved();
    const editTime = Date.now();
    act(() => {
      dispatchRef!({ type: 'SET_RAW_TEXT', payload: 'edited' });
    });
    expect(statusText(view)).toBe('saving');
    await waitFor(() => expect(statusText(view)).toBe('saved'), { timeout: 5000 });
    expect(savedAtOf(view)).toBeGreaterThanOrEqual(editTime);
  });

  it('write rejection -> failed, never saved; recovers when writes succeed', async () => {
    const view = await mountSaved();
    h.failWrites = true;
    const seen: (string | null)[] = [];
    const obs = new MutationObserver(() => seen.push(statusText(view)));
    obs.observe(view.getByTestId('status'), { childList: true, characterData: true, subtree: true });
    act(() => {
      dispatchRef!({ type: 'SET_RAW_TEXT', payload: 'edit fail' });
    });
    await waitFor(() => expect(statusText(view)).toBe('failed'), { timeout: 5000 });
    obs.disconnect();
    expect(seen).not.toContain('saved');

    h.failWrites = false;
    act(() => {
      dispatchRef!({ type: 'SET_RAW_TEXT', payload: 'edit ok' });
    });
    await waitFor(() => expect(statusText(view)).toBe('saved'), { timeout: 5000 });
  });

  it('RESTORE_BACKUP -> saving immediately, then saved', async () => {
    const view = await mountSaved();
    act(() => {
      dispatchRef!({
        type: 'RESTORE_BACKUP',
        payload: { rawText: 'restored', lastSaved: Date.now() } as unknown as AppState,
      });
    });
    expect(statusText(view)).toBe('saving');
    await waitFor(() => expect(statusText(view)).toBe('saved'), { timeout: 5000 });
  });
});

describe('deriveSaveStatus stamps', () => {
  it('local ok 100, native ok 250, same revision -> savedAt 250', () => {
    const local: WriterResult = { revision: 1, ok: true, error: null, stamp: 100 };
    const native: WriterResult = { revision: 1, ok: true, error: null, stamp: 250 };
    const t: SaveTracking = { ...createSaveTracking(0, null), revision: 1, local, native };
    const v = deriveSaveStatus(t);
    expect(v.status).toEqual({ kind: 'saved', savedAt: 250 });
  });
});
