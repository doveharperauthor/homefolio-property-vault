import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { InsertNarrativeModal } from '../dovepress/components/InsertNarrativeModal';

function setup(hasEpigraph = false) {
  const onClose = vi.fn();
  const onInsert = vi.fn();
  const onInsertEpigraph = vi.fn();
  render(
    React.createElement(InsertNarrativeModal, {
      chapterTitle: 'Chapter One',
      hasEpigraph,
      onClose,
      onInsert,
      onInsertEpigraph,
    }),
  );
  return { onClose, onInsert, onInsertEpigraph };
}

describe('InsertNarrativeModal', () => {
  afterEach(() => cleanup());

  it('renders all four option buttons', () => {
    setup();
    expect(screen.getByRole('button', { name: '[VERSE / POETRY]' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '[LETTER / NOTE]' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '[TEXT MESSAGES]' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '[EPIGRAPH / QUOTE]' })).toBeTruthy();
  });

  it('inserts a verse fence when [VERSE / POETRY] is clicked', () => {
    const { onInsert } = setup();
    fireEvent.click(screen.getByRole('button', { name: '[VERSE / POETRY]' }));
    expect(onInsert).toHaveBeenCalledTimes(1);
    const snippet = onInsert.mock.calls[0]?.[0] as string;
    expect(snippet.startsWith('\n\n```verse')).toBe(true);
    expect(snippet.endsWith('```\n\n')).toBe(true);
  });

  it('inserts a letter fence when [LETTER / NOTE] is clicked', () => {
    const { onInsert } = setup();
    fireEvent.click(screen.getByRole('button', { name: '[LETTER / NOTE]' }));
    const snippet = onInsert.mock.calls[0]?.[0] as string;
    expect(snippet.startsWith('\n\n```letter')).toBe(true);
    expect(snippet.endsWith('```\n\n')).toBe(true);
  });

  it('inserts a chat fence when [TEXT MESSAGES] is clicked', () => {
    const { onInsert } = setup();
    fireEvent.click(screen.getByRole('button', { name: '[TEXT MESSAGES]' }));
    const snippet = onInsert.mock.calls[0]?.[0] as string;
    expect(snippet.startsWith('\n\n```chat')).toBe(true);
    expect(snippet.endsWith('```\n\n')).toBe(true);
  });

  it('sets the epigraph field (not a blockquote) when [EPIGRAPH / QUOTE] is clicked', () => {
    const { onInsert, onInsertEpigraph, onClose } = setup();
    fireEvent.click(screen.getByRole('button', { name: '[EPIGRAPH / QUOTE]' }));
    expect(onInsert).not.toHaveBeenCalled();
    expect(onInsertEpigraph).toHaveBeenCalledTimes(1);
    const value = onInsertEpigraph.mock.calls[0]?.[0] as string;
    expect(value).toContain('A quotation to open a chapter or scene.');
    expect(value).toContain('Author, Source');
    expect(value).not.toContain('\n');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('disables [EPIGRAPH / QUOTE] when an epigraph is already set', () => {
    const { onInsert, onInsertEpigraph } = setup(true);
    const button = screen.getByRole('button', { name: '[EPIGRAPH / QUOTE]' });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(button);
    expect(onInsert).not.toHaveBeenCalled();
    expect(onInsertEpigraph).not.toHaveBeenCalled();
  });

  it('Close calls onClose and does not call onInsert', () => {
    const { onClose, onInsert } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onInsert).not.toHaveBeenCalled();
  });
});
