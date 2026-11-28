const VERSE_SNIPPET =
  "\n\n```verse\nLine one of poem\nLine two of poem\n\nSecond stanza line one\n```\n\n";
const LETTER_SNIPPET =
  "\n\n```letter\nDate: October 14\n\nDear Friend,\n\nBody of the letter goes here.\n\nBest,\nName\n```\n\n";
const CHAT_SNIPPET = "\n\n```chat\n< Are you there?\n> Yes, just arrived.\n```\n\n";
const EPIGRAPH_SNIPPET =
  "\n\n> \"A quotation to open a chapter or scene.\"\n> -- Author, Source\n\n";

const OPTIONS: ReadonlyArray<{ label: string; snippet: string }> = [
  { label: '[VERSE / POETRY]', snippet: VERSE_SNIPPET },
  { label: '[LETTER / NOTE]', snippet: LETTER_SNIPPET },
  { label: '[TEXT MESSAGES]', snippet: CHAT_SNIPPET },
  { label: '[EPIGRAPH / QUOTE]', snippet: EPIGRAPH_SNIPPET },
];

export interface InsertNarrativeModalProps {
  chapterTitle: string;
  onClose: () => void;
  onInsert: (snippet: string) => void;
}

export function InsertNarrativeModal({ chapterTitle, onClose, onInsert }: InsertNarrativeModalProps) {
  const handleSelect = (snippet: string) => {
    onInsert(snippet);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[rgba(0,0,0,0.6)]"
      role="dialog"
      aria-modal="true"
      aria-label="Insert element"
    >
      <div className="w-full max-w-[480px] flex flex-col bg-white dark:bg-black border-2 border-black dark:border-white rounded-none">
        <div className="p-4 border-b border-black dark:border-white flex items-start justify-between gap-2">
          <div className="flex flex-col gap-1">
            <h2 className="text-[15px] font-bold text-black dark:text-white">Insert element</h2>
            <p className="text-[12px] font-mono uppercase text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
              {chapterTitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="h-7 px-2 text-[15px] font-bold border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
          >
            ×
          </button>
        </div>

        <div className="p-4 flex flex-col gap-2">
          <div className="grid grid-cols-2 gap-2">
            {OPTIONS.map((option) => (
              <button
                key={option.label}
                type="button"
                onClick={() => handleSelect(option.snippet)}
                className="border border-black dark:border-white rounded-none bg-white dark:bg-black text-black dark:text-white text-[12px] font-bold font-mono uppercase px-4 py-4 hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
              >
                {option.label}
              </button>
            ))}
          </div>
          <p className="text-[15px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
            Inserts at the end of the chapter. Edit the placeholder text after inserting.
          </p>
        </div>
      </div>
    </div>
  );
}
