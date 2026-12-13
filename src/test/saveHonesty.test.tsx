import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { render, screen, fireEvent, act, cleanup, waitFor } from '@testing-library/react';
import { useRef } from 'react';
import { AppProvider, useAppState, useAppDispatch } from '../dovepress/store';
import { useHistory } from '../dovepress/historyStore';
import {
  useSaveStatus,
  LOCAL_STORAGE_BUDGET_CHARS,
  SIZE_WARNING_RATIO,
} from '../dovepress/saveStatus';
import {
  ERR_IMAGE_MIGRATION_FAILED,
  ERR_STORAGE_QUOTA_EXCEEDED,
  ERR_STORAGE_SAVE_FAILED,
} from '../dovepress/errors';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { AppContent } from '../dovepress/App';
import { hapticError } from '../dovepress/haptics';
import { migrateLegacyCover } from '../dovepress/coverMigration';

// Partial mock: only hapticError becomes a spy, and it still calls through to the
// real implementation, so other tests see unchanged behaviour and hapticTap is
// left untouched. vi.mock is hoisted above the imports.
vi.mock('../dovepress/haptics', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../dovepress/haptics')>();
  return { ...actual, hapticError: vi.fn(actual.hapticError) };
});

// Controlled cover migrations: callbacks run only when a test calls them, so
// a .then dispatch's render can be committed before .finally runs (the
// migration-hold release ordering under test).
interface ControlledMigration {
  chain: {
    then: (f: (r: unknown) => void) => unknown;
    catch: () => unknown;
    finally: (f: () => void) => unknown;
  };
  fulfill: (r: unknown) => void;
  finish: () => void;
}

const migrationQueue = vi.hoisted(() => ({ pending: [] as ControlledMigration[] }));

function controlledMigration(): ControlledMigration {
  let onFulfilled: (r: unknown) => void = () => {};
  let onFinally: () => void = () => {};
  const chain = {
    then(f: (r: unknown) => void) {
      onFulfilled = f;
      return chain;
    },
    catch() {
      return chain;
    },
    finally(f: () => void) {
      onFinally = f;
      return chain;
    },
  };
  return { chain, fulfill: (r) => onFulfilled(r), finish: () => onFinally() };
}

vi.mock('../dovepress/coverMigration', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../dovepress/coverMigration')>();
  return {
    ...actual,
    migrateLegacyCover: vi.fn(() => {
      const next = migrationQueue.pending.shift();
      if (!next) throw new Error('no controlled migration queued');
      return next.chain;
    }),
  };
});

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const STORAGE_KEY = 'dovepress-state';
const RAW = '# Chapter One\n\nFirst para.\n';
const MIGRATION_ERROR = ERR_IMAGE_MIGRATION_FAILED('cover.png', 'the migration timed out');
const realSetItem = Storage.prototype.setItem;

function seed() {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      frontMatter: { title: 'Test Book', author: 'A. Writer' },
      chapters: [{ id: 'c1', title: 'Chapter One', content: 'First para.', order: 0 }],
      cover: null,
      series: [],
      themes: DEFAULT_THEMES,
      activeThemeId: 'modern-minimal',
      books: [{ id: 'book-1', title: 'Test Book', rawText: RAW }],
      activeBookId: 'book-1',
      viewMode: 'scroll',
      deviceMode: 'print',
      activePanel: 'manuscript',
      rawText: RAW,
      isSaving: false,
      lastSaved: 0,
      setupDone: true,
    }),
  );
}

/**
 * A real DOMException when it is an `Error` in this realm (as in browsers).
 * Some jsdom setups give DOMException a different realm's Error.prototype, which
 * would fail saveToStorage's `instanceof Error` check for reasons that have
 * nothing to do with production. In that case fall back to an Error carrying
 * the same name and legacy code.
 */
function quotaError(): Error {
  const dom = new DOMException('The quota has been exceeded.', 'QuotaExceededError');
  if (dom instanceof Error) return dom;
  return Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError', code: 22 });
}

/** Fails writes to the manuscript key only; every other key writes normally. */
function failManuscriptWrites(makeError: () => unknown): MockInstance {
  return vi
    .spyOn(Storage.prototype, 'setItem')
    .mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === STORAGE_KEY) throw makeError();
      return realSetItem.call(this, key, value);
    });
}

