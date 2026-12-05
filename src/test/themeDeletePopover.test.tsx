import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { ConfirmPopover } from '../dovepress/components/ConfirmPopover';

describe('theme delete popover', () => {
  afterEach(() => cleanup());

  it('opens an in-app dialog with the theme name and Delete button, never calling window.confirm', () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockImplementation(() => {
      throw new Error('window.confirm should never be called');
    });
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    render(
      <ConfirmPopover
        title="Delete theme"
        message={`Delete "Midnight" theme?`}
        confirmLabel="Delete"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeTruthy();
    expect(dialog.textContent).toContain('Midnight');
    expect(screen.getByRole('button', { name: /delete/i })).toBeTruthy();
    expect(confirmSpy).not.toHaveBeenCalled();

    confirmSpy.mockRestore();
  });

  it('Cancel leaves the theme in place', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    render(
      <ConfirmPopover
        title="Delete theme"
        message={`Delete "Midnight" theme?`}
        confirmLabel="Delete"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('Delete fires the delete action', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    render(
      <ConfirmPopover
        title="Delete theme"
        message={`Delete "Midnight" theme?`}
        confirmLabel="Delete"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /delete/i }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
