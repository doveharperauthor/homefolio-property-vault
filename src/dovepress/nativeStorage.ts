import type { AppState } from './types';
import { logger } from './logger';

const STATE_FILENAME = 'dovepress_state.json';
const SAVE_DEBOUNCE_MS = 500;

/**
 * Outcome of one native write as reported to saveNativeState() callers.
 * `skipped` is reported ONLY on web (no native storage exists). It is never
 * reported on a native platform, including for pre-load writes that were
 * superseded behind the load hold.
 */
export type NativeWriteResult = { ok: true; skipped?: true } | { ok: false; message: string };

type NativeSaveCallback = (result: NativeWriteResult) => void;

// Serialized, debounced write queue: at most one debounce timer and one
// in-flight write at a time; the newest pending state always wins.
let pendingState: AppState | null = null;
// Callbacks of every tracked saveNativeState() call coalesced into
// pendingState. They are taken together with pendingState at the flush swap
// point and all receive the result of the one write that carries it.
let pendingCallbacks: NativeSaveCallback[] = [];
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let inFlightWrite: Promise<void> = Promise.resolve();

// ---- Pre-load write hold (edit-before-load race) --------------------------
// NO native write may reach disk before the first loadNativeState() settles:
// the persistence effect fires once at mount with the initial state, and if
// that snapshot (or a startup edit on top of it) reached disk before the read
// completed it would overwrite a genuine backup. saveNativeState() keeps
// coalescing into pendingState as usual; flushNativeSave() parks on this hold
// and takes the snapshot only AFTER release (never the superseded pre-load one).
// Release triggers: loadNativeState()'s settle path (success OR rejection,
// deferred one macrotask so the store can replace a superseded snapshot), or
// teardown: when every outstanding load belongs to an unmounted provider the
// queued snapshot is DISCARDED instead of written ("never flush a snapshot
// after teardown"). The hold is reference-counted PER loadNativeState() call
// so StrictMode's orphaned first load cannot release it for the surviving
// mount (one settling load decrements its own user only).
//
// F-1: LOAD_HOLD_TIMEOUT_MS is DIAGNOSTIC-ONLY. The timer fires to log a
// 'STORAGE' error and to run the per-load `onTimeout` callbacks (the store
// snapshots its document key at that moment for its late-restore guard); it
// NEVER releases the hold. Releasing on the timeout WAS the bug: a parked
// flush would then write the held snapshot (pure defaults or a pre-load edit)
// over the genuine backup while the read was still in flight, and the late
// read could even return those overwritten bytes — two losses, one timeout.
// Trade-off: a read that NEVER settles keeps native writes blocked
// indefinitely. That is accepted, because releasing early is exactly the
// backup-overwrite this hold exists to prevent, and localStorage persistence
// is unaffected (verified: flushNativeSave has no production callers and
// loadNativeState is called only from the store startup effect). Do NOT
// reintroduce a timeout-release path (test helper, debug hook or refactor):
// there is exactly one release funnel per load — the `finally` settle below —
// plus the teardown drop, which discards instead of writing.
export const LOAD_HOLD_TIMEOUT_MS = 2500;

interface LoadHold {
  promise: Promise<void>;
  settle: () => void;
  cancelChecks: Array<() => boolean>;
  timeoutChecks: Array<() => void>;
}
let loadHold: LoadHold | null = null;
let loadHoldTimer: ReturnType<typeof setTimeout> | null = null;
let loadHoldUsers = 0;
let loadHoldTimedOut = false;

/** True once the current (or last) load hold hit LOAD_HOLD_TIMEOUT_MS. */
export function didLoadHoldTimeOut(): boolean {
  return loadHoldTimedOut;
}

function acquireLoadHold(isCancelled?: () => boolean, onTimeout?: () => void): LoadHold {
  loadHoldUsers += 1;
  if (loadHold === null) {
    let settle!: () => void;
    const promise = new Promise<void>((resolve) => {
      settle = resolve;
    });
    loadHold = { promise, settle, cancelChecks: [], timeoutChecks: [] };
    loadHoldTimedOut = false;
    loadHoldTimer = setTimeout(() => {
      onLoadHoldTimeout();
    }, LOAD_HOLD_TIMEOUT_MS);
  }
  if (isCancelled !== undefined) {
    loadHold.cancelChecks.push(isCancelled);
  }
  if (onTimeout !== undefined) {
    loadHold.timeoutChecks.push(onTimeout);
  }
  return loadHold;
}

