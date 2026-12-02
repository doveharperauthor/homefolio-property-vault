import 'fake-indexeddb/auto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import JSZip from 'jszip';
import { buildEpub } from '../dovepress/export';
import { DEFAULT_THEMES } from '../dovepress/themes';
import type { AppState } from '../dovepress/types';

// jsdom's Blob may not implement arrayBuffer(); shim it via FileReader.
if (!Blob.prototype.arrayBuffer) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (Blob.prototype as any).arrayBuffer = function arrayBuffer(this: Blob) {
    return new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(this);
    });
  };
}

function makeEpubState(
  chapters: Array<{ id: string; title: string; content: string; order: number }>,
  themePatch: Record<string, unknown> = {},
): AppState {
  const theme = { ...DEFAULT_THEMES[0]!, ...themePatch };
  return {
    chapters: chapters.map((c) => ({ ...c, includeInToc: true })),
    parts: [],
    cover: null,
    frontMatter: {
      title: 'T',
      author: 'A',
      subtitle: '',
      series: '',
      volume: '',
      copyrightYear: '',
      dedication: '',
      epigraph: '',
      language: 'en',
      customFields: [],
    },
    themes: [theme],
    activeThemeId: (theme as unknown as { id: string }).id,
    series: [],
    books: [],
    activeBookId: 'default-book',
    viewMode: 'scroll',
    deviceMode: 'print',
    activePanel: 'export',
    rawText: '',
    isSaving: false,
    lastSaved: 0,
    storageError: null,
    darkMode: false,
  } as unknown as AppState;
}

interface BuiltEpub {
  xhtml: string;
  names: string[];
  zip: JSZip;
}

async function buildAndReadZip(
  content: string,
  themePatch: Record<string, unknown> = {},
): Promise<BuiltEpub> {
  const state = makeEpubState([{ id: 'c1', title: 'One', content, order: 0 }], themePatch);
  const blob = await buildEpub(state);
  expect(blob.size).toBeGreaterThan(0);
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const names = Object.keys(zip.files);
  const xhtmlNames = names.filter((n) => n.endsWith('.xhtml') || n.endsWith('.html'));
  expect(xhtmlNames.length).toBeGreaterThan(0);
  const docs: string[] = [];
  for (const name of xhtmlNames) {
    docs.push(await zip.file(name)!.async('string'));
  }
  return { xhtml: docs.join('\n'), names, zip };
}

