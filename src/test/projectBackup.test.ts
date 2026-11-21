import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  exportProjectBackup,
  parseProjectBackup,
  serializeProjectBackup,
} from '../dovepress/backup';
import { appReducer } from '../dovepress/store';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { SAMPLE_FRONT_MATTER } from '../dovepress/sample';
import type { AppState } from '../dovepress/types';

type ChapterShape = AppState['chapters'][number];

function makeChapter(id: string, title: string, body: string): ChapterShape {
  return { id, title, content: body } as unknown as ChapterShape;
}

function makeState(): AppState {
  return {
    frontMatter: { ...SAMPLE_FRONT_MATTER },
    chapters: [
      makeChapter('ch-1', 'First Chapter', 'Opening words.'),
      makeChapter('ch-2', 'Second Chapter', 'Closing words.'),
    ],
    cover: null,
    themes: DEFAULT_THEMES,
    activeThemeId: 'clean',
    series: [],
    books: [],
    activeBookId: 'default-book',
    viewMode: 'scroll',
    deviceMode: 'print',
    activePanel: 'export',
    rawText: '',
    isSaving: false,
    lastSaved: 0,
    setupDone: false,
  };
}

/** jsdom's Blob has no arrayBuffer()/text() reliability — use FileReader. */
function blobToText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read blob'));
    reader.readAsText(blob);
  });
}

/** Capture anchors created by downloadBlob and neutralise their click(). */
function captureAnchors(): HTMLAnchorElement[] {
  const anchors: HTMLAnchorElement[] = [];
  const realCreateElement = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation(((
    tagName: string,
    options?: ElementCreationOptions,
  ) => {
    const el = realCreateElement(tagName, options);
    if (tagName.toLowerCase() === 'a') {
      const anchor = el as HTMLAnchorElement;
      anchor.click = () => {};
      anchors.push(anchor);
    }
    return el;
  }) as unknown as typeof document.createElement);
  return anchors;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('project backup', () => {
  it('exportProjectBackup generates a valid schema with formatVersion: 1', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1700000000000);
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:fake');
    const revokeObjectURL = vi.fn(() => undefined);
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    const anchors = captureAnchors();

    const state = makeState();
    exportProjectBackup(state);

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = createObjectURL.mock.calls[0]![0];
    const text = await blobToText(blob);
    const parsed = JSON.parse(text) as {
      formatVersion: number;
      appName: string;
      exportedAt: number;
      state: AppState;
    };

    expect(parsed.formatVersion).toBe(1);
    expect(parsed.appName).toBe('DovePress');
    expect(typeof parsed.exportedAt).toBe('number');
    expect(parsed.state.frontMatter.title).toBe(state.frontMatter.title);
    expect(text).toBe(serializeProjectBackup(state));

    const anchor = anchors[0]!;
    expect(anchor.download.endsWith('.dovepress')).toBe(true);
  });

  it('parseProjectBackup accepts a valid backup string and returns an intact AppState', () => {
    const state = makeState();
    const restored = parseProjectBackup(serializeProjectBackup(state));

    expect(restored.chapters).toHaveLength(2);
    expect(restored.chapters[0]!.id).toBe('ch-1');
    expect(restored.chapters[0]!.title).toBe('First Chapter');
    expect(restored.chapters[1]!.title).toBe('Second Chapter');
    expect(restored.themes).toHaveLength(DEFAULT_THEMES.length);
    expect(restored.frontMatter.title).toBe(state.frontMatter.title);
  });

  it('parseProjectBackup throws when appName is missing', () => {
    const obj = JSON.parse(serializeProjectBackup(makeState())) as Record<string, unknown>;
    delete obj['appName'];

    expect(() => parseProjectBackup(JSON.stringify(obj))).toThrow(
      'Invalid or corrupt .dovepress backup file.',
    );
  });

  it('parseProjectBackup throws when state.chapters is not an array', () => {
    const obj = JSON.parse(serializeProjectBackup(makeState())) as {
      state: { chapters: unknown };
    };
    obj.state.chapters = 'not-an-array';

    expect(() => parseProjectBackup(JSON.stringify(obj))).toThrow(
      'Invalid or corrupt .dovepress backup file.',
    );
  });

  it('store reducer RESTORE_BACKUP replaces state accurately', () => {
    const current = makeState();
    const otherTheme = DEFAULT_THEMES.find((theme) => theme.id !== 'clean')!;
    const payload: AppState = {
      ...makeState(),
      frontMatter: { ...SAMPLE_FRONT_MATTER, title: 'Restored Manuscript' },
      chapters: [makeChapter('restored-1', 'Restored Chapter', 'Restored body.')],
      activeThemeId: otherTheme.id,
    };

    const result = appReducer(current, { type: 'RESTORE_BACKUP', payload });

    expect(result.chapters).toHaveLength(1);
    expect(result.chapters[0]!.title).toBe('Restored Chapter');
    expect(result.frontMatter.title).toBe(payload.frontMatter.title);
    expect(result.activeThemeId).toBe(payload.activeThemeId);
    expect(result.setupDone).toBe(true);
    expect(result.lastSaved).toBeGreaterThan(0);
  });
});