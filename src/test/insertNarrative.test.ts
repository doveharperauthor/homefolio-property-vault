import { createElement } from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { InsertNarrativeModal } from '../dovepress/components/InsertNarrativeModal';
import {
  buildChatSnippet,
  buildLetterSnippet,
  buildQuoteSnippet,
  buildSceneBreakSnippet,
  buildVerseSnippet,
} from '../dovepress/narrativeInsert';

afterEach(cleanup);

function setup() {
  const onClose = vi.fn();
  const onInsert = vi.fn();
  render(createElement(InsertNarrativeModal, { chapterTitle: 'Ch 1', onClose, onInsert }));
  return { onClose, onInsert };
}

// Row buttons carry label + grey one-liner in their accessible name.
const pick = (label: string) =>
  fireEvent.click(screen.getByRole('button', { name: new RegExp(label) }));

describe('InsertNarrativeModal', () => {
  it('renders five kind rows with grey one-liners, no forms, no epigraph', () => {
    setup();
    for (const [label, blurb] of [
      ['Poem', 'Line breaks stay where you put them.'],
      ['Letter', 'Date, greeting, closing, set apart.'],
      ['Chat', 'Back and forth, aligned by speaker.'],
      ['Quote', 'Indented and centered, set off from your text.'],
      ['Scene break', 'Three stars on their own line.'],
    ] as const) {
      expect(screen.getByRole('button', { name: new RegExp(label) })).toBeTruthy();
      expect(screen.getByText(blurb)).toBeTruthy();
    }
    expect(screen.queryByText(/epigraph/i)).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /Add (poem|letter|text messages|quotation|scene break)/ })).toBeNull();
  });

  it.each([
    ['Poem', buildVerseSnippet(['First line of your poem', 'Second line of your poem']), 'First line of your poem'],
    ['Letter', buildLetterSnippet('Dear Reader,', 'Write your letter here.', 'Yours sincerely'), 'Dear Reader,'],
    ['Chat', buildChatSnippet([{ speaker: 'left', text: 'Name' }, { speaker: 'right', text: 'Message' }]), 'Name'],
    ['Quote', buildQuoteSnippet('Your quotation here.', 'Author'), 'Your quotation here.'],
    ['Scene break', buildSceneBreakSnippet(), null],
  ] as const)(
    '%s inserts immediately with its example snippet and first field selected',
    (label, expectedSnippet, selectText) => {
      const { onInsert, onClose } = setup();
      pick(label);
      expect(onInsert).toHaveBeenCalledTimes(1);
      expect(onInsert).toHaveBeenCalledWith(expectedSnippet, selectText);
      expect(onClose).toHaveBeenCalledTimes(1);
    },
  );

  it('close never inserts', () => {
    const { onClose, onInsert } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onInsert).not.toHaveBeenCalled();
  });

  it('has no fake sample text', () => {
    const src = readFileSync('src/dovepress/components/InsertNarrativeModal.tsx', 'utf8');
    expect(src).not.toContain('A quotation to open a chapter or scene.');
    expect(src).not.toContain('EPIGRAPH_VALUE');
  });
});
