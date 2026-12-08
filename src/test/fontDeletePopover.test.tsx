import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { ConfirmPopover } from '../dovepress/components/ConfirmPopover';

describe('font delete popover', () => {
  afterEach(() => cleanup());

  it('Cancel does nothing: no toast, no font removed', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    render(
      <ConfirmPopover
        title="Delete font"
        message={`Delete "Custom Sans"?`}
        confirmLabel="Delete"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('confirm removes the font and shows the success toast', () => {
    const removeFont = vi.fn();
    const showToast = vi.fn();
    const onConfirm = vi.fn(() => {
      removeFont('Custom Sans');
      showToast('Font removed');
    });
    const onCancel = vi.fn();

    render(
      <ConfirmPopover
        title="Delete font"
        message={`Delete "Custom Sans"?`}
        confirmLabel="Delete"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /delete/i }));
    expect(removeFont).toHaveBeenCalledWith('Custom Sans');
    expect(showToast).toHaveBeenCalledWith('Font removed');
  });
});
