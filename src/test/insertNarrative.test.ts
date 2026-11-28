import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { InsertNarrativeModal } from '../dovepress/components/InsertNarrativeModal';

function setup() {
  const onClose = vi.fn();
  const onInsert = vi.fn();
  render(React.createElement(InsertNarrativeModal, { chapterTitle: 'Chapter One', onClose, onInsert }));
  return { onClose, onInsert };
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

  it('inserts blockquote lines when [EPIGRAPH / QUOTE] is clicked', () => {
    const { onInsert } = setup();
    fireEvent.click(screen.getByRole('button', { name: '[EPIGRAPH / QUOTE]' }));
    const snippet = onInsert.mock.calls[0]?.[0] as string;
    expect(snippet.startsWith('\n\n> ')).toBe(true);
    expect(snippet.includes('\n> -- ')).toBe(true);
    expect(snippet.endsWith('\n\n')).toBe(true);
  });

  it('Close calls onClose and does not call onInsert', () => {
    const { onClose, onInsert } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onInsert).not.toHaveBeenCalled();
  });
});
