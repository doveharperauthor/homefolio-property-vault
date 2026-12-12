import { describe, it, expect } from 'vitest';
import {
  AppError,
  ERR_STORAGE_QUOTA_EXCEEDED,
  ERR_IMPORT_EMPTY_FILE,
  ERR_IMPORT_ENCRYPTED_FILE,
  ERR_IMPORT_INVALID_FORMAT,
  ERR_IMPORT_ZERO_CHAPTERS,
  ERR_EXPORT_NO_CONTENT,
  ERR_EXPORT_MARGIN_OVERFLOW,
  ERR_EXPORT_FONT_UNAVAILABLE,
  ERR_BACKUP_CORRUPT,
  toAppError,
} from '../dovepress/errors';
import { buildPdf } from '../dovepress/export';
import { DEFAULT_THEMES } from '../dovepress/themes';
import type { AppState } from '../dovepress/types';

describe('AppError shape', () => {
  it('is an Error subclass named AppError with the message set', () => {
    const err = new AppError(
      'ERR_TEST',
      'Test title',
      'Root cause message.',
      'Do the concrete thing.',
      'IMPORT',
    );
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(AppError);
    expect(err.name).toBe('AppError');
    expect(err.message).toBe('Root cause message.');
    expect(err.code).toBe('ERR_TEST');
    expect(err.title).toBe('Test title');
    expect(err.remediation).toBe('Do the concrete thing.');
    expect(err.subsystem).toBe('IMPORT');
    expect(err.severity).toBe('recoverable');
    expect(err.technicalDetails).toBeUndefined();
  });

  it('accepts an explicit severity and technical details', () => {
    const err = new AppError(
      'ERR_TEST2',
      'Title',
      'Message',
      'Remediation',
      'STORAGE',
      'fatal',
      'stack trace here',
    );
    expect(err.severity).toBe('fatal');
    expect(err.technicalDetails).toBe('stack trace here');
  });
});

