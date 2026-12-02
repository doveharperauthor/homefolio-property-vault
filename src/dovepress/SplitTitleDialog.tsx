import React, { useState } from 'react';

interface SplitTitleDialogProps {
  initialTitle: string;
  onConfirm: (title: string) => void;
  onCancel: () => void;
}

/**
 * SplitTitleDialog — Step 8. Title for the new (second) chapter.
 * Prefilled "New Chapter"; Split confirms, Cancel backs out to split mode.
 */
export const SplitTitleDialog: React.FC<SplitTitleDialogProps> = ({
  initialTitle,
  onConfirm,
  onCancel,
}) => {
  const [title, setTitle] = useState(initialTitle);

  const confirm = () => {
    onConfirm(title.trim() || 'New Chapter');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[rgba(0,0,0,0.6)]"
      role="dialog"
      aria-modal="true"
      aria-label="Title for new chapter"
    >
      <div className="w-full max-w-[480px] flex flex-col bg-white dark:bg-black border-2 border-black dark:border-white rounded-none">
        <div className="p-4 border-b border-black dark:border-white">
          <h3 className="text-[16px] font-bold text-black dark:text-white">Title for new chapter</h3>
        </div>
        <div className="p-4 flex flex-col gap-2">
          <input
            type="text"
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') confirm();
            }}
            className="w-full border border-black dark:border-white rounded-none bg-white dark:bg-black text-black dark:text-white p-4 text-[15px] focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
            aria-label="Title for new chapter"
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
            Split
          </button>
        </div>
      </div>
    </div>
  );
};
