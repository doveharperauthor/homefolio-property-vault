import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  DiagnosticLogger,
  logger,
  MAX_LOG_ENTRIES,
  type DiagnosticState,
  type LogEntry,
} from '../dovepress/logger';

type UrlApi = {
  createObjectURL: (blob: Blob) => string;
  revokeObjectURL: (url: string) => void;
};

async function blobText(blob: Blob): Promise<string> {
  if (typeof blob.text === 'function') return blob.text();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('could not read blob'));
    reader.readAsText(blob);
  });
}

function makeState(): DiagnosticState {
  return {
    activeThemeId: 'classic-serif',
    chapters: [
      { id: 'c1', title: 'One', content: '  alpha beta gamma  ', order: 0 },
      { id: 'c2', title: 'Two', content: 'delta\tepsilon\n\nzeta eta', order: 1 },
    ],
    frontMatter: {
      title: 'The Test Book',
      author: 'A. Writer',
      penName: '',
      dedication: '',
      copyrightText: '',
      aboutAuthor: '',
      customFields: [
        { id: 'f1', label: 'Foreword', value: 'front one' },
        { id: 'f2', label: 'Preface', value: 'front two' },
      ],
      backCustomFields: [{ id: 'b1', label: 'Afterword', value: 'back one' }],
    },
  };
}

describe('DiagnosticLogger levels', () => {
  beforeEach(() => {
    logger.clear();
  });

  it('records all four levels with level/subsystem/message', () => {
    logger.debug('IMPORT', 'debug message', { step: 1 });
    logger.info('PARSER', 'info message');
    logger.warn('LAYOUT', 'warn message');
    logger.error('PDF', 'error message');

    const entries = logger.getEntries();
    expect(entries).toHaveLength(4);
    expect(entries.map((e) => e.level)).toEqual(['DEBUG', 'INFO', 'WARN', 'ERROR']);
    expect(entries.map((e) => e.subsystem)).toEqual(['IMPORT', 'PARSER', 'LAYOUT', 'PDF']);
    expect(entries.map((e) => e.message)).toEqual([
      'debug message',
      'info message',
      'warn message',
      'error message',
    ]);
    expect(entries[0]!.metadata).toEqual({ step: 1 });
    expect(typeof entries[0]!.id).toBe('string');
    expect(typeof entries[0]!.timestamp).toBe('number');
    expect(entries[0]!.isoTime).toBe(new Date(entries[0]!.timestamp).toISOString());
  });

  it('records Error name/message/stack on the error variant', () => {
    const boom = new Error('bad thing');
    logger.error('EPUB', 'export failed', boom, { phase: 'zip' });

    const entry = logger.getEntries()[0]!;
    expect(entry.level).toBe('ERROR');
    expect(entry.error?.name).toBe('Error');
    expect(entry.error?.message).toBe('bad thing');
    expect(typeof entry.error?.stack).toBe('string');
    expect(entry.metadata).toEqual({ phase: 'zip' });
  });
});

describe('DiagnosticLogger ring buffer', () => {
  beforeEach(() => {
    logger.clear();
  });

  it('keeps at most 300 entries and evicts oldest first', () => {
    for (let i = 1; i <= 350; i += 1) {
      logger.info('APP', `entry-${i}`);
    }
    const entries = logger.getEntries();
    expect(entries.length).toBe(300);
    expect(MAX_LOG_ENTRIES).toBe(300);
    expect(entries[0]!.message).toBe('entry-51');
    expect(entries[entries.length - 1]!.message).toBe('entry-350');
  });

  it('getEntries returns a copy', () => {
    logger.info('APP', 'only entry');
    const copy = logger.getEntries();
    const fake: LogEntry = {
      id: 'fake',
      timestamp: 0,
      isoTime: new Date(0).toISOString(),
      level: 'INFO',
      subsystem: 'APP',
      message: 'intruder',
    };
    copy.push(fake);
    copy[0] = fake;

    expect(copy).toHaveLength(2);
    const fresh = logger.getEntries();
    expect(fresh).toHaveLength(1);
    expect(fresh[0]!.message).toBe('only entry');
  });

  it('clear empties the buffer', () => {
    logger.warn('STORAGE', 'something');
    logger.error('BACKUP', 'something else');
    expect(logger.getEntries()).toHaveLength(2);
    logger.clear();
    expect(logger.getEntries()).toEqual([]);
  });

  it('each instance keeps its own buffer', () => {
    const other = new DiagnosticLogger();
    other.info('FONTS', 'local');
    expect(other.getEntries()).toHaveLength(1);
    expect(logger.getEntries()).toHaveLength(0);
  });
});

