import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import { ConfirmPopover } from '../dovepress/components/ConfirmPopover';

describe('chapter delete popover', () => {
  afterEach(() => cleanup());

  it('opens an in-app popover with no "cannot be undone" text', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    render(
      <ConfirmPopover
        title="Delete chapter"
        message={`Delete "Chapter One"?`}
        confirmLabel="Delete"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('Chapter One');
    expect(screen.getByRole('button', { name: /delete/i })).toBeTruthy();
    // The real copy check: the chapter-delete message in the source must not
    // claim the delete "cannot be undone" — it is undoable via history.
    const src = fs.readFileSync(
      path.resolve(__dirname, '..', 'dovepress', 'panels', 'ChaptersPanel.tsx'),
      'utf8',
    );
    expect(src.toLowerCase()).not.toContain('cannot be undone');
  });

  it('Cancel keeps the chapter', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    render(
      <ConfirmPopover
        title="Delete chapter"
        message={`Delete "Chapter One"?`}
        confirmLabel="Delete"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('Delete removes the chapter', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    render(
      <ConfirmPopover
        title="Delete chapter"
        message={`Delete "Chapter One"?`}
        confirmLabel="Delete"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /delete/i }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