describe('error catalog', () => {
  const cases: Array<{
    name: string;
    make: () => AppError;
    code: string;
    title: string;
    message: string;
    remediation: string;
    subsystem: string;
    severity: string;
  }> = [
    {
      name: 'ERR_STORAGE_QUOTA_EXCEEDED',
      make: () => ERR_STORAGE_QUOTA_EXCEEDED(),
      code: 'ERR_STORAGE_QUOTA_EXCEEDED',
      title: 'Browser storage is full',
      message:
        'Storage full: your latest changes are not saved in this browser. Export a backup now to keep them.',
      remediation:
        'Select Download backup in the warning at the top of DovePress to keep a copy now, then free up storage in this browser. Your work stays in memory until you close this tab.',
      subsystem: 'STORAGE',
      severity: 'fatal',
    },
    {
      name: 'ERR_IMPORT_EMPTY_FILE',
      make: () => ERR_IMPORT_EMPTY_FILE(),
      code: 'ERR_IMPORT_EMPTY_FILE',
      title: 'Empty file',
      message: 'The selected file contains no data (0 bytes).',
      remediation: 'Select a file with content, or paste the text directly into the editor.',
      subsystem: 'IMPORT',
      severity: 'recoverable',
    },
    {
      name: 'ERR_IMPORT_ENCRYPTED_FILE',
      make: () => ERR_IMPORT_ENCRYPTED_FILE(),
      code: 'ERR_IMPORT_ENCRYPTED_FILE',
      title: 'Encrypted or protected file',
      message:
        'Unsupported or encrypted legacy .doc file. The file uses encryption or password protection that prevents client-side extraction.',
      remediation:
        'Open the file in Microsoft Word, remove any password protection, and save it as .docx.',
      subsystem: 'IMPORT',
      severity: 'recoverable',
    },
    {
      name: 'ERR_IMPORT_INVALID_FORMAT',
      make: () => ERR_IMPORT_INVALID_FORMAT('DOCX', 'Non-Zip Binary'),
      code: 'ERR_IMPORT_INVALID_FORMAT',
      title: 'Unsupported file format',
      message: 'Expected DOCX file format, but detected Non-Zip Binary.',
      remediation: 'Convert the file to .docx, .doc, .rtf, .md, .html, or .txt — or upload a Scrivener project zip (.scriv.zip) or a Kindle Create file (.kpf or .kcb) — and try again.',
      subsystem: 'IMPORT',
      severity: 'recoverable',
    },
    {
      name: 'ERR_IMPORT_ZERO_CHAPTERS',
      make: () => ERR_IMPORT_ZERO_CHAPTERS(5000),
      code: 'ERR_IMPORT_ZERO_CHAPTERS',
      title: 'No chapter headings found',
      message:
        "DovePress found 5000 words but no chapter headings. DovePress automatically wrapped the entire text into 'Chapter 1'.",
      remediation:
        "Add chapter headings (e.g. 'Chapter One' or '# Chapter One') at the top of each chapter, then re-import.",
      subsystem: 'PARSER',
      severity: 'warning',
    },
    {
      name: 'ERR_EXPORT_NO_CONTENT',
      make: () => ERR_EXPORT_NO_CONTENT(),
      code: 'ERR_EXPORT_NO_CONTENT',
      title: 'Nothing to export',
      message: 'The manuscript contains no chapters or text to export.',
      remediation: 'Import a manuscript or type text into the editor before exporting.',
      subsystem: 'PDF',
      severity: 'recoverable',
    },
    {
      name: 'ERR_EXPORT_MARGIN_OVERFLOW',
      make: () => ERR_EXPORT_MARGIN_OVERFLOW(432, 460),
      code: 'ERR_EXPORT_MARGIN_OVERFLOW',
      title: 'Margins exceed page width',
      message: 'Combined horizontal margins (460pt) equal or exceed page width (432pt).',
      remediation: 'Reduce the gutter or base margins in the print settings and try again.',
      subsystem: 'PDF',
      severity: 'recoverable',
    },
    {
      name: 'ERR_EXPORT_FONT_UNAVAILABLE',
      make: () => ERR_EXPORT_FONT_UNAVAILABLE('EB Garamond', 'italic', '/fonts/EBGaramond-Italic.ttf'),
      code: 'ERR_EXPORT_FONT_UNAVAILABLE',
      title: 'Font unavailable',
      message:
        'Font "EB Garamond" (italic) could not be loaded from /fonts/EBGaramond-Italic.ttf. The export cannot embed this font.',
      remediation:
        'Check that the font files are present in /public/fonts, or choose a different font in the theme settings.',
      subsystem: 'FONTS',
      severity: 'recoverable',
    },
    {
      name: 'ERR_BACKUP_CORRUPT',
      make: () => ERR_BACKUP_CORRUPT('JSON parse error at byte 12'),
      code: 'ERR_BACKUP_CORRUPT',
      title: 'Backup file is corrupted',
      message: 'The backup file could not be read: JSON parse error at byte 12',
      remediation:
        'Restore from a different backup file, or start from your last good .dovepress file.',
      subsystem: 'BACKUP',
      severity: 'recoverable',
    },
  ];

  for (const c of cases) {
    it(`${c.name} has the exact catalog fields`, () => {
      const err = c.make();
      expect(err).toBeInstanceOf(AppError);
      expect(err).toBeInstanceOf(Error);
      expect(err.name).toBe('AppError');
      expect(err.code).toBe(c.code);
      expect(err.title).toBe(c.title);
      expect(err.message).toBe(c.message);
      expect(err.remediation).toBe(c.remediation);
      expect(err.subsystem).toBe(c.subsystem);
      expect(err.severity).toBe(c.severity);
      expect(err.title.length).toBeGreaterThan(0);
      expect(err.remediation.length).toBeGreaterThan(0);
    });
  }

  it('states the exact encrypted legacy .doc root cause', () => {
    expect(ERR_IMPORT_ENCRYPTED_FILE().message).toBe(
      'Unsupported or encrypted legacy .doc file. The file uses encryption or password protection that prevents client-side extraction.',
    );
  });

  it('interpolates both format params', () => {
    const msg = ERR_IMPORT_INVALID_FORMAT('DOCX', 'Non-Zip Binary').message;
    expect(msg).toContain('DOCX');
    expect(msg).toContain('Non-Zip Binary');
    expect(ERR_IMPORT_INVALID_FORMAT('RTF', 'Plain text').message).toBe(
      'Expected RTF file format, but detected Plain text.',
    );
  });

  it('interpolates the word count and mentions Chapter 1', () => {
    const msg = ERR_IMPORT_ZERO_CHAPTERS(5000).message;
    expect(msg).toContain('5000');
    expect(msg).toContain('Chapter 1');
    expect(ERR_IMPORT_ZERO_CHAPTERS(0).message).toContain('0 words');
  });

  it('interpolates margin overflow numbers', async () => {
    const state = {
      activeBookId: 'book-1',
      books: [],
      series: [],
      chapters: [
        { id: 'ch-1', order: 1, title: 'Chapter One', content: 'Real body text.' },
      ],
      themes: [{ ...DEFAULT_THEMES[0], id: 'theme-1', gutterMargin: 352 }],
      activeThemeId: 'theme-1',
      frontMatter: {
        title: 'Margin Overflow',
        author: 'A. Writer',
        penName: '',
        dedication: '',
        copyright: '',
        customFields: [],
      },
      cover: null,
    } as unknown as AppState;

    // Real buildPdf guard: 6x9 page is 432pt wide; 54pt base margin per side
    // plus a 352pt gutter totals 460pt, so the export must refuse to lay out.
    const err = await buildPdf(state, '6x9').then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('ERR_EXPORT_MARGIN_OVERFLOW');
    expect((err as AppError).message).toBe(
      'Combined horizontal margins (460pt) equal or exceed page width (432pt).',
    );
  });

  it('interpolates font family, style and path', () => {
    const msg = ERR_EXPORT_FONT_UNAVAILABLE('Libre Baskerville', 'bold', '/fonts/LB-Bold.ttf').message;
    expect(msg).toContain('Libre Baskerville');
    expect(msg).toContain('bold');
    expect(msg).toContain('/fonts/LB-Bold.ttf');
  });

  it('interpolates the corruption reason', () => {
    expect(ERR_BACKUP_CORRUPT('missing "chapters" array').message).toContain(
      'missing "chapters" array',
    );
  });
});

