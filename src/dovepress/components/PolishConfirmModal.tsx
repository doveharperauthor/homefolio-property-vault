import { hapticAction } from '../haptics';

interface PolishConfirmModalProps {
  chapterTitle: string;
  onConfirm: () => void;
  onCancel: () => void;
}

const POLISH_BODY =
  'This will format typographic punctuation in this chapter: convert straight quotes ("") to curly quotation marks (“”), convert hyphens (--) to em-dashes (—), format ellipsis dots (...) into typographic ellipses (…), and remove trailing spaces.';

const SOLID_BUTTON_CLASS =
  'border border-black dark:border-white rounded-none bg-black dark:bg-white text-white dark:text-black text-[15px] font-bold px-4 py-2 text-center hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white';

const OUTLINE_BUTTON_CLASS =
  'min-h-[44px] border border-black dark:border-white rounded-none bg-white dark:bg-black text-black dark:text-white text-[15px] font-bold px-4 py-2 text-center hover:opacity-60 active:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white';

// `chapterTitle` is part of the public prop contract (callers pass the target chapter);
// the dialog copy itself is fixed, so it is intentionally not rendered.
const PolishConfirmModal = ({ onConfirm, onCancel }: PolishConfirmModalProps) => {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[rgba(0,0,0,0.4)]">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Format Smart Typography"
        className="w-full max-w-[480px] max-h-[80dvh] flex flex-col overscroll-contain pb-[env(safe-area-inset-bottom)] bg-white dark:bg-black border border-black dark:border-white rounded-none text-black dark:text-white font-sans text-[15px]"
      >
        <div className="flex items-center justify-between gap-2 border-b border-black dark:border-white p-4">
          <h2 className="text-[16px] font-bold text-black dark:text-white">
            Format Smart Typography
          </h2>
        </div>

        <div className="flex-1 overflow-y-auto flex flex-col gap-3 p-4">
          <p className="text-[15px] text-black dark:text-white">{POLISH_BODY}</p>
        </div>

        <div className="flex flex-wrap gap-2 border-t border-black dark:border-white p-4">
          <button type="button" onClick={() => { void hapticAction(); onConfirm(); }} className={SOLID_BUTTON_CLASS}>
            Confirm Format
          </button>
          <button type="button" onClick={onCancel} className={OUTLINE_BUTTON_CLASS}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};

export default PolishConfirmModal;