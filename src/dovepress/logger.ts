import type { Chapter, CustomField, FrontMatter } from './types';

export type LogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';

export type LogSubsystem =
  | 'IMPORT'
  | 'PARSER'
  | 'LAYOUT'
  | 'PDF'
  | 'EPUB'
  | 'STORAGE'
  | 'BACKUP'
  | 'FONTS'
  | 'APP'
  | 'IOS_BRIDGE'
  | 'NATIVE_CRASH'
  | 'MEDIA';

export interface LogErrorInfo {
  name: string;
  message: string;
  stack?: string;
}

export interface LogEntry {
  id: string;
  timestamp: number;
  isoTime: string;
  level: LogLevel;
  subsystem: LogSubsystem;
  message: string;
  metadata?: Record<string, unknown>;
  error?: LogErrorInfo;
}

/** Fixed ring buffer size: the 301st entry discards the oldest (FIFO). */
export const MAX_LOG_ENTRIES = 300;

/** How many of the most recent entries a diagnostic report carries. */
export const REPORT_LOG_LIMIT = 100;

export interface DiagnosticEnvironment {
  userAgent: string | null;
  platform: string | null;
  language: string | null;
  onlineStatus: boolean | null;
  viewport: { width: number; height: number } | null;
  storageQuotaEstimate: { usage: number; quota: number } | null;
}

export interface ManuscriptSummary {
  chapterCount: number;
  wordCount: number;
  title: string;
  themeId: string;
  frontMatterCustomFieldCount: number;
  backMatterCustomFieldCount: number;
}

export interface DiagnosticReport {
  app: { name: string; version: string; timestamp: string };
  environment: DiagnosticEnvironment;
  manuscriptSummary?: ManuscriptSummary;
  recentLogs: LogEntry[];
}

/**
 * Minimal structural view of the app state the reporter needs. A real AppState
 * satisfies this; `backCustomFields` is not part of the FrontMatter interface,
 * so it is read defensively.
 */
export interface DiagnosticState {
  chapters?: Chapter[];
  frontMatter?: FrontMatter & { backCustomFields?: CustomField[] };
  activeThemeId?: string;
}

/** Never throw while probing the host environment. */
function safe<T>(read: () => T | null | undefined): T | null {
  try {
    const value = read();
    return value === undefined || value === null ? null : value;
  } catch {
    return null;
  }
}

function toErrorInfo(error: Error): LogErrorInfo {
  const info: LogErrorInfo = {
    name: safe(() => error.name) ?? 'Error',
    message: safe(() => error.message) ?? '',
  };
  const stack = safe(() => error.stack);
  if (stack) info.stack = stack;
  return info;
}

function countWords(text: string | undefined | null): number {
  if (typeof text !== 'string') return 0;
  const trimmed = text.trim();
  if (trimmed.length === 0) return 0;
  return trimmed.split(/\s+/).length;
}

function fieldCount(fields: CustomField[] | undefined | null): number {
  return Array.isArray(fields) ? fields.length : 0;
}

function collectEnvironment(
  storageQuotaEstimate: { usage: number; quota: number } | null,
): DiagnosticEnvironment {
  return {
    userAgent: safe(() => (typeof navigator === 'undefined' ? null : navigator.userAgent)),
    platform: safe(() => (typeof navigator === 'undefined' ? null : navigator.platform)),
    language: safe(() => (typeof navigator === 'undefined' ? null : navigator.language)),
    onlineStatus: safe(() => (typeof navigator === 'undefined' ? null : navigator.onLine)),
    viewport: safe(() => {
      if (typeof window === 'undefined') return null;
      const width = window.innerWidth;
      const height = window.innerHeight;
      if (typeof width !== 'number' || typeof height !== 'number') return null;
      return { width, height };
    }),
    storageQuotaEstimate,
  };
}

export class DiagnosticLogger {
  private entries: LogEntry[] = [];
  private sequence = 0;
  private storageQuotaEstimate: { usage: number; quota: number } | null = null;

  constructor() {
    this.primeStorageQuota();
  }

  debug(
    subsystem: LogSubsystem,
    message: string,
    metadata?: Record<string, unknown>,
  ): LogEntry {
    return this.record('DEBUG', subsystem, message, metadata);
  }

  info(
    subsystem: LogSubsystem,
    message: string,
    metadata?: Record<string, unknown>,
  ): LogEntry {
    return this.record('INFO', subsystem, message, metadata);
  }

  warn(
    subsystem: LogSubsystem,
    message: string,
    metadata?: Record<string, unknown>,
  ): LogEntry {
    return this.record('WARN', subsystem, message, metadata);
  }