function manuscriptWriteAttempts(spy: MockInstance): number {
  return spy.mock.calls.filter(([key]) => key === STORAGE_KEY).length;
}

function storedManuscript(): Record<string, unknown> {
  return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Probe
// ---------------------------------------------------------------------------

function Probe() {
  const state = useAppState();
  const dispatch = useAppDispatch();
  const { canUndo, undo } = useHistory();
  const save = useSaveStatus();
  // Alternate the payload so every click is a real state change.
  const dark = useRef(false);

  return (
    <div>
      <div data-testid="probe-status">{save.status.kind}</div>
      <div data-testid="probe-cover">{state.cover ? state.cover.imageId + '|' + (state.cover.dataUrl ?? 'nodata') : 'none'}</div>
      <div data-testid="probe-error">
        {save.status.kind === 'failed' ? save.status.error.message : ''}
      </div>
      <div data-testid="probe-unsaved">{String(save.hasUnsavedChanges)}</div>
      <div data-testid="probe-last-saved">{String(save.lastSavedAt)}</div>
      <div data-testid="probe-size-warning">
        {save.sizeWarning
          ? `${save.sizeWarning.usedChars}/${save.sizeWarning.budgetChars}`
          : 'none'}
      </div>
      <div data-testid="probe-storage-error">
        {state.storageError ? state.storageError.message : 'none'}
      </div>
      <div data-testid="probe-setup-done">{String(state.setupDone)}</div>
      <div data-testid="probe-can-undo">{String(canUndo)}</div>
      <button
        data-testid="probe-edit"
        onClick={() => {
          dark.current = !dark.current;
          dispatch({ type: 'SET_DARK_MODE', payload: dark.current });
        }}
      >
        edit
      </button>
      <button
        data-testid="probe-leave"
        onClick={() => dispatch({ type: 'SET_SETUP_DONE', payload: false })}
      >
        leave
      </button>
      <button data-testid="probe-undo" onClick={undo}>
        undo
      </button>
      <button
        data-testid="probe-migration-error"
        onClick={() => dispatch({ type: 'SET_STORAGE_ERROR', payload: MIGRATION_ERROR })}
      >
        migration-error
      </button>
      <button
        data-testid="probe-set-cover-b"
        onClick={() =>
          dispatch({
            type: 'SET_COVER',
            payload: {
              imageId: '',
              fileName: 'b.png',
              width: 10,
              height: 10,
              dataUrl: 'data:image/png;base64,BBB',
            },
          })
        }
      >
        set-cover-b
      </button>
    </div>
  );
}

function renderProbe() {
  return render(
    <AppProvider>
      <Probe />
    </AppProvider>,
  );
}

function renderApp() {
  return render(
    <AppProvider>
      <AppContent />
      <Probe />
    </AppProvider>,
  );
}

function text(testId: string): string {
  return screen.getByTestId(testId).textContent ?? '';
}

function click(testId: string) {
  act(() => {
    fireEvent.click(screen.getByTestId(testId));
  });
}

const edit = () => click('probe-edit');

async function expectStatus(kind: 'saving' | 'saved' | 'failed') {
  await waitFor(() => expect(text('probe-status')).toBe(kind));
}

async function expectLastSavedAfter(previous: number): Promise<number> {
  await waitFor(() => expect(Number(text('probe-last-saved'))).toBeGreaterThan(previous));
  return Number(text('probe-last-saved'));
}

function fireBeforeUnload(): boolean {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

// ---------------------------------------------------------------------------
// Shared setup
// ---------------------------------------------------------------------------

beforeEach(() => {
  localStorage.clear();
  migrationQueue.pending.length = 0;
  // restoreAllMocks (afterEach) strips the factory mock's implementation;
  // reinstall the queue-shifting behavior for every test.
  vi.mocked(migrateLegacyCover).mockImplementation((() => {
    const next = migrationQueue.pending.shift();
    if (!next) throw new Error('no controlled migration queued');
    return next.chain;
  }) as unknown as typeof migrateLegacyCover);
  // Monotonic clock, one minute per call: successive saves get distinct
  // stamps and distinct HH:MM labels.
  let now = 1_700_000_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => (now += 60_000));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

// ---------------------------------------------------------------------------
// Provider level
// ---------------------------------------------------------------------------

describe('save honesty: provider', () => {
  it('quota failure: status is failed with the quota reason, edits still apply, last save is kept', async () => {
    seed();
    renderProbe();
    await expectStatus('saved');
    const savedBefore = text('probe-last-saved');
    expect(savedBefore).not.toBe('null');

    const spy = failManuscriptWrites(quotaError);
    click('probe-leave');

    expect(text('probe-setup-done')).toBe('false');
    await expectStatus('failed');
    expect(text('probe-error')).toBe(ERR_STORAGE_QUOTA_EXCEEDED().message);
    expect(text('probe-unsaved')).toBe('true');
    expect(text('probe-last-saved')).toBe(savedBefore);
    expect(manuscriptWriteAttempts(spy)).toBeGreaterThan(0);

    // Further edits keep failing loudly; nothing flips back to saved.
    edit();
    await expectStatus('failed');
    expect(text('probe-last-saved')).toBe(savedBefore);
  });

  it('recovery: the next successful save clears the failure and lastSavedAt advances', async () => {
    seed();
    renderProbe();
    await expectStatus('saved');
    const first = Number(text('probe-last-saved'));

    const spy = failManuscriptWrites(quotaError);
    edit();
    await expectStatus('failed');

    spy.mockRestore();
    edit();
    await expectStatus('saved');
    const second = await expectLastSavedAfter(first);
    expect(text('probe-unsaved')).toBe('false');
    expect(storedManuscript()['lastSaved']).toBe(second);

    edit();
    const third = await expectLastSavedAfter(second);
    expect(text('probe-status')).toBe('saved');
    expect(storedManuscript()['lastSaved']).toBe(third);
  });

  it('non-quota throw: a generic setItem error is reported as failed, not saved', async () => {
    seed();
    renderProbe();
    await expectStatus('saved');

    failManuscriptWrites(() => new Error('disk on fire'));
    edit();

    await expectStatus('failed');
    expect(text('probe-error')).toBe(ERR_STORAGE_SAVE_FAILED('disk on fire').message);
    expect(text('probe-error')).not.toBe(ERR_STORAGE_QUOTA_EXCEEDED().message);
    expect(text('probe-unsaved')).toBe('true');
  });

  it('undo during failure: the restored state is written, fails, and the failure stays visible', async () => {
    seed();
    renderProbe();
    await expectStatus('saved');

    const spy = failManuscriptWrites(quotaError);
    edit();
    await expectStatus('failed');
    expect(text('probe-can-undo')).toBe('true');
    const attemptsBeforeUndo = manuscriptWriteAttempts(spy);

    click('probe-undo');

    expect(text('probe-can-undo')).toBe('false');
    expect(manuscriptWriteAttempts(spy)).toBeGreaterThan(attemptsBeforeUndo);
    await expectStatus('failed');
    expect(text('probe-error')).toBe(ERR_STORAGE_QUOTA_EXCEEDED().message);
  });

  it('migration error survives successful saves and a fail/recover cycle', async () => {
    seed();
    renderProbe();
    await expectStatus('saved');
    const first = Number(text('probe-last-saved'));

    click('probe-migration-error');
    expect(text('probe-storage-error')).toBe(MIGRATION_ERROR.message);

    edit();
    const second = await expectLastSavedAfter(first);
    expect(text('probe-status')).toBe('saved');
    expect(text('probe-storage-error')).toBe(MIGRATION_ERROR.message);
    // storageError is session-only and never persisted.
    expect('storageError' in storedManuscript()).toBe(false);

    const spy = failManuscriptWrites(quotaError);
    edit();
    await expectStatus('failed');
    spy.mockRestore();
    edit();
    await expectLastSavedAfter(second);
    expect(text('probe-status')).toBe('saved');
    expect(text('probe-storage-error')).toBe(MIGRATION_ERROR.message);
  });

  it('size warning: other keys near the budget raise sizeWarning while status stays saved', async () => {
    const threshold = LOCAL_STORAGE_BUDGET_CHARS * SIZE_WARNING_RATIO;
    seed();
    // Must exist before mount: other keys are measured at mount and after a quota failure.
    localStorage.setItem('dovepress-test-filler', 'x'.repeat(threshold));
    renderProbe();

    await expectStatus('saved');
    const warning = text('probe-size-warning');
    expect(warning).not.toBe('none');
    const [used, budget] = warning.split('/').map(Number);
    expect(used).toBeGreaterThanOrEqual(threshold);
    expect(budget).toBe(LOCAL_STORAGE_BUDGET_CHARS);

    edit();
    await expectStatus('saved');
    expect(text('probe-size-warning')).not.toBe('none');
    expect(text('probe-unsaved')).toBe('false');
  });

  it('size warning is absent for a small project', async () => {
    seed();
    renderProbe();
    await expectStatus('saved');
    expect(text('probe-size-warning')).toBe('none');
  });

  it('beforeunload is default-prevented only while the save has failed', async () => {
    seed();
    renderProbe();
    await expectStatus('saved');
    expect(fireBeforeUnload()).toBe(false);

    const spy = failManuscriptWrites(quotaError);
    edit();
    await expectStatus('failed');
    expect(fireBeforeUnload()).toBe(true);

    spy.mockRestore();
    edit();
    await expectStatus('saved');
    await waitFor(() => expect(fireBeforeUnload()).toBe(false));
  });
});

// ---------------------------------------------------------------------------
// Rendered UI (SaveIndicator + SaveFailureBanner via AppContent)
// ---------------------------------------------------------------------------

describe('save honesty: header indicator and failure banner', () => {
  it('buzzes once per failure appearance and re-arms only after a confirmed save', async () => {
    const buzz = vi.mocked(hapticError);
    // Earlier tests in the file also trigger failures, so count from zero here.
    buzz.mockClear();

    seed();
    renderApp();
    await expectStatus('saved');
    expect(buzz).toHaveBeenCalledTimes(0);

    // 1. The first failure buzzes once.
    let failing = failManuscriptWrites(quotaError);
    edit();
    await expectStatus('failed');
    expect(buzz).toHaveBeenCalledTimes(1);

    // 2. A second failed attempt with no success in between does not buzz again.
    //    Checking the write count proves the retry actually happened.
    const attemptsBefore = manuscriptWriteAttempts(failing);
    edit();
    await waitFor(() =>
      expect(manuscriptWriteAttempts(failing)).toBeGreaterThan(attemptsBefore),
    );
    await expectStatus('failed');
    expect(buzz).toHaveBeenCalledTimes(1);

    // 3. Dismissing the banner does not buzz.
    fireEvent.click(screen.getByTestId('save-failure-dismiss'));
    expect(screen.queryByTestId('save-failure-dismiss')).toBeNull();
    expect(buzz).toHaveBeenCalledTimes(1);

    // 4. A confirmed save re-arms the haptic, so the next failure buzzes again
    //    and the banner shows again.
    failing.mockRestore();
    edit();
    await expectStatus('saved');

    failing = failManuscriptWrites(quotaError);
    edit();
    await expectStatus('failed');
    expect(buzz).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('save-failure-dismiss')).toBeTruthy();
  });

  it('quota failure shows "Not saved", never "Saved ✓", and the full banner with reason', async () => {
    seed();
    renderApp();
    await expectStatus('saved');
    expect(screen.getByText(/Saved ✓/)).toBeTruthy();
    expect(screen.queryByTestId('save-failure-banner')).toBeNull();

    failManuscriptWrites(quotaError);
    edit();

    const indicator = await screen.findByTestId('save-indicator-failed');
    expect(indicator.textContent).toBe('Not saved');
    expect(indicator.getAttribute('aria-hidden')).toBe('true');
    expect(screen.queryByText(/Saved ✓/)).toBeNull();

    expect(screen.getByText('Your latest changes are not saved.')).toBeTruthy();
    const reason = screen.getByTestId('save-failure-reason');
    expect(reason.getAttribute('role')).toBe('alert');
    expect(reason.textContent).toContain(ERR_STORAGE_QUOTA_EXCEEDED().message);
    expect(reason.textContent).toContain('Last saved');
    expect(screen.getByTestId('save-failure-download-backup').textContent).toBe('Download backup');

    // Another failing edit must not flip the header back to saved.
    edit();
    await expectStatus('failed');
    expect(screen.queryByText(/Saved ✓/)).toBeNull();
    expect(screen.getByTestId('save-indicator-failed')).toBeTruthy();
  });

  it('recovery removes the banner and restores "Saved ✓"', async () => {
    seed();
    renderApp();
    await expectStatus('saved');

    const spy = failManuscriptWrites(quotaError);
    edit();
    await screen.findByTestId('save-failure-banner');

    spy.mockRestore();
    edit();
    await waitFor(() => expect(screen.queryByTestId('save-failure-banner')).toBeNull());
    expect(screen.queryByTestId('save-indicator-failed')).toBeNull();
    expect(screen.getByText(/Saved ✓/)).toBeTruthy();
  });

  it('dismiss shrinks the banner to the reason line; a new failure after recovery re-arms it', async () => {
    seed();
    renderApp();
    await expectStatus('saved');

    let spy = failManuscriptWrites(quotaError);
    edit();
    await screen.findByTestId('save-failure-banner');

    act(() => {
      fireEvent.click(screen.getByTestId('save-failure-dismiss'));
    });
    expect(screen.queryByText('Your latest changes are not saved.')).toBeNull();
    expect(screen.queryByTestId('save-failure-download-backup')).toBeNull();
    expect(screen.queryByTestId('save-failure-dismiss')).toBeNull();
    expect(screen.getByTestId('save-failure-reason').textContent).toContain(
      ERR_STORAGE_QUOTA_EXCEEDED().message,
    );
    expect(screen.getByTestId('save-indicator-failed')).toBeTruthy();

    // The same ongoing failure stays dismissed.
    edit();
    await expectStatus('failed');
    expect(screen.queryByText('Your latest changes are not saved.')).toBeNull();

    spy.mockRestore();
    edit();
    await waitFor(() => expect(screen.queryByTestId('save-failure-banner')).toBeNull());

    spy = failManuscriptWrites(quotaError);
    edit();
    await screen.findByTestId('save-failure-banner');
    expect(screen.getByText('Your latest changes are not saved.')).toBeTruthy();
    expect(screen.getByTestId('save-failure-download-backup')).toBeTruthy();
    expect(screen.getByTestId('save-failure-dismiss')).toBeTruthy();
  });

  it('Download backup can be clicked without crashing and returns to idle (no export seam to spy on)', async () => {
    seed();
    renderApp();
    await expectStatus('saved');

    failManuscriptWrites(quotaError);
    edit();
    const button = await screen.findByTestId('save-failure-download-backup');

    await act(async () => {
      fireEvent.click(button);
    });

    await waitFor(() => {
      const idle = screen.getByTestId('save-failure-download-backup') as HTMLButtonElement;
      expect(idle.textContent).toBe('Download backup');
      expect(idle.disabled).toBe(false);
    });
    expect(screen.getByTestId('save-failure-banner')).toBeTruthy();
    expect(screen.getByTestId('save-indicator-failed')).toBeTruthy();
  });
});

describe('save honesty: cover migration hold release', () => {
  // Records every manuscript payload written to localStorage, parsed.
  function captureWrites(): Array<{ cover?: { imageId?: string }; darkMode?: boolean }> {
    const writes: Array<{ cover?: { imageId?: string }; darkMode?: boolean }> = [];
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key === STORAGE_KEY) writes.push(JSON.parse(value));
      realSetItem.call(this, key, value);
    });
    return writes;
  }

  function seedWithCover(dataUrl: string) {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        frontMatter: { title: 'Test Book', author: 'A. Writer' },
        chapters: [{ id: 'c1', title: 'Chapter One', content: 'First para.', order: 0 }],
        cover: { imageId: '', fileName: 'cover.png', width: 10, height: 10, dataUrl },
        series: [],
        themes: DEFAULT_THEMES,
        activeThemeId: 'modern-minimal',
        books: [{ id: 'book-1', title: 'Test Book', rawText: RAW }],
        activeBookId: 'book-1',
        viewMode: 'scroll',
        deviceMode: 'print',
        activePanel: 'manuscript',
        rawText: RAW,
        isSaving: false,
        lastSaved: 0,
      }),
    );
  }

  it('writes the held revision when the .then render commits before .finally', async () => {
    const m = controlledMigration();
    migrationQueue.pending.push(m);
    seedWithCover('data:image/png;base64,AAA');
    const writes = captureWrites();
    renderProbe();
    // Round 30: the platform probe resolves async; let it land (web) so the
    // local writer is armed before the migration settles.
    await act(async () => {});

    // Mount: the cover effect takes the hold; the persistence pass is held.
    expect(writes).toHaveLength(0);

    // .then dispatches SET_COVER_IMAGE_ID; act commits it and flushes
    // effects before .finally runs. The cleanup releases the hold in that
    // commit, so the persistence pass writes the migrated cover.
    act(() => m.fulfill({ status: 'migrated', imageId: 'img-1' }));
    expect(writes.at(-1)?.cover?.imageId).toBe('img-1');

    act(() => m.finish());
    await expectStatus('saved');
  });

  it("a cancelled migration does not release a newer migration's hold", async () => {
    const first = controlledMigration();
    const second = controlledMigration();
    migrationQueue.pending.push(first, second);
    seedWithCover('data:image/png;base64,AAA');
    const writes = captureWrites();
    renderProbe();
    // Replace the cover mid-migration: run 1 is cancelled, run 2 takes the hold.
    click('probe-set-cover-b');
    // Run 1 settles after cancellation; its .finally must not release run 2's hold.
    act(() => {
      first.fulfill({ status: 'migrated', imageId: 'img-A' });
      first.finish();
    });
    // An edit while run 2 is still migrating must stay held (no write of the
    // legacy B cover mid-migration).
    edit();
    expect(writes).toHaveLength(0);

    act(() => {
      second.fulfill({ status: 'migrated', imageId: 'img-B' });
      second.finish();
    });
    await expectStatus('saved');
    expect(writes.at(-1)?.cover?.imageId).toBe('img-B');
  });
});


