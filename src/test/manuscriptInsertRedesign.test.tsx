import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppProvider } from '../dovepress/store';
import ManuscriptPanel from '../dovepress/panels/ManuscriptPanel';
import { DEFAULT_THEMES } from '../dovepress/themes';
import {
  buildChatSnippet,
  buildLetterSnippet,
  buildQuoteSnippet,
  buildSceneBreakSnippet,
  buildVerseSnippet,
} from '../dovepress/narrativeInsert';
import type { AppState } from '../dovepress/types';

const ORIGINAL = '# Chapter One\n\nHello world.\n';

function seed(rawText: string = ORIGINAL) {
  localStorage.setItem(
    'dovepress-state',
    JSON.stringify({
      frontMatter: { title: 'Test Book', author: 'A. Writer', penName: '', dedication: '', copyrightText: '', aboutAuthor: '' },
      chapters: [{ id: 'c1', title: 'Chapter One', content: 'Hello world.', order: 0 }],
      cover: null,
      series: [],
      themes: DEFAULT_THEMES,
      activeThemeId: 'modern-minimal',
      books: [{ id: 'book-1', title: 'Test Book', seriesId: null, seriesPosition: null, themeOverride: null, dropCapsOverride: null, bodyFontOverride: null, headingFontOverride: null, sceneBreakOrnamentOverride: null }],
      activeBookId: 'book-1',
      viewMode: 'scroll',
      deviceMode: 'print',
      activePanel: 'manuscript',
      rawText,
      isSaving: false,
      lastSaved: 0,
    } as AppState),
  );
  render(
    <AppProvider>
      <ManuscriptPanel />
    </AppProvider>,
  );
}

function textarea(): HTMLTextAreaElement {
  return screen.getByPlaceholderText('Paste your manuscript here...') as HTMLTextAreaElement;
}

function openInsertModal() {
  fireEvent.click(screen.getByRole('button', { name: 'Insert…' }));
  expect(screen.getByRole('dialog', { name: 'Insert element' })).toBeTruthy();
}

function insert(label: string) {
  openInsertModal();
  fireEvent.click(screen.getByRole('button', { name: new RegExp(label) }));
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
});

describe('Insert… redesign (Step 7)', () => {
  it('lists Poem, Letter, Chat, Quote and Scene break with grey one-liners, no forms', () => {
    seed();
    openInsertModal();
    for (const [label, blurb] of [
      ['Poem', 'Line breaks stay where you put them.'],
      ['Letter', 'Date, greeting, closing, set apart.'],
      ['Chat', 'Back and forth, aligned by speaker.'],
      ['Quote', 'Indented and centered, set off from your text.'],
      ['Scene break', 'Three stars on their own line.'],
    ] as const) {
      // Row buttons carry label + blurb in their accessible name.
      expect(screen.getByRole('button', { name: new RegExp(label) })).toBeTruthy();
      expect(screen.getByText(blurb)).toBeTruthy();
    }
    expect(screen.queryByRole('button', { name: /Add poem|Add letter|Add text messages|Add quotation/ })).toBeNull();
  });

  it.each([
    ['Poem', buildVerseSnippet(['First line of your poem', 'Second line of your poem']), 'First line of your poem'],
    ['Letter', buildLetterSnippet('Dear Reader,', 'Write your letter here.', 'Yours sincerely'), 'Dear Reader,'],
    ['Chat', buildChatSnippet([{ speaker: 'left', text: 'Name' }, { speaker: 'right', text: 'Message' }]), 'Name'],
    ['Quote', buildQuoteSnippet('Your quotation here.', 'Author'), 'Your quotation here.'],
    ['Scene break', buildSceneBreakSnippet(), null],
  ] as const)(
    '%s inserts its fence byte-identical to the builder output',
    (label, expectedSnippet, _selectText) => {
      seed();
      insert(label);
      expect(textarea().value).toBe(ORIGINAL + expectedSnippet);
    },
  );

  it.each([
    ['Poem', 'First line of your poem'],
    ['Letter', 'Dear Reader,'],
    ['Chat', 'Name'],
    ['Quote', 'Your quotation here.'],
  ] as const)('%s selects its first example field after insert', (label, example) => {
    seed();
    insert(label);
    const ta = textarea();
    const idx = ta.value.indexOf(example);
    expect(idx).toBeGreaterThanOrEqual(0);
    expect(ta.selectionStart).toBe(idx);
    expect(ta.selectionEnd).toBe(idx + example.length);
  });

  it('typing after insert replaces the selected example text', async () => {
    const user = userEvent.setup();
    seed();
    insert('Poem');
    // The insert leaves the textarea focused with the example selected;
    // keyboard() types into the focused element without clicking first
    // (type() would click and drop the selection).
    await user.keyboard('Roses are red');
    expect(textarea().value).toContain('Roses are red');
    expect(textarea().value).not.toContain('First line of your poem');
    expect(textarea().value).toContain('Second line of your poem');
  });

  it('UndoStrip shows after insert; Undo restores the pre-insert text', () => {
    seed();
    insert('Poem');
    expect(screen.getByText('Poem added — Undo')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(textarea().value).toBe(ORIGINAL);
    expect(screen.queryByText('Poem added — Undo')).toBeNull();
  });

  it('editing first hides the strip, so there is no Undo to click', async () => {
    const user = userEvent.setup();
    seed();
    insert('Poem');
    expect(screen.getByText('Poem added — Undo')).toBeTruthy();
    await user.type(textarea(), 'x');
    expect(screen.queryByText('Poem added — Undo')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('`/` on an empty line opens the modal and types no `/`', () => {
    seed('# Chapter One\n\nHello.\n\n');
    const ta = textarea();
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
    fireEvent.keyDown(ta, { key: '/' });
    expect(screen.getByRole('dialog', { name: 'Insert element' })).toBeTruthy();
    expect(ta.value).toBe('# Chapter One\n\nHello.\n\n');
  });

  it('`/` mid-line types `/` and does not open the modal', async () => {
    const user = userEvent.setup();
    seed('# Chapter One\n\nHello world.\n');
    const ta = textarea();
    ta.focus();
    ta.setSelectionRange(17, 17); // inside 'Hello', after 'He'
    // keyboard() types into the focused element without clicking first
    // (type() would click and move the caret to the empty trailing line).
    await user.keyboard('/');
    expect(screen.queryByRole('dialog', { name: 'Insert element' })).toBeNull();
    expect(ta.value).toContain('He/llo');
  });

  it('header Find & Replace button opens FindReplaceModal', () => {
    seed('# Chapter One\n\nHello world.\n');
    fireEvent.click(screen.getByRole('button', { name: 'Open Find and Replace' }));
    expect(screen.getByRole('dialog', { name: 'Find & Replace' })).toBeTruthy();
    // Spec-exact classes (Round 23 Opus review caught an inverted black/white draft).
    const headerButton = screen.getByRole('button', { name: 'Open Find and Replace' });
    expect(headerButton.className).toContain('bg-white');
    expect(headerButton.className).toContain('text-black');
    expect(headerButton.className).toContain('rounded-none');
    expect(headerButton.className).toContain('hover:opacity-60');
    expect(headerButton.className).toContain('active:bg-neutral-200');
  });
});
