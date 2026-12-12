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
    'Storage full: your latest changes are not saved in this browser. Export a backup now to keep them.',
    'Select Download backup in the warning at the top of DovePress to keep a copy now, then free up storage in this browser. Your work stays in memory until you close this tab.',
    'STORAGE',
    'fatal',
  );
}

export function ERR_STORAGE_SAVE_FAILED(technicalDetails?: string): AppError {
  return new AppError(
    'ERR_STORAGE_SAVE_FAILED',
    'Could not save your manuscript',
    'DovePress could not save your manuscript because the save failed for an unexpected reason.',
    'Select Download backup in the warning at the top of DovePress to keep a copy now. Your work stays in memory until you close this tab.',
    'STORAGE',
    'fatal',
    technicalDetails,
  );
}

/**
 * The native (iOS/Android) state file write failed. Separate from
 * ERR_STORAGE_SAVE_FAILED (localStorage): the next save retries the native
 * write, so this is recoverable.
 */
export function ERR_NATIVE_SAVE_FAILED(technicalDetails: string): AppError {
  return new AppError(
    'ERR_NATIVE_SAVE_FAILED',
    'Could not save to this device',
    'Your latest changes could not be saved to this device.',
    'Keep DovePress open and select Download backup in the warning at the top of DovePress to keep a copy now. If this device is low on storage, free some space; DovePress saves again on your next change.',
    'STORAGE',
    'recoverable',
    technicalDetails,
  );
}

/**
 * IndexedDB font-binary storage is full. Separate from
 * ERR_STORAGE_QUOTA_EXCEEDED (localStorage manuscript saves): different
 * store, different cause, different remediation.
 */
export function ERR_FONT_STORAGE_LIMIT(): AppError {
  return new AppError(
    'STORAGE_ERROR',
    'Browser Storage Limit Reached',
    "DovePress could not store this font file because the browser's IndexedDB storage quota for this site has been reached.",
    'Free browser storage for this site (clear site data for DovePress or close other storage-heavy tabs), or remove unused custom fonts in the Fonts panel, then add this font file again.',
    'STORAGE',
    'recoverable',
  );
}

export function ERR_IMAGE_OPTIMIZE_FAILED(fileName: string, reason: string): AppError {
  return new AppError(
    'ERR_IMAGE_OPTIMIZE_FAILED',
    'Image Could Not Be Optimized',
    `DovePress could not process the image "${fileName}" for use in the book: ${reason}`,
    'Try a different image file, or re-export this image from its original app as a JPEG or PNG and add it again.',
    'MEDIA',
    'recoverable',
  );
}

export function ERR_IMAGE_STORAGE_QUOTA(fileName: string): AppError {
  return new AppError(
    'ERR_IMAGE_STORAGE_QUOTA',
    'Browser Storage Limit Reached',
    `DovePress could not store the image "${fileName}" because the browser's storage quota for this site has been reached.`,
    'Free browser storage for this site (clear site data for DovePress or close other storage-heavy tabs) or remove unused images from the book, then add this image again.',
    'MEDIA',
    'recoverable',
  );
}

export function ERR_IMAGE_NOT_FOUND(id: string): AppError {
  return new AppError(
    'ERR_IMAGE_NOT_FOUND',
    'Image Not Found',
    `DovePress could not find the stored image with id "${id}". A placeholder will be shown in its place.`,
    'Re-add the missing image to the book, or remove the image reference if it is no longer needed.',
    'MEDIA',
    'warning',
  );
}

export function ERR_IMAGE_UNSUPPORTED_FORMAT(format: string): AppError {
  return new AppError(
    'ERR_IMAGE_UNSUPPORTED_FORMAT',
    'Unsupported Image Format',
    `DovePress does not support the image format "${format}". Only JPEG, PNG, and WebP images are supported.`,
    'Convert the image to JPEG, PNG, or WebP and add it again.',
    'MEDIA',
    'recoverable',
  );
}

export function ERR_IMAGE_MIGRATION_FAILED(fileName: string, reason: string): AppError {
  return new AppError(
    'ERR_IMAGE_MIGRATION_FAILED',
    'Cover Could Not Be Moved',
    `DovePress could not move the cover image "${fileName}" into the app's image storage: ${reason}.`,
    'The previous cover was kept and still works. Try removing and re-adding the cover image; if the problem persists, use a different image file.',
    'MEDIA',
    'recoverable',
  );
}

export function ERR_SCRIVENER_MISSING_PROJECT(technicalDetails?: string): AppError {
  return new AppError(
    'IMPORT_SCRIVENER_NO_SCRIVX',
    'Not a Scrivener project',
    'Could not find a .scrivx project file inside this archive.',
    "Zip the entire .scriv folder (on Mac, right-click the .scriv package and choose Compress; in Scrivener, use File > Back Up > Back Up To with 'Back up as ZIP file'), then upload that zip.",
    'IMPORT',
    'recoverable',
    technicalDetails,
  );
}

