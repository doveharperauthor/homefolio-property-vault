import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Separate file with lazily-evaluated `vi.doMock` factories (a `vi.mock`
// factory that throws can surface at collection time instead of at import-await
// time). Nothing here statically imports @capacitor/*.
const boundary = vi.hoisted(() => ({
  hapticsImportAttempts: 0,
  pluginCalls: [] as string[],
}));

function makeHapticsSpyModule() {
  const record = (name: string) => () => {
    boundary.pluginCalls.push(name);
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
}

type UnhandledListener = (reason: unknown) => void;
// WORKER FIX: globalThis has no `.on` in Vitest — listen on the Node worker
// `process` instead. The listener only records; Vitest still reports the
// rejection itself if one ever escapes.
const rejectionWatcher = process as unknown as {
  on: (event: string, listener: UnhandledListener) => void;
  off: (event: string, listener: UnhandledListener) => void;
};

describe('haptic helpers never throw when a native module import fails', () => {
  const unhandled: unknown[] = [];
  const onUnhandled: UnhandledListener = (reason) => {
    unhandled.push(reason);
  };

  beforeEach(() => {
    vi.resetModules();
    boundary.hapticsImportAttempts = 0;
    boundary.pluginCalls.length = 0;
    unhandled.length = 0;
    rejectionWatcher.on('unhandledRejection', onUnhandled);
  });

  afterEach(() => {
    rejectionWatcher.off('unhandledRejection', onUnhandled);
    vi.doUnmock('@capacitor/core');
    vi.doUnmock('@capacitor/haptics');
    vi.resetModules();
  });

  async function importHelpers() {
    return import('../dovepress/haptics');
  }

  async function awaitAllHelpers(haptics: Awaited<ReturnType<typeof importHelpers>>) {
    await expect(haptics.hapticTap()).resolves.toBeUndefined();
    await expect(haptics.hapticSelection()).resolves.toBeUndefined();
    await expect(haptics.hapticAction()).resolves.toBeUndefined();
    await expect(haptics.hapticHeavy()).resolves.toBeUndefined();
    await expect(haptics.hapticSuccess()).resolves.toBeUndefined();
    await expect(haptics.hapticWarning()).resolves.toBeUndefined();
    await expect(haptics.hapticError()).resolves.toBeUndefined();
  }

  it('resolves to undefined when the @capacitor/core import itself rejects', async () => {
    vi.doMock('@capacitor/core', async () => {
      throw new Error('core module failed to load');
    });
    vi.doMock('@capacitor/haptics', async () => {
      boundary.hapticsImportAttempts += 1;
      return makeHapticsSpyModule();
    });

    const haptics = await importHelpers();
    await awaitAllHelpers(haptics);
    // Fire-and-forget callers must not turn the failure into an unhandled
    // promise rejection either.
    void haptics.hapticSuccess();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(boundary.hapticsImportAttempts).toBe(0);
    expect(unhandled).toEqual([]);
  });

  it('resolves to undefined when the @capacitor/haptics import itself rejects', async () => {
    vi.doMock('@capacitor/core', () => ({
      Capacitor: { isNativePlatform: () => true },
    }));
    vi.doMock('@capacitor/haptics', async () => {
      boundary.hapticsImportAttempts += 1;
      throw new Error('haptics module failed to load');
    });

    const haptics = await importHelpers();
    await awaitAllHelpers(haptics);

    expect(boundary.hapticsImportAttempts).toBeGreaterThan(0);
    // F-11: cover the fire-and-forget path, and let a REAL macrotask pass so
    // an unhandledRejection would actually surface before we assert.
    void haptics.hapticSuccess();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(unhandled).toEqual([]);
  });

  it('resolves to undefined when isNativePlatform() throws', async () => {
    vi.doMock('@capacitor/core', () => ({
      Capacitor: {
        isNativePlatform: () => {
          throw new Error('no platform');
        },
      },
    }));
    vi.doMock('@capacitor/haptics', () => makeHapticsSpyModule());

    const haptics = await importHelpers();
    await awaitAllHelpers(haptics);

    expect(boundary.pluginCalls).toEqual([]);
    // F-11: cover the fire-and-forget path, and let a REAL macrotask pass so
    // an unhandledRejection would actually surface before we assert.
    void haptics.hapticSuccess();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(unhandled).toEqual([]);
  });

  it('never attempts the haptics import on web even if it would reject', async () => {
    vi.doMock('@capacitor/core', () => ({
      Capacitor: { isNativePlatform: () => false },
    }));
    vi.doMock('@capacitor/haptics', async () => {
      boundary.hapticsImportAttempts += 1;
      throw new Error('haptics module failed to load');
    });

    const haptics = await importHelpers();
    await awaitAllHelpers(haptics);
    // F-11: cover the fire-and-forget path, and let a REAL macrotask pass so
    // an unhandledRejection would actually surface before we assert.
    void haptics.hapticSuccess();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(boundary.hapticsImportAttempts).toBe(0);
    expect(unhandled).toEqual([]);
  });
});
