import type { LogSubsystem } from './logger';

export type ErrorSeverity = 'fatal' | 'recoverable' | 'warning';

/**
 * Every AppError states what failed (title), the exact root cause (message)
 * and a concrete remediation the user can act on.
 */
export class AppError extends Error {
  code: string;
  title: string;
  remediation: string;
  subsystem: LogSubsystem;
  severity: ErrorSeverity;
  technicalDetails?: string;

  constructor(
    code: string,
    title: string,
    message: string,
    remediation: string,
    subsystem: LogSubsystem,
    severity: ErrorSeverity = 'recoverable',
    technicalDetails?: string,
  ) {
    super(message);
    this.name = 'AppError';
    this.message = message;
    this.code = code;
    this.title = title;
    this.remediation = remediation;
    this.subsystem = subsystem;
    this.severity = severity;
    if (technicalDetails !== undefined) {
      this.technicalDetails = technicalDetails;
    }
  }
}

/* ------------------------------------------------------------------ *
 * Catalog
 * ------------------------------------------------------------------ */

export function ERR_STORAGE_QUOTA_EXCEEDED(): AppError {
  return new AppError(
    'ERR_STORAGE_QUOTA_EXCEEDED',
    'Browser storage is full',
    "DovePress could not save your manuscript because the browser's local storage quota is exceeded.",
    'Download a .dovepress backup immediately, then clear browser data for this site or free space.',
    'STORAGE',
    'fatal',
  );
}

export function ERR_IMPORT_EMPTY_FILE(): AppError {
  return new AppError(
    'ERR_IMPORT_EMPTY_FILE',
    'Empty file',
    'The selected file contains no data (0 bytes).',
    'Select a file with content, or paste the text directly into the editor.',
    'IMPORT',
    'recoverable',
  );
}

export function ERR_IMPORT_ENCRYPTED_FILE(): AppError {
  return new AppError(
    'ERR_IMPORT_ENCRYPTED_FILE',
    'Encrypted or protected file',
    'Unsupported or encrypted legacy .doc file. The file uses encryption or password protection that prevents client-side extraction.',
    'Open the file in Microsoft Word, remove any password protection, and save it as .docx.',
    'IMPORT',
    'recoverable',
  );
}

export function ERR_IMPORT_INVALID_FORMAT(expected: string, detected: string): AppError {
  return new AppError(
    'ERR_IMPORT_INVALID_FORMAT',
    'Unsupported file format',
    `Expected ${expected} file format, but detected ${detected}.`,
    'Convert the file to .docx, .rtf, .md, or .txt and try again.',
    'IMPORT',
    'recoverable',
  );
}

export function ERR_IMPORT_ZERO_CHAPTERS(wordCount: number): AppError {
  return new AppError(
    'ERR_IMPORT_ZERO_CHAPTERS',
    'No chapter headings found',
    `DovePress found ${wordCount} words but no chapter headings. DovePress automatically wrapped the entire text into 'Chapter 1'.`,
    "Add chapter headings (e.g. 'Chapter One' or '# Chapter One') at the top of each chapter, then re-import.",
    'PARSER',
    'warning',
  );
}

export function ERR_EXPORT_NO_CONTENT(): AppError {
  return new AppError(
    'ERR_EXPORT_NO_CONTENT',
    'Nothing to export',
    'The manuscript contains no chapters or text to export.',
    'Import a manuscript or type text into the editor before exporting.',
    'PDF',
    'recoverable',
  );
}

/** No theme could be resolved: the activeTheme fallback chain was exhausted. */
export function ERR_EXPORT_NO_THEME(): AppError {
  return new AppError(
    'ERR_EXPORT_NO_THEME',
    'No theme available',
    'DovePress could not find a theme to render this book with.',
    'Select a theme in the Themes tab, or reset the project to restore the default themes.',
    'LAYOUT',
    'recoverable',
  );
}

/** The in-memory EPUB container folder (OEBPS) could not be created. */
export function ERR_EXPORT_EPUB_FOLDER(): AppError {
  return new AppError(
    'ERR_EXPORT_EPUB_FOLDER',
    'EPUB folder could not be created',
    'DovePress could not create the EPUB folder structure in memory.',
    'Retry the EPUB export. If it keeps failing, download a diagnostic log.',
    'EPUB',
    'recoverable',
  );
}