  /** Accepts either an Error (recorded as name/message/stack) or plain metadata. */
  error(
    subsystem: LogSubsystem,
    message: string,
    errorOrMetadata?: Error | Record<string, unknown>,
    metadata?: Record<string, unknown>,
  ): LogEntry {
    let errorInfo: LogErrorInfo | undefined;
    let meta = metadata;
    if (errorOrMetadata instanceof Error) {
      errorInfo = toErrorInfo(errorOrMetadata);
    } else if (errorOrMetadata) {
      meta = meta ?? errorOrMetadata;
    }
    return this.record('ERROR', subsystem, message, meta, errorInfo);
  }

  /** Chronological copy — mutating the result never touches the buffer. */
  getEntries(): LogEntry[] {
    return this.entries.slice();
  }

  clear(): void {
    this.entries = [];
  }

  generateDiagnosticReport(state?: DiagnosticState): DiagnosticReport {
    const report: DiagnosticReport = {
      app: {
        name: 'DovePress',
        version: '1.0.0',
        timestamp: new Date().toISOString(),
      },
      environment: collectEnvironment(this.storageQuotaEstimate),
      recentLogs: this.entries.slice(-REPORT_LOG_LIMIT),
    };

    if (state) {
      const chapters = Array.isArray(state.chapters) ? state.chapters : [];
      const frontMatter = state.frontMatter;
      report.manuscriptSummary = {
        chapterCount: chapters.length,
        wordCount: chapters.reduce((total, chapter) => total + countWords(chapter?.content), 0),
        title: safe(() => frontMatter?.title) ?? '',
        themeId: safe(() => state.activeThemeId) ?? '',
        frontMatterCustomFieldCount: fieldCount(frontMatter?.customFields),
        backMatterCustomFieldCount: fieldCount(frontMatter?.backCustomFields),
      };
    }

    return report;
  }

  /** Returns the filename used, or null when there is no DOM to download from. */
  downloadDiagnosticReport(state?: DiagnosticState): string | null {
    if (typeof document === 'undefined' || typeof URL === 'undefined') return null;
    const report = this.generateDiagnosticReport(state);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `dovepress-diagnostic-${stamp}.json`;

    let url: string | null = null;
    let anchor: HTMLAnchorElement | null = null;
    try {
      const blob = new Blob([JSON.stringify(report, null, 2)], {
        type: 'application/json',
      });
      url = URL.createObjectURL(blob);
      anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      anchor.rel = 'noopener';
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      return filename;
    } catch {
      return null;
    } finally {
      try {
        if (anchor && anchor.parentNode) anchor.parentNode.removeChild(anchor);
      } catch {
        /* ignore cleanup failures */
      }
      try {
        if (url) URL.revokeObjectURL(url);
      } catch {
        /* ignore cleanup failures */
      }
    }
  }

  private record(
    level: LogLevel,
    subsystem: LogSubsystem,
    message: string,
    metadata?: Record<string, unknown>,
    error?: LogErrorInfo,
  ): LogEntry {
    const timestamp = Date.now();
    this.sequence += 1;
    const entry: LogEntry = {
      id: `log-${this.sequence}`,
      timestamp,
      isoTime: new Date(timestamp).toISOString(),
      level,
      subsystem,
      message,
    };
    if (metadata) entry.metadata = metadata;
    if (error) entry.error = error;

    this.entries.push(entry);
    if (this.entries.length > MAX_LOG_ENTRIES) {
      this.entries.splice(0, this.entries.length - MAX_LOG_ENTRIES);
    }
    return entry;
  }

  /** navigator.storage.estimate() is async; cache it, fall back to null. */
  private primeStorageQuota(): void {
    try {
      if (typeof navigator === 'undefined') return;
      const storage = navigator.storage;
      if (!storage || typeof storage.estimate !== 'function') return;
      void storage
        .estimate()
        .then((estimate) => {
          this.storageQuotaEstimate = {
            usage: Number(estimate?.usage ?? 0),
            quota: Number(estimate?.quota ?? 0),
          };
        })
        .catch(() => {
          this.storageQuotaEstimate = null;
        });
    } catch {
      this.storageQuotaEstimate = null;
    }
  }
}

export const logger = new DiagnosticLogger();

export function generateDiagnosticReport(state?: DiagnosticState): DiagnosticReport {
  return logger.generateDiagnosticReport(state);
}

export function downloadDiagnosticReport(state?: DiagnosticState): string | null {
  return logger.downloadDiagnosticReport(state);
}