describe('save honesty: attempted-cover cleanup', () => {
  function seedWithCover(dataUrl: string) {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        frontMatter: { title: 'Test Book', author: 'A. Writer' },
        chapters: [{ id: 'c1', title: 'Chapter One', content: 'First para.', order: 0 }],
        cover: { imageId: '', fileName: 'cover.png', width: 10, height: 10, dataUrl },
        series: [],
        themes: DEFAULT_THEMES,
        activeThemeId: 'modern-minimal',
        books: [{ id: 'book-1', title: 'Test Book', rawText: RAW }],
        activeBookId: 'book-1',
        viewMode: 'scroll',
        deviceMode: 'print',
        activePanel: 'manuscript',
        rawText: RAW,
        isSaving: false,
        lastSaved: 0,
        setupDone: true,
      }),
    );
  }

  it('a cover discarded mid-migration retries when it returns', async () => {
    const first = controlledMigration();
    const second = controlledMigration();
    const third = controlledMigration();
    migrationQueue.pending.push(first, second, third);
    seedWithCover('data:image/png;base64,AAA');
    renderProbe();

    // Replace the cover mid-migration: run 1 is cancelled unsettled, run 2
    // starts for cover B.
    click('probe-set-cover-b');
    act(() => {
      first.fulfill({ status: 'migrated', imageId: 'img-A' });
      first.finish();
    });
    act(() => {
      second.fulfill({ status: 'migrated', imageId: 'img-B' });
      second.finish();
    });
    await expectStatus('saved');

    // Undo brings cover A back (SET_COVER_IMAGE_ID is not recorded, so one
    // undo reverts SET_COVER): it was un-marked on cancel, so it migrates now.
    click('probe-undo');
    await waitFor(() => expect(migrationQueue.pending).toHaveLength(0));
    act(() => {
      third.fulfill({ status: 'migrated', imageId: 'img-A2' });
      third.finish();
    });
    await expectStatus('saved');
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    expect(saved.cover.imageId).toBe('img-A2');
  });

  it('a settled failure stays marked: no retry loop on later edits', async () => {
    const m = controlledMigration();
    migrationQueue.pending.push(m);
    seedWithCover('data:image/png;base64,AAA');
    renderProbe();
    act(() => m.fulfill({ status: 'failed-keeping-fallback', reason: 'nope' }));
    act(() => m.finish());
    await expectStatus('saved');

    // Later edits re-run the cover effect; the attempted mark must prevent a
    // second migration attempt for the same dataUrl.
    edit();
    edit();
    await expectStatus('saved');
    expect(migrationQueue.pending).toHaveLength(0);
  });
});