function dropIfAbandoned(): void {
  const checks = loadHold?.cancelChecks ?? [];
  if (checks.length > 0 && checks.every((isCancelled) => isCancelled())) {
    // Every outstanding load belongs to an unmounted provider: drop the queued
    // pre-load snapshot instead of writing it after teardown.
    pendingState = null;
    // Their owners unmounted: drop the callbacks without calling them.
    pendingCallbacks = [];
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  }
}

// F-1: DIAGNOSTIC ONLY — this must never release the hold (see above).
function onLoadHoldTimeout(): void {
  loadHoldTimedOut = true;
  for (const onTimeout of loadHold?.timeoutChecks ?? []) {
    try {
      onTimeout();
    } catch {
      // A snapshot callback must never break the diagnostic path.
    }
  }
  logger.error('STORAGE', 'Load hold timed out: native writes stay blocked until the read settles', {
    timeoutMs: LOAD_HOLD_TIMEOUT_MS,
  });
}

function settleLoadHold(): void {
  dropIfAbandoned();
  if (loadHoldTimer !== null) {
    clearTimeout(loadHoldTimer);
    loadHoldTimer = null;
  }
  const hold = loadHold;
  loadHold = null;
  loadHoldUsers = 0;
  hold?.settle();
}

function releaseLoadHold(hold: LoadHold): void {
  if (loadHold !== hold) return;
  loadHoldUsers = Math.max(0, loadHoldUsers - 1);
  if (loadHoldUsers === 0) {
    settleLoadHold();
  }
}

// WORKER FIX (round 15): the `@capacitor/core` module is imported ONCE and
// shared. The actual mechanism (not folklore): concurrent dynamic imports of
// the same specifier are not deterministic under the test runner, so a load
// and a simultaneous mount-time save could observe DIFFERENT module instances
// — the startup load saw "native" while the save saw "web" and silently
// dropped its write. Tests therefore warm the cache with ONE sequential
// `await import()` before any code under test runs (see the storage test
// files), and this memoization de-duplicates concurrent attempts in
// production. The module object is a singleton in production, so sharing one
// import promise only removes a duplicate load. The platform CHECK still runs
// fresh on every call (tests toggle `isNativePlatform()` per test). A rejected
// import is NOT cached: the cache is cleared on failure so a later call
// retries instead of poisoning every later save, while concurrent callers
// share one attempt instead of forking two module instances.
let capacitorCorePromise: Promise<typeof import('@capacitor/core')> | null = null;
function loadCapacitorCore(): Promise<typeof import('@capacitor/core')> {
  if (capacitorCorePromise === null) {
    const pending = import('@capacitor/core');
    pending.catch(() => {
      if (capacitorCorePromise === pending) capacitorCorePromise = null;
    });
    capacitorCorePromise = pending;
  }
  return capacitorCorePromise;
}

/**
 * True only on Capacitor native platforms (iOS/Android). Web always gets
 * `false`, so shared code can call the native helpers unconditionally.
 * Every `@capacitor/*` module is loaded dynamically, never statically.
 */

// F-5 (root cause, reproduced 2026-11-23): the same divergence that hit
// `@capacitor/core` hits `@capacitor/filesystem` too. Under StrictMode the
// store fires two concurrent loads; the two concurrent dynamic imports of
// `@capacitor/filesystem` resolved to DIFFERENT module instances — one the
// test mock (`readFile`/`writeFile`), the other the real module (no
// enumerable keys, read rejected with no native runtime) — even though a
// sequential warm-up import had already run. So the filesystem import is
// memoized exactly like the core import: the first import wins once and
// concurrent callers share the one promise instead of forking two module
// instances. A rejected import is NOT cached: the cache is cleared on
// failure so a later call retries instead of poisoning every later save.
let filesystemPromise: Promise<typeof import('@capacitor/filesystem')> | null = null;
function loadCapacitorFilesystem(): Promise<typeof import('@capacitor/filesystem')> {
  if (filesystemPromise === null) {
    const pending = import('@capacitor/filesystem');
    pending.catch(() => {
      if (filesystemPromise === pending) filesystemPromise = null;
    });
    filesystemPromise = pending;
  }
  return filesystemPromise;
}
// Platform probe shared by isNativeStorageAvailable() and saveNativeState().
// `native: null` means the @capacitor/core import failed, so the platform is
// unknown. saveNativeState() reports that to tracked callers as a failure and
// never as `skipped`: on a native platform it is a transient failure, and a
// `skipped` result would permanently drop native from the save status.
type PlatformProbe = { native: boolean } | { native: null; message: string };

