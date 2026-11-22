import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  exportProjectBackup,
  parseProjectBackup,
  serializeProjectBackup,
} from '../dovepress/backup';
import { slugify } from '../dovepress/export';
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
    activeThemeId: 'modern-minimal',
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
    darkMode: false,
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

/** jsdom lacks object URLs: stub ONLY these two methods, leaving the URL global intact. */
function stubObjectURL() {
  for (const key of ['createObjectURL', 'revokeObjectURL'] as const) {
    if (!(key in URL)) {
      Object.defineProperty(URL, key, {
        configurable: true,
        writable: true,
        value: () => '',
      });
    }
  }
  const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:fake');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  return createObjectURL;
}

/** Passthrough spy: real elements are created; only anchor navigation is neutralised. */
function spyCreateElement() {
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  return vi.spyOn(document, 'createElement');
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('project backup', () => {
  it('exportProjectBackup generates a valid schema with formatVersion: 1', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1700000000000);
    const createObjectURL = stubObjectURL();
    const createElement = spyCreateElement();

    const state = makeState();
    await exportProjectBackup(state);

    const blob = createObjectURL.mock.calls[0]![0] as Blob;
    expect(blob.type).toBe('application/json');
    const text = await blobToText(blob);
    const parsed = JSON.parse(text) as {
      formatVersion: number;
      appName: string;
      exportedAt: number;
      state: AppState;
    };

    expect(parsed.formatVersion).toBe(1);
    expect(parsed.appName).toBe('DovePress');
    expect(parsed.exportedAt).toBe(1700000000000);
    expect(parsed.state.frontMatter.title).toBe(state.frontMatter.title);
    expect(parseProjectBackup(text)).toEqual(state);

    const anchors = createElement.mock.results
      .map((result) => result.value as unknown)
      .filter((el): el is HTMLAnchorElement => el instanceof HTMLAnchorElement);
    expect(anchors).toHaveLength(1);
    const expectedSlug = slugify(state.frontMatter.title || 'dovepress-library');
    expect(anchors[0]!.download).toBe(`${expectedSlug}-1700000000000.dovepress`);
    expect(anchors[0]!.href).toBe('blob:fake');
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
    vi.spyOn(Date, 'now').mockReturnValue(1700000000000);
    const current = makeState();
    const otherTheme = DEFAULT_THEMES.find((theme) => theme.id !== 'modern-minimal')!;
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
    expect(result.lastSaved).toBe(1700000000000);
    expect(result).toEqual({ ...payload, setupDone: true, lastSaved: 1700000000000 });
  });
});