import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { Device } from '@capacitor/device';
import { logger, REPORT_LOG_LIMIT, type LogEntry } from './logger';

/** localStorage key holding the last fatal crash captured on native. */
export const CRASH_STORAGE_KEY = 'DOVEPRESS_LAST_FATAL_CRASH';

/** Rolling plain-text/JSONL debug log kept in the app Documents directory. */
export const DISK_LOG_FILE = 'dovepress_debug.log';

const REPORT_TITLE = 'DovePress diagnostic report';

/** True only inside a real Capacitor native shell. Never throws. */
export function isNative(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

interface CrashRecord {
  message: string;
  stack: string | null;
  timestamp: string;
}

let initialized = false;
let lastMirroredEntryId: string | null = null;
let environmentSnapshot: Record<string, unknown> | null = null;

/**
 * Set while we report a disk-write failure through the logger, so the mirrored
 * logger methods do not re-enter the (broken) disk writer forever.
 */
let suppressMirror = false;

/** Serialized write chain so concurrent appends never clobber each other. */
let writeChain: Promise<void> = Promise.resolve();

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function serialize(value: unknown): string {
  try {
    const json = JSON.stringify(value);
    if (typeof json === 'string') return json;
  } catch {
    /* fall through to a defensive representation */
  }
  try {
    return JSON.stringify({ unserializable: true, preview: String(value) });
  } catch {
    return '{"unserializable":true}';
  }
}

function safeUserAgent(): string | null {
  try {
    if (typeof navigator === 'undefined') return null;
    const ua = navigator.userAgent;
    return typeof ua === 'string' && ua.length > 0 ? ua : null;
  } catch {
    return null;
  }
}

function timestampForFilename(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

async function readDiskLogText(): Promise<string> {
  try {
    const result = await Filesystem.readFile({
      path: DISK_LOG_FILE,
      directory: Directory.Documents,
      encoding: Encoding.UTF8,
    });
    const data = (result as { data?: unknown }).data;
    if (typeof data === 'string') return data;
    if (typeof Blob !== 'undefined' && data instanceof Blob) {
      return await data.text();
    }
    return '';
  } catch {
    // Missing file on first write is expected.
    return '';
  }
}

async function writeDiskChunk(text: string): Promise<void> {
  if (!isNative()) return;
  try {
    const existing = await readDiskLogText();
    await Filesystem.writeFile({
      path: DISK_LOG_FILE,
      directory: Directory.Documents,
      data: existing + text,
      encoding: Encoding.UTF8,
    });
  } catch (err) {
    suppressMirror = true;
    try {
      logger.warn('NATIVE_CRASH', 'Failed to append to native disk log', {
        error: errorText(err),
      });
    } catch {
      /* logging must never throw */
    } finally {
      suppressMirror = false;
    }
  }
}

/**
 * Append text to the on-device debug log (read-then-write; Capacitor has no
 * append API). Native only, never throws, safe to fire-and-forget.
 */
export function appendToDiskLog(text: string): Promise<void> {
  if (!isNative()) return Promise.resolve();
  writeChain = writeChain.then(() => writeDiskChunk(text)).catch(() => undefined);
  return writeChain;
}

function mirrorEntry(entry: LogEntry): void {
  if (suppressMirror) return;
  try {
    if (entry.id === lastMirroredEntryId) return;
    lastMirroredEntryId = entry.id;
    void appendToDiskLog(`${serialize(entry)}\n`).catch(() => undefined);
  } catch {
    /* mirroring must never break logging */
  }
}

type AnyLogMethod = (...args: unknown[]) => unknown;

function isLogEntryLike(value: unknown): value is LogEntry {
  if (typeof value !== 'object' || value === null) return false;
  return typeof (value as { id?: unknown }).id === 'string';
}

function mirrorLoggerMethods(): void {
  const target = logger as unknown as Record<string, AnyLogMethod>;
  const levels = ['debug', 'info', 'warn', 'error'] as const;
  for (const level of levels) {
    const original = target[level];
    if (typeof original !== 'function') continue;
    const bound = original.bind(logger);
    target[level] = (...args: unknown[]): unknown => {
      const result = bound(...args);
      if (isLogEntryLike(result)) mirrorEntry(result);
      return result;
    };
  }
}

function recordCrash(record: CrashRecord): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CRASH_STORAGE_KEY, serialize(record));
    }
  } catch {
    /* storage may be unavailable; keep going */
  }
  try {
    const line = serialize({
      level: 'ERROR',
      subsystem: 'NATIVE_CRASH',
      ...record,
    });
    void appendToDiskLog(`${line}\n`).catch(() => undefined);
  } catch {
    /* crash trapping must never throw */
  }
}

function installCrashTrap(): void {
  if (typeof window === 'undefined') return;

  try {
    window.onerror = (event, _source, _lineno, _colno, error) => {
      try {
        const message =
          typeof event === 'string'
            ? event
            : error instanceof Error
              ? error.message
              : String((event as ErrorEvent | undefined)?.message ?? event);
        const stack =
          error instanceof Error && typeof error.stack === 'string'
            ? error.stack
            : null;
        recordCrash({
          message,
          stack,
          timestamp: new Date().toISOString(),
        });
      } catch {
        /* never throw from a crash handler */
      }
      return false;
    };
  } catch {
    /* ignore */
  }

  try {
    window.onunhandledrejection = (event: PromiseRejectionEvent) => {
      try {
        const reason: unknown = event ? event.reason : undefined;
        const message = reason instanceof Error ? reason.message : String(reason);
        const stack =
          reason instanceof Error && typeof reason.stack === 'string'
            ? reason.stack
            : null;
        recordCrash({
          message,
          stack,
          timestamp: new Date().toISOString(),
        });
      } catch {
        /* never throw from a crash handler */
      }
    };
  } catch {
    /* ignore */
  }
}

