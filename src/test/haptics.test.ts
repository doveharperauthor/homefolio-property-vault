import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * External-boundary mocks ONLY: `@capacitor/core` and `@capacitor/haptics`.
 * The module under test is the REAL `src/dovepress/haptics.ts` — no
 * application logic is mocked (same pattern as iosMobileBridge.test.ts:
 * vi.hoisted flags + tiny in-memory fake).
 */

const nativeBoundary = vi.hoisted(() => {
  const state = {
    /** Simulates `Capacitor.isNativePlatform()`; toggled per test. */
    isNative: false,
    impact: vi.fn(async (): Promise<void> => undefined),
    selectionChanged: vi.fn(async (): Promise<void> => undefined),
    notification: vi.fn(async (): Promise<void> => undefined),
  };
  return state;
});

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: (): boolean => nativeBoundary.isNative,
  },
}));

vi.mock('@capacitor/haptics', () => ({
  Haptics: {
    impact: nativeBoundary.impact,
    selectionChanged: nativeBoundary.selectionChanged,
    notification: nativeBoundary.notification,
  },
  // Real plugin enum values (the external contract).
  ImpactStyle: { Heavy: 'HEAVY', Medium: 'MEDIUM', Light: 'LIGHT' },
  NotificationType: { Success: 'SUCCESS', Warning: 'WARNING', Error: 'ERROR' },
}));

import {
  hapticAction,
  hapticError,
  hapticHeavy,
  hapticSelection,
  hapticSuccess,
  hapticTap,
  hapticWarning,
} from '../dovepress/haptics';

describe('dovepress/haptics', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    nativeBoundary.isNative = false;
  });

  describe('web (isNativePlatform() === false)', () => {
    it('all seven helpers resolve, make zero native calls, throw zero errors', async () => {
      await expect(hapticTap()).resolves.toBeUndefined();
      await expect(hapticSelection()).resolves.toBeUndefined();
      await expect(hapticAction()).resolves.toBeUndefined();
      await expect(hapticHeavy()).resolves.toBeUndefined();
      await expect(hapticSuccess()).resolves.toBeUndefined();
      await expect(hapticWarning()).resolves.toBeUndefined();
      await expect(hapticError()).resolves.toBeUndefined();

      expect(nativeBoundary.impact).not.toHaveBeenCalled();
      expect(nativeBoundary.selectionChanged).not.toHaveBeenCalled();
      expect(nativeBoundary.notification).not.toHaveBeenCalled();
    });
  });

  describe('native (isNativePlatform() === true)', () => {
    beforeEach(() => {
      nativeBoundary.isNative = true;
    });

    it('hapticTap → impact({ style: Light })', async () => {
      await hapticTap();
      expect(nativeBoundary.impact).toHaveBeenCalledTimes(1);
      expect(nativeBoundary.impact).toHaveBeenCalledWith({ style: 'LIGHT' });
    });

    it('hapticSelection → selectionChanged() with no arguments', async () => {
      await hapticSelection();
      expect(nativeBoundary.selectionChanged).toHaveBeenCalledTimes(1);
      expect(nativeBoundary.selectionChanged).toHaveBeenCalledWith();
    });

    it('hapticAction → impact({ style: Medium })', async () => {
      await hapticAction();
      expect(nativeBoundary.impact).toHaveBeenCalledTimes(1);
      expect(nativeBoundary.impact).toHaveBeenCalledWith({ style: 'MEDIUM' });
    });

    it('hapticHeavy → impact({ style: Heavy })', async () => {
      await hapticHeavy();
      expect(nativeBoundary.impact).toHaveBeenCalledTimes(1);
      expect(nativeBoundary.impact).toHaveBeenCalledWith({ style: 'HEAVY' });
    });

    it('hapticSuccess → notification({ type: Success })', async () => {
      await hapticSuccess();
      expect(nativeBoundary.notification).toHaveBeenCalledTimes(1);
      expect(nativeBoundary.notification).toHaveBeenCalledWith({ type: 'SUCCESS' });
    });

    it('hapticWarning → notification({ type: Warning })', async () => {
      await hapticWarning();
      expect(nativeBoundary.notification).toHaveBeenCalledTimes(1);
      expect(nativeBoundary.notification).toHaveBeenCalledWith({ type: 'WARNING' });
    });

    it('hapticError → notification({ type: Error })', async () => {
      await hapticError();
      expect(nativeBoundary.notification).toHaveBeenCalledTimes(1);
      expect(nativeBoundary.notification).toHaveBeenCalledWith({ type: 'ERROR' });
    });

    it('never throws when the native call rejects (silent catch)', async () => {
      nativeBoundary.impact.mockRejectedValueOnce(new Error('impact failed'));
      await expect(hapticTap()).resolves.toBeUndefined();

      nativeBoundary.selectionChanged.mockRejectedValueOnce(new Error('selection failed'));
      await expect(hapticSelection()).resolves.toBeUndefined();

      nativeBoundary.impact.mockRejectedValueOnce(new Error('impact failed'));
      await expect(hapticAction()).resolves.toBeUndefined();

      nativeBoundary.impact.mockRejectedValueOnce(new Error('impact failed'));
      await expect(hapticHeavy()).resolves.toBeUndefined();

      nativeBoundary.notification.mockRejectedValueOnce(new Error('notification failed'));
      await expect(hapticSuccess()).resolves.toBeUndefined();

      nativeBoundary.notification.mockRejectedValueOnce(new Error('notification failed'));
      await expect(hapticWarning()).resolves.toBeUndefined();

      nativeBoundary.notification.mockRejectedValueOnce(new Error('notification failed'));
      await expect(hapticError()).resolves.toBeUndefined();
    });
  });
});
