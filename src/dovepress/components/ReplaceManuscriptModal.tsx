import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

interface ReplaceManuscriptModalProps {
  fileName: string;
  onReplace: () => void;
  onCancel: () => void;
}

const swallow = (e: React.SyntheticEvent) => e.stopPropagation();

const BUTTON =
  'flex-1 min-h-[44px] border border-black dark:border-white text-[15px] font-bold px-4 py-3 text-center hover:opacity-60 active:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white';

/**
 * ReplaceManuscriptModal: full-screen takeover shown before an import replaces
 * a non-empty manuscript. Only the two buttons dismiss it. Unlike
 * ConfirmPopover there is no tap-outside, Escape, or timeout path, and only
 * the Replace button commits.
 */
export const ReplaceManuscriptModal: React.FC<ReplaceManuscriptModalProps> = ({
  fileName,
  onReplace,
  onCancel,
}) => {
  const cardRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const replaceRef = useRef<HTMLButtonElement>(null);
  const settledRef = useRef(false);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // Focus Cancel on open so Enter/Space can never confirm by default.
    cancelRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Swallow it so nothing behind the takeover reacts to it either.
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      } else if (e.key === 'Tab') {
        // Two buttons only: keep focus cycling between them.
        e.preventDefault();
        const next = document.activeElement === cancelRef.current ? replaceRef.current : cancelRef.current;
        next?.focus();
      }
    };
    const onFocusIn = (e: FocusEvent) => {
      const card = cardRef.current;
      if (card && e.target instanceof Node && !card.contains(e.target)) cancelRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('focusin', onFocusIn);
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  // A fast double tap must not run the action twice. A second import could
  // overwrite the undo snapshot with the already-imported book.
  const once = (fn: () => void) => () => {
    if (settledRef.current) return;
    settledRef.current = true;
    try {
      fn();
    } catch (err) {
      // Re-arm the buttons so a throwing handler cannot lock the takeover.
      settledRef.current = false;
      throw err;
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-[rgba(0,0,0,0.6)]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="replace-manuscript-title"
      aria-describedby="replace-manuscript-message"
      onClick={swallow}
      onPointerDown={swallow}
      onTouchStart={swallow}
      onMouseDown={(e) => {
        // Tapping the backdrop must not move focus off the buttons.
        if (e.target === e.currentTarget) e.preventDefault();
        e.stopPropagation();
      }}
    >
      <div
        ref={cardRef}
        className="w-full max-w-[480px] flex flex-col bg-white dark:bg-black border-2 border-black dark:border-white rounded-none text-black dark:text-white select-none [-webkit-touch-callout:none]"
      >
        <div className="p-4 border-b border-black dark:border-white">
          <h2 id="replace-manuscript-title" className="text-[16px] font-bold">
            Replace current manuscript?
          </h2>
        </div>
        <div className="p-4">
          <p id="replace-manuscript-message" className="text-[15px] break-words">
            {`Importing "${fileName}" will replace the manuscript currently in the app.`}
          </p>
        </div>
        <div className="p-4 border-t border-black dark:border-white flex gap-2">
          <button
            type="button"
            ref={cancelRef}
            onClick={once(onCancel)}
            className={`${BUTTON} bg-white dark:bg-black text-black dark:text-white`}
          >
            Cancel
          </button>
          <button
            type="button"
            ref={replaceRef}
            onClick={once(onReplace)}
            className={`${BUTTON} bg-black dark:bg-white text-white dark:text-black`}
          >
            Replace
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};