describe('narrative chapter EPUB export', () => {
  const FONTS_DIR = join(process.cwd(), 'public', 'fonts');

  beforeAll(() => {
    // export.ts fetches /fonts/*.ttf at runtime; serve them from disk.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const file = String(url).replace('/fonts/', '');
        const buf = readFileSync(join(FONTS_DIR, file));
        return new Response(buf as unknown as BodyInit, { status: 200 });
      }),
    );
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });
  it('renders a verse chapter as div.verse with stanza paragraphs and <br/> line breaks', async () => {
    const content = [
      '```verse',
      'Roses are red',
      'Violets are blue',
      '',
      'Sugar is sweet',
      'And so are you',
      '```',
    ].join('\n');

    const { xhtml } = await buildAndReadZip(content);

    expect(xhtml).toContain('<div class="verse"');
    expect((xhtml.match(/<p class="stanza"/g) ?? []).length).toBe(2);
    expect((xhtml.match(/<br\s*\/>/g) ?? []).length).toBe(2);
    expect(xhtml).toMatch(/Roses are red\s*<br\s*\/>\s*Violets are blue/);
    expect(xhtml).toMatch(/Sugar is sweet\s*<br\s*\/>\s*And so are you/);
    expect(xhtml.indexOf('Violets are blue')).toBeLessThan(xhtml.indexOf('Sugar is sweet'));
  });

  it('renders a letter chapter as blockquote.letter with its paragraphs', async () => {
    const content = [
      '```letter',
      'Dear friend,',
      '',
      'It has been a long time since we spoke.',
      '```',
    ].join('\n');

    const { xhtml } = await buildAndReadZip(content);

    expect(xhtml).toContain('<blockquote class="letter"');
    const start = xhtml.indexOf('<blockquote class="letter"');
    const section = xhtml.slice(start, xhtml.indexOf('</blockquote>', start));
    expect(section).toContain('Dear friend,');
    expect(section).toContain('It has been a long time since we spoke.');
    expect((section.match(/<p[\s>]/g) ?? []).length).toBe(2);
  });

  it('renders a chat chapter as div.chat-thread with in/out bubbles in order', async () => {
    const content = [
      '```chat',
      '< Are we still on for tonight?',
      '> Yes, see you at eight.',
      '< Perfect.',
      '```',
    ].join('\n');

    const { xhtml } = await buildAndReadZip(content);

    expect(xhtml).toContain('<div class="chat-thread"');
    const bubbles = (xhtml.match(/chat-bubble chat-(in|out)/g) ?? []).map((m) => m);
    expect(bubbles.length).toBe(3);

    const first = xhtml.indexOf('Are we still on for tonight?');
    const second = xhtml.indexOf('Yes, see you at eight.');
    const third = xhtml.indexOf('Perfect.');
    expect(first).toBeGreaterThan(-1);
    expect(second).toBeGreaterThan(first);
    expect(third).toBeGreaterThan(second);

    expect(bubbles[0]).toBe(bubbles[2]);
    expect(bubbles[0]).not.toBe(bubbles[1]);
  });

  it('renders an attributed blockquote as blockquote.epigraph with a cite holding the author', async () => {
    const content = [
      '> We are all in the gutter, but some of us are looking at the stars.',
      '> — Oscar Wilde',
    ].join('\n');

    const { xhtml } = await buildAndReadZip(content);

    expect(xhtml).toContain('<blockquote class="epigraph"');
    const citeMatch = xhtml.match(/<cite>([\s\S]*?)<\/cite>/);
    expect(citeMatch).toBeTruthy();
    const cite = citeMatch![1]!;
    expect(cite).toContain('Oscar Wilde');
    expect(cite.trim().startsWith('—')).toBe(true);
    expect((cite.match(/—/g) ?? []).length).toBe(1);
    expect(cite).not.toMatch(/^—\s*—/);
  });

  it('ships CSS rules for .verse, .chat-thread and blockquote.epigraph', async () => {
    const content = ['```verse', 'One line', '```'].join('\n');
    const { names, zip } = await buildAndReadZip(content);

    const cssName = names.find((n) => n.endsWith('style.css'));
    expect(cssName).toBeTruthy();
    const css = await zip.file(cssName!)!.async('string');

    expect(css).toContain('.verse');
    expect(css).toContain('.chat-thread');
    expect(css).toContain('blockquote.epigraph');
  });

  it('escapes special characters in verse and chat text exactly once', async () => {
    const verseContent = [
      '```verse',
      'Tom & Jerry <3 said "hello"',
      '```',
    ].join('\n');
    const verse = await buildAndReadZip(verseContent);

    expect(verse.xhtml).toContain('&amp;');
    expect(verse.xhtml).toContain('&lt;');
    expect(verse.xhtml).toContain('&quot;');
    expect(verse.xhtml).not.toContain('&amp;amp;');
    expect(verse.xhtml).not.toContain('&amp;lt;');
    expect(verse.xhtml).not.toContain('&amp;quot;');
    expect(verse.xhtml).not.toContain('<3');

    const chatContent = [
      '```chat',
      '< Salt & pepper <really> "matters"',
      '> Agreed & done',
      '```',
    ].join('\n');
    const chat = await buildAndReadZip(chatContent);

    expect(chat.xhtml).toContain('&amp;');
    expect(chat.xhtml).toContain('&lt;really&gt;');
    expect(chat.xhtml).toContain('&quot;matters&quot;');
    expect(chat.xhtml).not.toContain('&amp;amp;');
    expect(chat.xhtml).not.toContain('<really>');
  });

  it('leaves chapter.content untouched when exporting', async () => {
    const content = [
      '```verse',
      'First line',
      'Second line',
      '',
      'Third line',
      '```',
    ].join('\n');
    const state = makeEpubState([{ id: 'c1', title: 'One', content, order: 0 }]);
    const before = JSON.stringify(state.chapters);

    const blob = await buildEpub(state);
    expect(blob.size).toBeGreaterThan(0);

    expect(state.chapters[0]!.content).toBe(content);
    expect(JSON.stringify(state.chapters)).toBe(before);
  });

  it('prints the writer’s typed scene-break mark when no theme ornament is set', async () => {
    const content = ['Opening paragraph.', '', '---', '', 'Closing paragraph.'].join('\n');

    const { xhtml } = await buildAndReadZip(content, { sceneBreakType: 'text', sceneBreakOrnament: '' });

    expect(xhtml).toContain('<p class="scene-break">---</p>');
    expect(xhtml).not.toContain('<p class="scene-break">***</p>');
  });

  it('prints the theme ornament instead of the typed mark when one is set', async () => {
    const content = ['Opening paragraph.', '', '---', '', 'Closing paragraph.'].join('\n');

    const { xhtml } = await buildAndReadZip(content, { sceneBreakType: 'text', sceneBreakOrnament: '◆' });

    expect(xhtml).toContain('<p class="scene-break">◆</p>');
    expect(xhtml).not.toContain('<p class="scene-break">---</p>');
  });
});
