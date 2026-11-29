import { createElement } from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { InsertNarrativeModal } from '../dovepress/components/InsertNarrativeModal';

afterEach(cleanup);

function setup() {
  const onClose = vi.fn();
  const onInsert = vi.fn();
  render(createElement(InsertNarrativeModal, { chapterTitle: 'Ch 1', onClose, onInsert }));
  return { onClose, onInsert };
}
const pick = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const type = (el: HTMLElement | undefined, value: string) => {
  if (!el) throw new Error('expected an input element');
  fireEvent.change(el, { target: { value } });
};

describe('InsertNarrativeModal', () => {
  it('renders five kind buttons and no epigraph', () => {
    setup();
    for (const n of ['Poem', 'Letter', 'Text Messages', 'Quotation', 'Scene break']) {
      expect(screen.getByRole('button', { name: n })).toBeTruthy();
    }
    expect(screen.queryByText(/epigraph/i)).toBeNull();
  });

  it('poem: no auto insert, adds once with both lines', () => {
    const { onInsert, onClose } = setup();
    pick('Poem');
    expect(onInsert).not.toHaveBeenCalled();
    const add = screen.getByRole('button', { name: 'Add poem' }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    type(screen.getByRole('textbox'), 'Roses red\nViolets blue');
    fireEvent.click(add);
    expect(onInsert).toHaveBeenCalledTimes(1);
    const s = (onInsert.mock.calls[0]?.[0] ?? '') as string;
    expect(s.startsWith('\n\n```verse')).toBe(true);
    expect(s.endsWith('```\n\n')).toBe(true);
    expect(s).toContain('Roses red');
    expect(s).toContain('Violets blue');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('letter: includes all three parts', () => {
    const { onInsert } = setup();
    pick('Letter');
    const boxes = screen.getAllByRole('textbox');
    type(boxes[0], 'Dear Sam,');
    type(boxes[1], 'Hello there.');
    type(boxes[2], 'Yours, Al');
    fireEvent.click(screen.getByRole('button', { name: 'Add letter' }));
    const s = (onInsert.mock.calls[0]?.[0] ?? '') as string;
    expect(s).toContain('```letter');
    expect(s).toContain('Dear Sam,');
    expect(s).toContain('Hello there.');
    expect(s).toContain('Yours, Al');
  });

  it('chat: two rows give < and > lines', () => {
    const { onInsert } = setup();
    pick('Text Messages');
    fireEvent.click(screen.getByText('[+ another message]'));
    const msgs = screen.getAllByLabelText('Message');
    expect(msgs.length).toBe(2);
    type(msgs[0], 'Hi');
    type(msgs[1], 'Hello');
    const secondSpeaker = screen.getAllByLabelText("Who's speaking")[1];
    if (!secondSpeaker) throw new Error('expected a second speaker select');
    fireEvent.change(secondSpeaker, { target: { value: 'right' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add text messages' }));
    const s = (onInsert.mock.calls[0]?.[0] ?? '') as string;
    expect(s).toContain('```chat');
    expect(s).toContain('< Hi');
    expect(s).toContain('> Hello');
  });

  it('quotation: author line only when given', () => {
    const a = setup();
    pick('Quotation');
    const boxes = screen.getAllByRole('textbox');
    type(boxes[0], 'Be kind.');
    type(boxes[1], 'Plato');
    fireEvent.click(screen.getByRole('button', { name: 'Add quotation' }));
    const s = (a.onInsert.mock.calls[0]?.[0] ?? '') as string;
    expect(s).toContain('> Be kind.');
    expect(s).toContain('— Plato');
    cleanup();
    const b = setup();
    pick('Quotation');
    type(screen.getAllByRole('textbox')[0], 'Be kind.');
    fireEvent.click(screen.getByRole('button', { name: 'Add quotation' }));
    expect((b.onInsert.mock.calls[0]?.[0] ?? '') as string).not.toContain('—');
  });

  it('scene break inserts *** and mentions the theme setting', () => {
    const { onInsert } = setup();
    pick('Scene break');
    expect(screen.getByText(/Themes → Scene-break ornament/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add scene break' }));
    expect(onInsert).toHaveBeenCalledWith('\n\n***\n\n');
  });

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
