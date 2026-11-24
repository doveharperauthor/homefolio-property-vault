/**
 * DovePress — silent haptic feedback.
 *
 * This module is shared with the web build, so Capacitor is NEVER imported
 * statically: it is loaded lazily with `await import()` and only inside the
 * native-platform check — the same pattern as `downloadBlob` in
 * `src/dovepress/export.ts`.
 *
 * Every helper is a no-op off-native and swallows native failures
 * (permissions / missing hardware): haptics are invisible feedback and must
 * never throw, never render, and never change the UI.
 */

/** Shape of the lazily imported `@capacitor/haptics` plugin (type-only). */
type HapticsApi = typeof import('@capacitor/haptics');

/**
 * Load the haptics plugin only on a native platform.
 * Resolves to `null` on the web without ever touching the native module.
 */
async function loadNativeHaptics(): Promise<HapticsApi | null> {
  // Both dynamic imports AND the platform check are inside the try: a failed
  // @capacitor/core import, a throwing isNativePlatform(), or a failed
  // @capacitor/haptics import must all resolve to null so no helper ever
  // rejects — for `void` callers (which would otherwise leave an unhandled
  // promise rejection) and for awaiting callers alike. Nothing is memoized, so
  // one failed import can never poison later calls (and the web path returns
  // null before the haptics import is attempted at all).
  try {
    const { Capacitor } = await import('@capacitor/core');
    if (!Capacitor.isNativePlatform()) {
      return null;
    }
    return await import('@capacitor/haptics');
  } catch {
    return null;
  }
}

/** Light impact — plain UI taps (tabs, buttons, row moves). */
export async function hapticTap(): Promise<void> {
  const haptics = await loadNativeHaptics();
  if (haptics === null) return;
  const { Haptics, ImpactStyle } = haptics;
  await Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
}

/** Selection tick — sliders, steppers and other value changes. */
export async function hapticSelection(): Promise<void> {
  const haptics = await loadNativeHaptics();
  if (haptics === null) return;
  const { Haptics } = haptics;
  await Haptics.selectionChanged().catch(() => {});
}

/** Medium impact — deliberate actions (replace, split, confirm). */
export async function hapticAction(): Promise<void> {
  const haptics = await loadNativeHaptics();
  if (haptics === null) return;
  const { Haptics, ImpactStyle } = haptics;
  await Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {});
}

/** Heavy impact — strong emphasis. */
export async function hapticHeavy(): Promise<void> {
  const haptics = await loadNativeHaptics();
  if (haptics === null) return;
  const { Haptics, ImpactStyle } = haptics;
  await Haptics.impact({ style: ImpactStyle.Heavy }).catch(() => {});
}

/** Success notification — export / restore completed. */
export async function hapticSuccess(): Promise<void> {
  const haptics = await loadNativeHaptics();
  if (haptics === null) return;
  const { Haptics, NotificationType } = haptics;
  await Haptics.notification({ type: NotificationType.Success }).catch(() => {});
}

/** Warning notification — e.g. preflight blocking errors. */
export async function hapticWarning(): Promise<void> {
  const haptics = await loadNativeHaptics();
  if (haptics === null) return;
  const { Haptics, NotificationType } = haptics;
  await Haptics.notification({ type: NotificationType.Warning }).catch(() => {});
}

/** Error notification — e.g. storage-quota / margin-overflow dialogs. */
export async function hapticError(): Promise<void> {
  const haptics = await loadNativeHaptics();
  if (haptics === null) return;
  const { Haptics, NotificationType } = haptics;
  await Haptics.notification({ type: NotificationType.Error }).catch(() => {});
}
