import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { createElement, Fragment } from 'react';
import type { AppState, Chapter, ThemeSettings } from '../dovepress/types';
import { DesignPreview } from '../dovepress/components/DesignPreview';
import { renderSequenceItem } from '../dovepress/panels/PreviewPanel';

const OPENING = 'The keeper climbed the iron stair before dawn';
const VERSE = 'The tide goes out';
const QUOTE = 'The sea keeps what it is given';
const LETTER = 'Dear Maren,';
const CHAT = 'The lamp is lit';

const CONTENT = [
  '```verse',
  'The tide goes out',
  'and takes the road with it',
  '```',
  '',
  '> The sea keeps what it is given',
  '',
  '```letter',
  'Dear Maren,',
  '',
  'The light is steady tonight.',
  '',
  'Yours, Ewan',
  '```',
  '',
  '```chat',
  '< The lamp is lit.',
  '> Then we are found.',
  '```',
  '',
  OPENING,
].join('\n');

const BASE_THEME: ThemeSettings = {
  id: 'test',
  name: 'Test',
  bodyFont: 'Georgia, serif',
  headingFont: 'Georgia, serif',
  bodyFontSize: 16,
  headingFontSize: 28,
  lineSpacing: 1.5,
  textColor: '#111111',
  backgroundColor: '#ffffff',
  marginTop: 48,
  marginRight: 48,
  marginBottom: 48,
  marginLeft: 48,
  runningHeader: false,
  runningFooter: false,
  headerStyle: 'none',
  chapterHeadingStyle: 'centered',
  chapterNumberFormat: 'words-title',
  gutterMargin: 0,
  rectoChapterStarts: false,
  includeVisualToc: false,
  paragraphIndent: false,
  dropCaps: false,
  firstLineSmallCaps: false,
  sceneBreakType: 'text',
  sceneBreakOrnament: '* * *',
  sceneBreakImageId: undefined,
  pageNumbers: false,
  pageNumberPosition: 'outside',
};

function makeTheme(overrides: Partial<ThemeSettings> = {}): ThemeSettings {
  return { ...BASE_THEME, ...overrides } as ThemeSettings;
}

function makeChapter(content: string = CONTENT): Chapter {
  return { id: 'ch-1', title: 'Chapter One', content } as Chapter;
}

function makeState(chapter: Chapter): AppState {
  return { chapters: [chapter] } as unknown as AppState;
}

function renderDesign(theme: ThemeSettings, chapter: Chapter) {
  return render(createElement(DesignPreview, { theme, chapter, title: 'Book', author: 'Author' }));
}

function expectOrder(haystack: string, needles: string[]): void {
  let cursor = -1;
  for (const needle of needles) {
    const index = haystack.indexOf(needle, cursor + 1);
    expect(index, `expected "${needle}" after index ${cursor}`).toBeGreaterThan(cursor);
    cursor = index;
  }
}

describe('narrative blocks in previews', () => {
  it('renders verse, letter, chat and blockquote text in DesignPreview', () => {
    const { container } = renderDesign(makeTheme(), makeChapter());
    const text = container.textContent ?? '';
    expect(text).toContain(VERSE);
    expect(text).toContain(QUOTE);
    expect(text).toContain(LETTER);
    expect(text).toContain(CHAT);
  });

  it('renders the same block texts in the same order as PreviewPanel.renderSequenceItem', () => {
    const theme = makeTheme();
    const chapter = makeChapter();
    const state = makeState(chapter);
    const needles = [VERSE, QUOTE, LETTER, CHAT, OPENING];

    const design = renderDesign(theme, chapter);
    const panel = render(
      createElement(Fragment, null, renderSequenceItem({ kind: 'chapter', chapter, effectivePart: null }, theme, 'scroll', state)),
    );

    expectOrder(design.container.textContent ?? '', needles);
    expectOrder(panel.container.textContent ?? '', needles);
  });

  it('keeps the drop cap on the first paragraph when a verse block comes first', () => {
    const { container } = renderDesign(makeTheme({ dropCaps: true }), makeChapter());
    const dropCaps = container.querySelectorAll('.drop-cap');
    expect(dropCaps).toHaveLength(1);
    expect(dropCaps[0]?.textContent ?? '').toContain(OPENING);
  });

  it('shows the writer’s typed scene-break mark in both previews when no ornament is set', () => {
    const chapter = makeChapter(
      ['Opening paragraph.', '', '---', '', 'Closing paragraph.'].join('\n'),
    );
    const theme = makeTheme({ sceneBreakOrnament: '' });
    const state = makeState(chapter);

    const design = renderDesign(theme, chapter);
    const panel = render(
      createElement(Fragment, null, renderSequenceItem({ kind: 'chapter', chapter, effectivePart: null }, theme, 'scroll', state)),
    );

    expect(design.container.textContent ?? '').toContain('---');
    expect(design.container.textContent ?? '').not.toContain('***');
    expect(panel.container.textContent ?? '').toContain('---');
    expect(panel.container.textContent ?? '').not.toContain('***');
  });
});