async function probeNativePlatform(): Promise<PlatformProbe> {
  try {
    const { Capacitor } = await loadCapacitorCore();
    return { native: Capacitor.isNativePlatform() };
  } catch (err) {
    // Two situations that must never be conflated (F-5):
    //  * no Capacitor runtime at all (plain web build): there is nothing
    //    native to talk to — fine;
    //  * a TRANSIENT `@capacitor/core` import failure on a native platform:
    //    returning false here makes saveNativeState() early-return and
    //    SILENTLY DROP the write, so the failure is recorded on the STORAGE
    //    channel instead of disappearing. The rejection is not cached (see
    //    loadCapacitorCore), so the next call retries the import.
    //    saveNativeState() still drops the write, but now reports it to
    //    tracked callers as `{ ok: false }` (never `skipped`).
    const message = err instanceof Error ? err.message : String(err);
    logger.warn('STORAGE', 'Failed to import @capacitor/core (treating as non-native)', {
      error: message,
    });
    return { native: null, message };
  }
}

export async function isNativeStorageAvailable(): Promise<boolean> {
  return (await probeNativePlatform()).native === true;
}

/**
 * Tri-state platform probe: 'native' / 'web' / 'unknown' (the @capacitor/core
 * import failed). Reuses the memoized core import. Never throws.
 */
export type NativePlatformState = 'native' | 'web' | 'unknown';
export async function probeNativePlatformState(): Promise<NativePlatformState> {
  const probe = await probeNativePlatform();
  if (probe.native === null) return 'unknown';
  return probe.native ? 'native' : 'web';
}

function serializeForPersist(state: AppState): string {
  // Mirrors `saveToStorage` in store.tsx: `storageError` is runtime-only.
  const { storageError: _omit, isSaving: _omitSaving, ...persisted } = state;
  void _omit;
  void _omitSaving;
  return JSON.stringify(persisted);
}

