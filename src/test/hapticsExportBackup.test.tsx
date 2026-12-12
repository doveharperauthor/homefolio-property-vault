import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { AppProvider, useAppDispatch } from '../dovepress/store';
import { ERR_IMAGE_MIGRATION_FAILED } from '../dovepress/errors';
import OutputPanel from '../dovepress/panels/OutputPanel';

// F-8: a rejection from exportProjectBackup must be caught at both call
// sites (storage-error dialog primary action + standalone Export button),
// surfacing the error dialog + an error haptic instead of an unhandled
// promise rejection. The rejection is forced through an allowed external
// boundary only: on native, downloadBlob writes via @capacitor/filesystem,
// and this mock rejects every write ("disk full"). Nothing in application
// code is mocked. Vitest fails the file on an unhandled rejection, so a
// missing .catch would fail these tests outright.
const boundary = vi.hoisted(() => ({
  quotaFails: false,
  calls: [] as Array<{ name: string; arg: unknown }>,
  disk: new Map<string, string>(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true },
}));

vi.mock('@capacitor/filesystem', () => ({
  Filesystem: {
    readFile: (opts: { path: string }): Promise<{ data: string }> => {
      const raw = boundary.disk.get(opts.path);
      if (raw === undefined) {
        return Promise.reject(new Error(`File does not exist: ${opts.path}`));
      }
      return Promise.resolve({ data: raw });
    },
    writeFile: (_opts: { path: string; data: string }): Promise<void> =>
      Promise.reject(new Error('disk full')),
    getUri: (opts: { path: string }): Promise<{ uri: string }> =>
      Promise.resolve({ uri: `file:///cache/${opts.path}` }),
  },
  Directory: { Documents: 'DOCUMENTS', Cache: 'CACHE' },
  Encoding: { UTF8: 'UTF8' },
}));

vi.mock('@capacitor/share', () => ({
  Share: {
    share: (_opts: unknown): Promise<{ activityType?: string }> => Promise.resolve({}),
  },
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

function errorHapticCount(): number {
  return boundary.calls.filter(
    (c) => c.name === 'notification' && (c.arg as { type?: string }).type === 'ERROR',
  ).length;
}

describe('exportProjectBackup rejection handling (F-8)', () => {
  let realSetItem: typeof Storage.prototype.setItem;

  beforeEach(() => {
    vi.resetModules();
    boundary.quotaFails = false;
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

  async function renderPanel(seedMigrationError = false) {
    await import('@capacitor/core');
    await import('@capacitor/filesystem');
    await import('@capacitor/share');
    await import('@capacitor/haptics');
    const holder: { dispatch: ReturnType<typeof useAppDispatch> | null } = { dispatch: null };
    function Probe() {
      holder.dispatch = useAppDispatch();
      return null;
    }
    render(
      <AppProvider>
        <Probe />
        <OutputPanel />
      </AppProvider>,
    );
    await act(async () => {});
    if (seedMigrationError) {
      const dispatch = holder.dispatch;
      if (!dispatch) throw new Error('probe did not capture a dispatch');
      await act(async () => {
        dispatch({ type: 'SET_STORAGE_ERROR', payload: ERR_IMAGE_MIGRATION_FAILED('test.png', 'test') });
      });
    }
  }

  it('storage-error dialog primary action: rejection shows the error and buzzes (no unhandled rejection)', async () => {
    await renderPanel(true);
    // The seeded migration error opens the dialog (F-7 appearance buzz = 1 error haptic).
    await waitFor(
      () => expect(screen.getByRole('button', { name: 'Download Emergency Backup (.dovepress)' })).toBeTruthy(),
      { timeout: 5000 },
    );
    expect(errorHapticCount()).toBe(1);

    fireEvent.click(screen.getByRole('button', { name: 'Download Emergency Backup (.dovepress)' }));
    // The .catch surfaces the failure as the component-local error and adds
    // exactly one more error haptic (appearance 1 + failed backup 1). The
    // message is downloadBlob's ERR_IOS_SHARE_FAILED text: its native path
    // converts any failure (including the rejecting writeFile) into that
    // error, so 'disk full' itself never reaches the dialog.
    await waitFor(() => expect(screen.getByText(/could not open the iOS share sheet/i)).toBeTruthy(), { timeout: 5000 });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(errorHapticCount()).toBe(2);
  });

  it('standalone Export button: rejection shows the error and buzzes once (no unhandled rejection)', async () => {
    boundary.quotaFails = false;
    await renderPanel();
    expect(screen.queryByRole('button', { name: 'Download Emergency Backup (.dovepress)' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Export .dovepress File' }));
    await waitFor(() => expect(screen.getByText(/could not open the iOS share sheet/i)).toBeTruthy(), { timeout: 5000 });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(errorHapticCount()).toBe(1);
  });
});