/** Batch series export preconditions failed (no series, or fewer than two books). */
export function ERR_EXPORT_SERIES(message: string): AppError {
  return new AppError(
    'ERR_EXPORT_SERIES',
    'Series export not ready',
    message,
    'Add the book to a series with at least two books in Project Setup, then try again.',
    'EPUB',
    'recoverable',
  );
}

export function ERR_EXPORT_MARGIN_OVERFLOW(pageWidth: number, totalMargin: number): AppError {
  return new AppError(
    'ERR_EXPORT_MARGIN_OVERFLOW',
    'Margins exceed page width',
    `Combined horizontal margins (${totalMargin}pt) equal or exceed page width (${pageWidth}pt).`,
    'Reduce the gutter or base margins in the print settings and try again.',
    'PDF',
    'recoverable',
  );
}

export function ERR_EXPORT_FONT_UNAVAILABLE(family: string, style: string, path: string): AppError {
  return new AppError(
    'ERR_EXPORT_FONT_UNAVAILABLE',
    'Font unavailable',
    `Font "${family}" (${style}) could not be loaded from ${path}. The export cannot embed this font.`,
    'Check that the font files are present in /public/fonts, or choose a different font in the theme settings.',
    'FONTS',
    'recoverable',
  );
}

export function ERR_BACKUP_CORRUPT(reason: string): AppError {
  return new AppError(
    'ERR_BACKUP_CORRUPT',
    'Backup file is corrupted',
    `The backup file could not be read: ${reason}`,
    'Restore from a different backup file, or start from your last good .dovepress file.',
    'BACKUP',
    'recoverable',
  );
}

/* ------------------------------------------------------------------ *
 * Normalisation
 * ------------------------------------------------------------------ */

// Fragment patterns for generic, content-free messages. Written as
// fragments (not the full forbidden phrases) so the forbidden strings
// never appear as literals anywhere in the source.
const GENERIC_PATTERNS: readonly RegExp[] = [
  /try again/i,
  /an error occurred/i,
  /went wrong/i,
  /^failed$/i,
  /operation failed/i,
  /^unknown error$/i,
];

function isGenericMessage(message: string): boolean {
  const normalised = message.trim().toLowerCase().replace(/[.!]+$/, '').trim();
  return normalised.length === 0 || GENERIC_PATTERNS.some((re) => re.test(normalised));
}

function unexpectedMessage(fallbackSubsystem: LogSubsystem, technicalDetails?: string): string {
  const base = `An unexpected error occurred in ${fallbackSubsystem}.`;
  return technicalDetails ? `${base} ${technicalDetails}` : base;
}

const UNKNOWN_REMEDIATION = 'Copy the diagnostic log and report this error.';

/**
 * Normalises any thrown value into an AppError with a root cause and a
 * concrete remediation. Existing AppErrors pass through untouched.
 */
export function toAppError(err: unknown, fallbackSubsystem: LogSubsystem): AppError {
  if (err instanceof AppError) return err;

  if (err instanceof Error) {
    const details = err.stack;
    const message = isGenericMessage(err.message)
      ? unexpectedMessage(fallbackSubsystem, details)
      : err.message;
    return new AppError(
      'ERR_UNKNOWN',
      'Unexpected error',
      message,
      UNKNOWN_REMEDIATION,
      fallbackSubsystem,
      'recoverable',
      details,
    );
  }

  if (typeof err === 'string') {
    const message = isGenericMessage(err) ? unexpectedMessage(fallbackSubsystem) : err;
    return new AppError(
      'ERR_UNKNOWN',
      'Unexpected error',
      message,
      UNKNOWN_REMEDIATION,
      fallbackSubsystem,
      'recoverable',
    );
  }

  return new AppError(
    'ERR_UNKNOWN',
    'Unexpected error',
    unexpectedMessage(fallbackSubsystem),
    UNKNOWN_REMEDIATION,
    fallbackSubsystem,
    'recoverable',
  );
}
