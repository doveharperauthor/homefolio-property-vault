import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

/** Escape cancels this popover only. Window capture phase runs first, so a parent sheet's Escape handler never also fires. */
function useEscapeToCancel(onCancel: () => void) {
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      cancelRef.current();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);
}

interface ConfirmPopoverProps {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * ConfirmPopover — shared in-app replacement for window.confirm.
 * Same visual pattern as SplitTitleDialog: fixed overlay, white/black card,
 * border-2 border-black, Cancel + action buttons. Escape and tap-outside cancel.
 */
export const ConfirmPopover: React.FC<ConfirmPopoverProps> = ({
  title,
  message,
  confirmLabel,
  cancelLabel = 'Cancel',
  onConfirm,
  onCancel,
}) => {
  const cardRef = useRef<HTMLDivElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  useEscapeToCancel(onCancel);
  // Focus Cancel on open so Enter/Space can never confirm a destructive action by default.
  useEffect(() => {
    cancelButtonRef.current?.focus();
  }, []);

  // Portal to body so the popover always sits above other fixed overlays (e.g. ChapterSheet).
  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-[rgba(0,0,0,0.6)]"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (cardRef.current && !cardRef.current.contains(e.target as Node)) onCancel();
      }}
    >
      <div
        ref={cardRef}
        className="w-full max-w-[480px] flex flex-col bg-white dark:bg-black border-2 border-black dark:border-white rounded-none select-none [-webkit-touch-callout:none]"
      >
        <div className="p-4 border-b border-black dark:border-white">
          <h3 className="text-[16px] font-bold text-black dark:text-white">{title}</h3>
        </div>
        <div className="p-4">
          <p className="text-[15px] text-black dark:text-white">{message}</p>
        </div>
        <div className="p-4 border-t border-black dark:border-white flex gap-2">
          <button
            type="button"
            ref={cancelButtonRef}
            onClick={onCancel}
            className="flex-1 border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white text-[15px] font-bold px-4 py-3 hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="flex-1 border border-black dark:border-white bg-black dark:bg-white text-white dark:text-black text-[15px] font-bold px-4 py-3 hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

interface PromptPopoverProps {
  title: string;
  initialValue: string;
  confirmLabel?: string;
  onConfirm: (value: string) => void;
  onCancel: () => void;
}

/**
 * PromptPopover — shared in-app replacement for window.prompt. Same card
 * chrome as ConfirmPopover, with a text field (same pattern as SplitTitleDialog).
 */
export const PromptPopover: React.FC<PromptPopoverProps> = ({
  title,
  initialValue,
  confirmLabel = 'Save',
  onConfirm,
  onCancel,
}) => {
  const [value, setValue] = React.useState(initialValue);
  const cardRef = useRef<HTMLDivElement>(null);
  useEscapeToCancel(onCancel);

  const confirm = () => {
    if (value.trim()) onConfirm(value.trim());
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-[rgba(0,0,0,0.6)]"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (cardRef.current && !cardRef.current.contains(e.target as Node)) onCancel();
      }}
    >
      <div
        ref={cardRef}
        className="w-full max-w-[480px] flex flex-col bg-white dark:bg-black border-2 border-black dark:border-white rounded-none"
      >
        <div className="p-4 border-b border-black dark:border-white">
          <h3 className="text-[16px] font-bold text-black dark:text-white">{title}</h3>
        </div>
        <div className="p-4 flex flex-col gap-2">
          <input
            type="text"
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') confirm();
            }}
            className="w-full border border-black dark:border-white rounded-none bg-white dark:bg-black text-black dark:text-white p-4 text-[16px] select-text focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
            aria-label={title}
          />
        </div>
        <div className="p-4 border-t border-black dark:border-white flex gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white text-[15px] font-bold px-4 py-3 hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={confirm}
            className="flex-1 border border-black dark:border-white bg-black dark:bg-white text-white dark:text-black text-[15px] font-bold px-4 py-3 hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};
