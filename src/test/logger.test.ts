import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  DiagnosticLogger,
  logger,
  MAX_LOG_ENTRIES,
  type DiagnosticReport,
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
    const env = report.environment;
    expect(env.userAgent).toBe(navigator.userAgent);
    expect(env.userAgent).toContain('jsdom');
    expect(env.platform).toBe(navigator.platform);
    expect(env.language).toBe(navigator.language);
    expect(env.language).toBe('en-US');
    expect(env.onlineStatus).toBe(true);
    expect(env.onlineStatus).toBe(navigator.onLine);
    expect(env.viewport).toEqual({ width: 1024, height: 768 });
    expect(env.viewport).toEqual({
      width: window.innerWidth,
      height: window.innerHeight,
    });
    // jsdom has no navigator.storage, so the quota probe can never resolve.
    expect(env.storageQuotaEstimate).toBeNull();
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
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('creates a JSON Blob download with a filesystem-safe filename', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2024-05-06T07:08:09.123Z'));
    const expectedFilename = 'dovepress-diagnostic-2024-05-06T07-08-09-123Z.json';

    logger.info('APP', 'before download');

    // Observe the real click on the real anchor; do not stub click().
    const clicked: { download: string | null; href: string; inDocument: boolean }[] = [];
    const onClick = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof HTMLAnchorElement) {
        clicked.push({
          download: target.getAttribute('download'),
          href: target.getAttribute('href') ?? '',
          inDocument: target.parentNode === document.body,
        });
      }
      event.preventDefault(); // stop jsdom from attempting a real navigation
    };
    document.addEventListener('click', onClick, true);

    const filename = logger.downloadDiagnosticReport(makeState());

    document.removeEventListener('click', onClick, true);

    expect(filename).toBe(expectedFilename);

    expect(clicked).toHaveLength(1);
    expect(clicked[0]).toEqual({
      download: expectedFilename,
      href: 'blob:dovepress-mock',
      inDocument: true,
    });
    // the temporary anchor is removed from the document afterwards
    expect(document.querySelectorAll('a[download]')).toHaveLength(0);

    expect(capturedBlob).toBeInstanceOf(Blob);
    expect((capturedBlob as unknown as Blob).type).toBe('application/json');
    const text = await blobText(capturedBlob as unknown as Blob);
    const parsed = JSON.parse(text) as DiagnosticReport;
    expect(parsed.app).toEqual({
      name: 'DovePress',
      version: '1.0.0',
      timestamp: '2024-05-06T07:08:09.123Z',
    });
    expect(parsed.manuscriptSummary).toEqual({
      chapterCount: 2,
      wordCount: 7,
      title: 'The Test Book',
      themeId: 'classic-serif',
      frontMatterCustomFieldCount: 2,
      backMatterCustomFieldCount: 1,
    });
    expect(parsed.environment.userAgent).toBe(navigator.userAgent);
    expect(parsed.environment.onlineStatus).toBe(navigator.onLine);
    expect(parsed.environment.viewport).toEqual({
      width: window.innerWidth,
      height: window.innerHeight,
    });
    expect(parsed.recentLogs).toHaveLength(1);
    expect(parsed.recentLogs[0]).toEqual({
      id: expect.stringMatching(/^log-\d+$/),
      timestamp: Date.parse('2024-05-06T07:08:09.123Z'),
      isoTime: '2024-05-06T07:08:09.123Z',
      level: 'INFO',
      subsystem: 'APP',
      message: 'before download',
    });
  });
});