describe('toAppError', () => {
  it('returns an existing AppError unchanged (same reference)', () => {
    const original = ERR_EXPORT_NO_CONTENT();
    expect(toAppError(original, 'STORAGE')).toBe(original);
  });

  it('wraps a plain Error, preserving message and stack', () => {
    const plain = new Error('Zip central directory is truncated.');
    const wrapped = toAppError(plain, 'IMPORT');
    expect(wrapped).toBeInstanceOf(AppError);
    expect(wrapped).not.toBe(plain);
    expect(wrapped.code).toBe('ERR_UNKNOWN');
    expect(wrapped.title).toBe('Unexpected error');
    expect(wrapped.message).toBe('Zip central directory is truncated.');
    expect(wrapped.remediation).toBe('Copy the diagnostic log and report this error.');
    expect(wrapped.subsystem).toBe('IMPORT');
    expect(wrapped.severity).toBe('recoverable');
    expect(wrapped.technicalDetails).toBe(plain.stack);
  });

  it('replaces generic Error messages with a subsystem-specific root cause', () => {
    const wrapped = toAppError(new Error('Something went wrong'), 'PDF');
    expect(wrapped.message).toContain('An unexpected error occurred in PDF.');
    expect(wrapped.subsystem).toBe('PDF');
    const empty = toAppError(new Error(''), 'FONTS');
    expect(empty.message).toContain('An unexpected error occurred in FONTS.');
  });

  it('wraps a string as the message', () => {
    const wrapped = toAppError('Local storage write was rejected by the browser.', 'STORAGE');
    expect(wrapped).toBeInstanceOf(AppError);
    expect(wrapped.code).toBe('ERR_UNKNOWN');
    expect(wrapped.title).toBe('Unexpected error');
    expect(wrapped.message).toBe('Local storage write was rejected by the browser.');
    expect(wrapped.remediation).toBe('Copy the diagnostic log and report this error.');
    expect(wrapped.subsystem).toBe('STORAGE');
    expect(wrapped.severity).toBe('recoverable');
  });

  it('replaces generic strings', () => {
    for (const generic of ['try again', 'An error occurred', 'Something went wrong', 'Failed', 'Operation failed', 'Unknown error', '   ']) {
      const wrapped = toAppError(generic, 'BACKUP');
      expect(wrapped.message).toBe('An unexpected error occurred in BACKUP.');
    }
  });

  it('handles null, undefined and numbers without throwing', () => {
    for (const value of [null, undefined, 42, 0, NaN, true, {}, []]) {
      const wrapped = toAppError(value, 'PARSER');
      expect(wrapped).toBeInstanceOf(AppError);
      expect(wrapped.code).toBe('ERR_UNKNOWN');
      expect(wrapped.title).toBe('Unexpected error');
      expect(wrapped.message).toBe('An unexpected error occurred in PARSER.');
      expect(wrapped.remediation).toBe('Copy the diagnostic log and report this error.');
      expect(wrapped.subsystem).toBe('PARSER');
      expect(wrapped.severity).toBe('recoverable');
    }
  });
});
