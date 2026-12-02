import { useEffect } from 'react';
import {
  buildChatSnippet,
  buildLetterSnippet,
  buildQuoteSnippet,
  buildSceneBreakSnippet,
  buildVerseSnippet,
} from '../narrativeInsert';

interface Row {
  label: string;
  blurb: string;
  selectText: string | null;
  build: () => string;
}

const ROWS: ReadonlyArray<Row> = [
  {
    label: 'Poem',
    blurb: 'Line breaks stay where you put them.',
    selectText: 'First line of your poem',
    build: () => buildVerseSnippet(['First line of your poem', 'Second line of your poem']),
  },
  {
    label: 'Letter',
    blurb: 'Date, greeting, closing, set apart.',
    selectText: 'Dear Reader,',
    build: () => buildLetterSnippet('Dear Reader,', 'Write your letter here.', 'Yours sincerely'),
  },
  {
    label: 'Chat',
    blurb: 'Back and forth, aligned by speaker.',
    selectText: 'Name',
    build: () => buildChatSnippet([{ speaker: 'left', text: 'Name' }, { speaker: 'right', text: 'Message' }]),
  },
  {
    label: 'Quote',
    blurb: 'Indented and centered, set off from your text.',
    selectText: 'Your quotation here.',
    build: () => buildQuoteSnippet('Your quotation here.', 'Author'),
  },
  {
    label: 'Scene break',
    blurb: 'Three stars on their own line.',
    selectText: null,
    build: () => buildSceneBreakSnippet(),
  },
];

const ROW_BTN =
  'w-full text-left border border-black dark:border-white rounded-none bg-white dark:bg-black text-black dark:text-white px-3 py-3 hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white flex flex-col gap-0.5';

export interface InsertNarrativeModalProps {
  chapterTitle: string;
  onClose: () => void;
  onInsert: (snippet: string, selectText: string | null) => void;
}

export function InsertNarrativeModal({ chapterTitle, onClose, onInsert }: InsertNarrativeModalProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const add = (row: Row) => {
    onInsert(row.build(), row.selectText);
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
            className="flex min-h-[44px] min-w-[44px] items-center justify-center px-2 text-[15px] font-bold border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black active:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white"
          >
            ×
          </button>
        </div>

        <div className="p-4 flex flex-col gap-2">
          {ROWS.map((row) => (
            <button key={row.label} type="button" className={ROW_BTN} onClick={() => add(row)}>
              <span className="text-[15px] font-bold">{row.label}</span>
              <span className="text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
                {row.blurb}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
