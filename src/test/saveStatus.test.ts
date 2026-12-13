import { describe, expect, it } from 'vitest';
import type { AppError } from '../dovepress/errors';
import {
  LOCAL_STORAGE_BUDGET_CHARS,
  SIZE_WARNING_RATIO,
  createSaveTracking,
  deriveSaveStatus,
  type SaveStatus,
  type SaveTracking,
  type WriterResult,
} from '../dovepress/saveStatus';

// deriveSaveStatus only passes errors through, so opaque stand-ins are enough.
const appError = (label: string) => ({ label }) as unknown as AppError;
const QUOTA = appError('quota');
const NATIVE = appError('native');

const ok = (revision: number, stamp: number): WriterResult => ({ revision, ok: true, error: null, stamp });
const fail = (revision: number, error: AppError, stamp: number): WriterResult => ({
  revision,
  ok: false,
  error,
  stamp,
});
const track = (over: Partial<SaveTracking> = {}): SaveTracking => ({ ...createSaveTracking(0, null), ...over });

describe('deriveSaveStatus', () => {
  describe('initial tracking', () => {
    it('is saving with no writes and no prior save', () => {
      expect(deriveSaveStatus(createSaveTracking(0, null))).toEqual({
        status: { kind: 'saving' },
        hasUnsavedChanges: true,
        sizeWarning: null,
        lastSavedAt: null,
      });
    });

    it('keeps a restored lastSavedAt while saving', () => {
      const v = deriveSaveStatus(createSaveTracking(0, 1234));
      expect(v.status.kind).toBe('saving');
      expect(v.lastSavedAt).toBe(1234);
    });
  });

  describe('writer outcomes', () => {
    const cases: Array<[string, Partial<SaveTracking>, SaveStatus]> = [
      [
        'local ok + native skipped (web) → saved',
        { revision: 1, local: ok(1, 100), native: 'not-applicable' },
        { kind: 'saved', savedAt: 100 },
      ],
      [
        'local ok + native not yet settled → saving',
        { revision: 1, local: ok(1, 100), native: null },
        { kind: 'saving' },
      ],
      [
        'local ok + native settled only for an older revision → saving',
        { revision: 2, local: ok(2, 200), native: ok(1, 110) },
        { kind: 'saving' },
      ],
      [
        'local quota failure → failed with the quota error',
        { revision: 1, local: fail(1, QUOTA, 100), native: ok(1, 105) },
        { kind: 'failed', error: QUOTA },
      ],
      [
        'native failed + local ok → failed (strict policy)',
        { revision: 1, local: ok(1, 100), native: fail(1, NATIVE, 105) },
        { kind: 'failed', error: NATIVE },
      ],
      [
        'both failed → local error wins',
        { revision: 1, local: fail(1, QUOTA, 100), native: fail(1, NATIVE, 105) },
        { kind: 'failed', error: QUOTA },
      ],
    ];

    it.each(cases)('%s', (_, over, expected) => {
      const v = deriveSaveStatus(track(over));
      expect(v.status).toEqual(expected);
      if (expected.kind === 'failed' && v.status.kind === 'failed') {
        expect(v.status.error).toBe(expected.error);
      }
      expect(v.hasUnsavedChanges).toBe(expected.kind !== 'saved');
    });
  });

  it('recovers to saved after a failure, with lastSavedAt set to the new success', () => {
    const failed = deriveSaveStatus(
      track({ revision: 1, local: fail(1, QUOTA, 100), native: 'not-applicable', lastSavedAt: 50 }),
    );
    expect(failed.status.kind).toBe('failed');
    expect(failed.lastSavedAt).toBe(50);

    // Round 30: savedAt is the latest confirming stamp (native completion time).
    const recovered = deriveSaveStatus(track({ revision: 2, local: ok(2, 200), native: ok(2, 210), lastSavedAt: 50 }));
    expect(recovered.status).toEqual({ kind: 'saved', savedAt: 210 });
    expect(recovered.lastSavedAt).toBe(210);
    expect(recovered.hasUnsavedChanges).toBe(false);
  });

  describe('size warning', () => {
    const THRESHOLD = LOCAL_STORAGE_BUDGET_CHARS * SIZE_WARNING_RATIO;
    const cases: Array<[string, number, number, boolean]> = [
      ['payload alone at threshold', THRESHOLD, 0, true],
      ['payload + other keys exactly at threshold', THRESHOLD - 1000, 1000, true],
      ['other keys push the total over', 10, THRESHOLD, true],
      ['one char below threshold', THRESHOLD - 1001, 1000, false],
      ['well below threshold', 1000, 500, false],
    ];

    it.each(cases)('%s → warning: %s', (_, payloadChars, otherKeysChars, warn) => {
      const v = deriveSaveStatus(
        track({ revision: 1, local: ok(1, 100), native: 'not-applicable', payloadChars, otherKeysChars }),
      );
      expect(v.status.kind).toBe('saved');
      expect(v.sizeWarning).toEqual(
        warn ? { usedChars: payloadChars + otherKeysChars, budgetChars: LOCAL_STORAGE_BUDGET_CHARS } : null,
      );
    });
  });

  describe('migration hold', () => {
    const cases: Array<[string, Partial<SaveTracking>]> = [
      [
        'held pass after a saved revision',
        { revision: 3, local: ok(2, 200), native: ok(2, 210), held: true, lastSavedAt: 200 },
      ],
      [
        'held flag with writers on the current revision',
        { revision: 2, local: ok(2, 200), native: 'not-applicable', held: true, lastSavedAt: 150 },
      ],
    ];

    it.each(cases)('%s → saving, previous lastSavedAt kept', (_, over) => {
      const v = deriveSaveStatus(track(over));
      expect(v.status).toEqual({ kind: 'saving' });
      expect(v.hasUnsavedChanges).toBe(true);
      expect(v.lastSavedAt).toBe(over.lastSavedAt);
    });

    it('a write failure outranks the hold', () => {
      const v = deriveSaveStatus(track({ revision: 2, local: fail(2, QUOTA, 200), native: 'not-applicable', held: true }));
      expect(v.status).toEqual({ kind: 'failed', error: QUOTA });
    });
  });

  it('lastSavedAt advances across successive successful revisions', () => {
    const steps: Array<[number, number]> = [
      [1, 100],
      [2, 200],
      [3, 300],
    ];
    let t = createSaveTracking(0, null);
    const seen: Array<number | null> = [];

    for (const [revision, stamp] of steps) {
      t = { ...t, revision }; // new pass, writes not yet recorded
      const pending = deriveSaveStatus(t);
      expect(pending.status.kind).toBe('saving');
      expect(pending.lastSavedAt).toBe(t.lastSavedAt);

      t = { ...t, local: ok(revision, stamp), native: ok(revision, stamp + 5) };
      const done = deriveSaveStatus(t);
      expect(done.status).toEqual({ kind: 'saved', savedAt: stamp + 5 });
      t = { ...t, lastSavedAt: done.lastSavedAt }; // what the provider persists
      seen.push(done.lastSavedAt);
    }

    expect(seen).toEqual([105, 205, 305]);
  });
});