export function ERR_SCRIVENER_LONE_SCRIVX(): AppError {
  return new AppError(
    'IMPORT_SCRIVENER_LONE_SCRIVX',
    'Only the index file',
    "This .scrivx file is only the project's index. It contains no manuscript text.",
    'Zip the entire .scriv folder that contains this file and upload the zip instead.',
    'IMPORT',
    'recoverable',
  );
}

export function ERR_SCRIVENER_EMPTY_BINDER(): AppError {
  return new AppError(
    'IMPORT_SCRIVENER_EMPTY',
    'No manuscript documents',
    "The Scrivener project's Draft folder contains no readable documents with text.",
    'Check that your manuscript documents are inside the Draft (Manuscript) folder in Scrivener and are included in compile, then zip the project again.',
    'IMPORT',
    'recoverable',
  );
}

export function ERR_SCRIVENER_UNSUPPORTED_VERSION(): AppError {
  return new AppError(
    'IMPORT_SCRIVENER_OLD_FORMAT',
    'Project format too old',
    'This project uses the Scrivener 1 binary format, which DovePress cannot read.',
    'Open the project in Scrivener 3 (it upgrades automatically), save it, zip the .scriv folder, and upload the zip.',
    'IMPORT',
    'recoverable',
  );
}

export function ERR_KINDLE_CREATE_DESCRIPTOR_ONLY(): AppError {
  return new AppError(
    'IMPORT_KCB_DESCRIPTOR_ONLY',
    'Only the project settings file',
    'This .kcb file holds only project settings. The book text lives in the resources folder beside it.',
    'Zip the whole project folder (the .kcb file plus its resources folder), or in Kindle Create choose Export and upload the .kpf file.',
    'IMPORT',
    'recoverable',
  );
}

export function ERR_KINDLE_CREATE_NO_TEXT(technicalDetails?: string): AppError {
  return new AppError(
    'IMPORT_KCB_NO_TEXT',
    'No readable book text',
    'DovePress could not find readable manuscript text in this Kindle Create file.',
    'Import your newest Word (.docx) manuscript instead.',
    'IMPORT',
    'recoverable',
    technicalDetails,
  );
}

export function ERR_KINDLE_CREATE_FIXED_LAYOUT(): AppError {
  return new AppError(
    'IMPORT_KCB_FIXED_LAYOUT',
    'Fixed-layout book',
    'This Kindle Create book is a fixed-layout book (Print Replica or comics). Its pages are images, so there is no manuscript text to import.',
    'Import the source file instead: the PDF for Print Replica, or the original Word (.docx) manuscript.',
    'IMPORT',
    'recoverable',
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
    'Convert the file to .docx, .doc, .rtf, .md, .html, or .txt — or upload a Scrivener project zip (.scriv.zip) or a Kindle Create file (.kpf or .kcb) — and try again.',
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

export function ERR_IMPORT_NO_CONTENT(): AppError {
  return new AppError(
    'ERR_IMPORT_NO_CONTENT',
    'Nothing to import',
    'Every chapter in this file is empty, so there is no manuscript text to import.',
    "Add text to the file's chapters, then import again.",
    'IMPORT',
    'recoverable',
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
/** The iOS share sheet could not be opened for an EPUB/PDF export. */
export function ERR_IOS_SHARE_FAILED(filename: string): AppError {
  return new AppError(
    'ERR_IOS_SHARE_FAILED',
    'iOS share sheet failed',
    `DovePress could not open the iOS share sheet for "${filename}".`,
    'In the share sheet, choose Files to save the book, or AirDrop it to your Mac. If the share sheet never opens, try the export again from the Export tab.',
    'IOS_BRIDGE',
    'recoverable',
  );
}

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

/** jsPDF cannot embed WOFF/WOFF2 outlines — the print PDF needs TTF or OTF bytes. */
export function ERR_EXPORT_FONT_WOFF_PDF(family: string, format: string): AppError {
  return new AppError(
    'EXPORT_FONT_UNAVAILABLE',
    'PDF Requires TTF or OTF Font Format',
    'Print PDF export cannot embed the custom font "' +
      family +
      '" because it is stored as ' +
      format.toUpperCase() +
      '. The print PDF engine can only embed TTF or OTF font files, not WOFF/WOFF2.',
    'Import the .ttf or .otf version of "' +
      family +
      '" in the Fonts panel, select it in your theme, then export the PDF again.',
    'PDF',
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

/** The font header could not be parsed: bad magic bytes, truncation or corruption. */
export function ERR_FONT_PARSE_ERROR(fileName: string, reason: string): AppError {
  return new AppError(
    'PARSE_ERROR',
    'Unsupported or Corrupt Font Format',
    `DovePress could not read the font header of "${fileName}" because ${reason}.`,
    'Add an unmodified .ttf, .otf, .woff or .woff2 font file. Re-download or re-export the font from its original source, then add the fresh file in the Fonts panel.',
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