const DEVICE_FIELDS = [
  'name',
  'model',
  'platform',
  'operatingSystem',
  'osVersion',
  'manufacturer',
  'isVirtual',
  'webViewVersion',
  'memUsed',
  'diskFree',
  'diskTotal',
] as const;

function captureEnvironmentSnapshot(): void {
  try {
    void Device.getInfo()
      .then((info) => {
        const snapshot: Record<string, unknown> = {};
        const source = (info ?? {}) as unknown as Record<string, unknown>;
        for (const field of DEVICE_FIELDS) {
          const value = source[field];
          // Only report what the API actually returned - never invent numbers.
          if (value !== undefined && value !== null) snapshot[field] = value;
        }
        const ua = safeUserAgent();
        if (ua) snapshot['userAgent'] = ua;
        environmentSnapshot = snapshot;
        logger.info('IOS_BRIDGE', 'Native environment snapshot', snapshot);
      })
      .catch((err: unknown) => {
        logger.warn('IOS_BRIDGE', 'Device.getInfo unavailable', {
          error: errorText(err),
        });
      });
  } catch (err) {
    logger.warn('IOS_BRIDGE', 'Device.getInfo unavailable', {
      error: errorText(err),
    });
  }
}

/**
 * Install verbose native diagnostics. Idempotent, native only: on web this is
 * an immediate no-op so the existing App-level handlers keep working.
 */
export function initMobileLogger(): void {
  if (initialized) return;
  if (!isNative()) return;
  initialized = true;

  try {
    mirrorLoggerMethods();
  } catch {
    /* keep booting even if mirroring fails */
  }
  installCrashTrap();
  captureEnvironmentSnapshot();
}

function currentEnvironmentSnapshot(): Record<string, unknown> {
  if (environmentSnapshot) return environmentSnapshot;
  const snapshot: Record<string, unknown> = {};
  const ua = safeUserAgent();
  if (ua) snapshot['userAgent'] = ua;
  try {
    if (typeof navigator !== 'undefined') {
      if (typeof navigator.platform === 'string') snapshot['platform'] = navigator.platform;
      if (typeof navigator.language === 'string') snapshot['language'] = navigator.language;
    }
  } catch {
    /* ignore */
  }
  snapshot['native'] = isNative();
  return snapshot;
}

function readLastCrash(): string {
  try {
    if (typeof localStorage === 'undefined') return 'none recorded';
    const raw = localStorage.getItem(CRASH_STORAGE_KEY);
    return raw && raw.length > 0 ? raw : 'none recorded';
  } catch {
    return 'none recorded';
  }
}

async function buildReportText(): Promise<string> {
  const lines: string[] = [];
  lines.push(REPORT_TITLE);
  lines.push(`Generated: ${new Date().toISOString()}`);
  lines.push('');
  lines.push('--- ENVIRONMENT ---');
  lines.push(serialize(currentEnvironmentSnapshot()));
  lines.push('');
  lines.push('--- LAST FATAL CRASH ---');
  lines.push(readLastCrash());
  lines.push('');
  lines.push('--- DISK LOG ---');
  if (isNative()) {
    // Let queued appends land before snapshotting the file.
    try {
      await writeChain;
    } catch {
      /* never throws, but be defensive */
    }
    const disk = await readDiskLogText();
    lines.push(disk.length > 0 ? disk : 'no disk log entries recorded');
  } else {
    lines.push('not available on web');
  }
  lines.push('');
  lines.push(`--- RECENT LOG ENTRIES (last ${REPORT_LOG_LIMIT}) ---`);
  try {
    const entries = logger.getEntries().slice(-REPORT_LOG_LIMIT);
    if (entries.length === 0) {
      lines.push('none recorded');
    } else {
      for (const entry of entries) lines.push(serialize(entry));
    }
  } catch {
    lines.push('none recorded');
  }
  lines.push('');
  return lines.join('\n');
}

function downloadViaAnchor(text: string, filename: string): boolean {
  try {
    if (typeof document === 'undefined' || typeof URL === 'undefined') return false;
    if (typeof URL.createObjectURL !== 'function') return false;
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
    return true;
  } catch {
    return false;
  }
}

/**
 * Build a plain-text diagnostic report and hand it to the native share sheet
 * (or a browser download on web). Returns the filename used, or null when the
 * report could not be delivered. Never throws.
 */
export async function exportNativeDiagnosticReport(): Promise<string | null> {
  const filename = `dovepress-diagnostic-${timestampForFilename()}.txt`;
  try {
    const text = await buildReportText();

    if (isNative()) {
      await Filesystem.writeFile({
        path: filename,
        directory: Directory.Cache,
        data: text,
        encoding: Encoding.UTF8,
      });
      const uri = await Filesystem.getUri({
        path: filename,
        directory: Directory.Cache,
      });
      await Share.share({
        title: filename,
        url: uri.uri,
        dialogTitle: 'Share diagnostic report',
      });
      return filename;
    }

    return downloadViaAnchor(text, filename) ? filename : null;
  } catch (err) {
    try {
      logger.error('IOS_BRIDGE', 'Native diagnostic export failed', {
        error: errorText(err),
      });
    } catch {
      /* logging must never throw */
    }
    return null;
  }
}