describe('generateDiagnosticReport', () => {
  beforeEach(() => {
    logger.clear();
  });

  it('without state: app name, environment, no manuscriptSummary, 100 recent logs', () => {
    for (let i = 1; i <= 150; i += 1) {
      logger.info('APP', `log-${i}`);
    }

    const report = logger.generateDiagnosticReport();
    expect(report.app.name).toBe('DovePress');
    expect(report.app.version).toBe('1.0.0');
    expect(typeof report.app.timestamp).toBe('string');
    expect(report.environment).toBeTypeOf('object');
    expect(report.environment).not.toBeNull();
    expect('userAgent' in report.environment).toBe(true);
    expect('viewport' in report.environment).toBe(true);
    expect(report.environment.storageQuotaEstimate === null ||
      typeof report.environment.storageQuotaEstimate === 'object').toBe(true);
    expect('manuscriptSummary' in report).toBe(false);
    expect(report.recentLogs).toHaveLength(100);
    expect(report.recentLogs[0]!.message).toBe('log-51');
    expect(report.recentLogs[99]!.message).toBe('log-150');
    expect(() => JSON.stringify(report)).not.toThrow();
  });

  it('with state: chapter count, word count, title, theme ID, custom-field counts', () => {
    const report = logger.generateDiagnosticReport(makeState());
    const summary = report.manuscriptSummary;
    expect(summary).toBeDefined();
    expect(summary?.chapterCount).toBe(2);
    expect(summary?.wordCount).toBe(7);
    expect(summary?.title).toBe('The Test Book');
    expect(summary?.themeId).toBe('classic-serif');
    expect(summary?.frontMatterCustomFieldCount).toBe(2);
    expect(summary?.backMatterCustomFieldCount).toBe(1);
  });

  it('tolerates empty/whitespace content and missing back custom fields', () => {
    const report = logger.generateDiagnosticReport({
      activeThemeId: 't',
      chapters: [
        { id: 'a', title: 'A', content: '   ', order: 0 },
        { id: 'b', title: 'B', content: 'one two', order: 1 },
      ],
      frontMatter: {
        title: 'Sparse',
        author: '',
        penName: '',
        dedication: '',
        copyrightText: '',
        aboutAuthor: '',
      },
    });
    expect(report.manuscriptSummary?.wordCount).toBe(2);
    expect(report.manuscriptSummary?.frontMatterCustomFieldCount).toBe(0);
    expect(report.manuscriptSummary?.backMatterCustomFieldCount).toBe(0);
  });
});

describe('downloadDiagnosticReport', () => {
  const urlApi = URL as unknown as UrlApi;
  let originalCreate: UrlApi['createObjectURL'];
  let originalRevoke: UrlApi['revokeObjectURL'];
  let capturedBlob: Blob | null = null;
  let createObjectURL: ReturnType<typeof vi.fn>;
  let revokeObjectURL: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    logger.clear();
    capturedBlob = null;
    originalCreate = urlApi.createObjectURL;
    originalRevoke = urlApi.revokeObjectURL;
    createObjectURL = vi.fn((blob: Blob) => {
      capturedBlob = blob;
      return 'blob:dovepress-mock';
    });
    revokeObjectURL = vi.fn();
    urlApi.createObjectURL = createObjectURL as unknown as UrlApi['createObjectURL'];
    urlApi.revokeObjectURL = revokeObjectURL as unknown as UrlApi['revokeObjectURL'];
  });

  afterEach(() => {
    urlApi.createObjectURL = originalCreate;
    urlApi.revokeObjectURL = originalRevoke;
    vi.restoreAllMocks();
  });

  it('creates a JSON Blob download with a filesystem-safe filename', async () => {
    logger.info('APP', 'before download');
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    const createSpy = vi.spyOn(document, 'createElement');

    const filename = logger.downloadDiagnosticReport(makeState());

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:dovepress-mock');
    expect(clickSpy).toHaveBeenCalledTimes(1);

    const anchor = createSpy.mock.results
      .map((result) => result.value)
      .find((el): el is HTMLAnchorElement => el instanceof HTMLAnchorElement);
    expect(anchor).toBeDefined();
    expect(anchor?.getAttribute('download')).toBe(filename);
    expect(anchor?.getAttribute('href')).toBe('blob:dovepress-mock');
    expect(anchor?.parentNode).toBeNull();

    expect(filename ?? '').toMatch(/^dovepress-diagnostic-.+\.json$/);
    expect(filename ?? '').not.toContain(':');

    expect(capturedBlob).not.toBeNull();
    const text = await blobText(capturedBlob as unknown as Blob);
    const parsed = JSON.parse(text) as {
      app: { name: string };
      manuscriptSummary?: { chapterCount: number; wordCount: number };
      recentLogs: LogEntry[];
    };
    expect(parsed.app.name).toBe('DovePress');
    expect(parsed.manuscriptSummary?.chapterCount).toBe(2);
    expect(parsed.manuscriptSummary?.wordCount).toBe(7);
    expect(parsed.recentLogs).toHaveLength(1);
    expect(parsed.recentLogs[0]!.message).toBe('before download');
  });
});