async function backupCorruptFile(raw: string): Promise<void> {
  const backupPath = `dovepress_corrupt_${Date.now()}.json`;
  try {
    const { Filesystem, Directory, Encoding } = await loadCapacitorFilesystem();
    await Filesystem.writeFile({
      path: backupPath,
      directory: Directory.Documents,
      encoding: Encoding.UTF8,
      data: raw,
    });
  } catch (err) {
    logger.error('STORAGE', 'Failed to back up corrupt native state', {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Read persisted state from `Directory.Documents/dovepress_state.json`.
 * Returns `null` on web, on first launch (missing file), or when the file is
 * corrupt — corrupt bytes are preserved in a timestamped backup first.
 * Never throws for corrupt data.
 */
async function readNativeState(): Promise<AppState | null> {
  if (!(await isNativeStorageAvailable())) {
    return null;
  }

  const { Filesystem, Directory, Encoding } = await loadCapacitorFilesystem();

  let raw: string;
  try {
    const result = await Filesystem.readFile({
      path: STATE_FILENAME,
      directory: Directory.Documents,
      encoding: Encoding.UTF8,
    });
    raw = typeof result.data === 'string' ? result.data : String(result.data);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // Missing file is a normal first launch, not an error.
    if (/does not exist|not found|no such file|ENOENT/i.test(message)) {
      return null;
    }
    logger.error('STORAGE', 'Failed to read native state', { error: message });
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    await backupCorruptFile(raw);
    logger.error('STORAGE', 'Corrupt native state (JSON parse failed)', {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    await backupCorruptFile(raw);
    logger.error('STORAGE', 'Corrupt native state (payload is not an object)', {
      received: Array.isArray(parsed) ? 'array' : typeof parsed,
    });
    return null;
  }

  return parsed as AppState;
}

export async function loadNativeState(
  isCancelled?: () => boolean,
  onTimeout?: () => void,
): Promise<AppState | null> {
  // The hold is armed synchronously — before the first await — so the
  // persistence effect's mount write (the startup effect runs before it) cannot
  // reach disk before this read settles. `onTimeout` runs together with the
  // timeout diagnostic (see onLoadHoldTimeout) so the caller can snapshot its
  // document key at that moment; it is never a release trigger.
  const hold = acquireLoadHold(isCancelled, onTimeout);
  try {
    return await readNativeState();
  } finally {
    // Deferred one macrotask: the store's settle continuation (restore/seed
    // decision) runs in a microtask right after this promise settles, so it can
    // still replace a superseded pre-load snapshot via saveNativeState() before
    // any parked flushNativeSave() resumes. Runs on rejection too — a rejected
    // load must not block writes forever.
    setTimeout(() => {
      releaseLoadHold(hold);
    }, 0);
  }
}

async function writeNativeState(state: AppState): Promise<NativeWriteResult> {
  try {
    const { Filesystem, Directory, Encoding } = await loadCapacitorFilesystem();
    await Filesystem.writeFile({
      path: STATE_FILENAME,
      directory: Directory.Documents,
      encoding: Encoding.UTF8,
      data: serializeForPersist(state),
    });
    return { ok: true };
  } catch (err) {
    // A failed write must never throw to the caller; it is returned instead.
    const message = err instanceof Error ? err.message : String(err);
    logger.error('STORAGE', 'Failed to write native state', { error: message });
    return { ok: false, message };
  }
}

function settleCallbacks(callbacks: readonly NativeSaveCallback[], result: NativeWriteResult): void {
  for (const onSettled of callbacks) {
    try {
      onSettled(result);
    } catch (err) {
      // A caller's callback must never break the write queue.
      logger.error('STORAGE', 'Native save callback threw', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}

/**
 * Queue a debounced (500 ms) native write. On web this resolves immediately
 * without touching the filesystem. Rapid calls collapse to the latest state.
 * Never throws; use `flushNativeSave()` to await completion deterministically.
 *
 * `onSettled` (optional) reports how this call's state reached disk:
 *  - web: `{ ok: true, skipped: true }`, immediately;
 *  - @capacitor/core import failed (platform unknown): `{ ok: false }`,
 *    immediately. The write is dropped as before, and it is never reported
 *    as `skipped`;
 *  - native: queued with pendingState and fired once the write that carries
 *    it settles. Coalesced calls, tracked or not, share that write's result,
 *    including calls parked behind the load hold. Callbacks are dropped
 *    uncalled only by the teardown drop (see dropIfAbandoned).
 */
export async function saveNativeState(
  state: AppState,
  onSettled?: NativeSaveCallback,
): Promise<void> {
  const probe = await probeNativePlatform();
  if (probe.native === null) {
    if (onSettled !== undefined) {
      settleCallbacks([onSettled], {
        ok: false,
        message: `Could not detect the platform (@capacitor/core failed to load): ${probe.message}`,
      });
    }
    return;
  }
  if (!probe.native) {
    if (onSettled !== undefined) {
      settleCallbacks([onSettled], { ok: true, skipped: true });
    }
    return;
  }

  pendingState = state;
  if (onSettled !== undefined) {
    pendingCallbacks.push(onSettled);
  }
  if (debounceTimer === null) {
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      void flushNativeSave();
    }, SAVE_DEBOUNCE_MS);
  }
}

/**
 * Cancel the debounce timer, immediately enqueue the pending write (if any)
 * and await it together with any in-flight write. Deterministic seam for
 * tests.
 *
 * F-12: on web this may briefly PARK on the mount-time load hold (one
 * macrotask) even though saveNativeState() is a no-op there. That is
 * deliberate. Do NOT "fix" it with a synchronous-looking
 * `isNativeStorageAvailable()` short-circuit: that check is ASYNC and before
 * the first successful `@capacitor/core` import there is no synchronous
 * platform signal, so short-circuiting would SILENTLY DROP a pending native
 * write whenever that import fails transiently on a native platform (the
 * second half of F-5) — a cosmetic mismatch must not become a data-loss path.
 * The hold itself does not settle for a hung load (see LOAD_HOLD_TIMEOUT_MS):
 * a read that never settles blocks native writes indefinitely, accepted
 * because releasing early is the backup-overwrite bug the hold exists to
 * prevent (localStorage persistence is unaffected — flushNativeSave has no
 * production callers).
 */
export async function flushNativeSave(): Promise<void> {
  // While the pre-load hold is armed, park here: a flush must write the true
  // latest snapshot (taken after release) and never the superseded pre-load
  // one. The hold settles on load settle or teardown drop (a hung load parks
  // here forever — see the comment above).
  if (loadHold !== null) {
    await loadHold.promise;
  }
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }

  if (pendingState !== null) {
    const toWrite = pendingState;
    const callbacks = pendingCallbacks;
    pendingState = null;
    pendingCallbacks = [];
    inFlightWrite = inFlightWrite.then(async () => {
      const result = await writeNativeState(toWrite);
      settleCallbacks(callbacks, result);
    });
  }

  await inFlightWrite;
}
