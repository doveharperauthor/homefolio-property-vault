import { useEffect, useState } from 'react';
import {
  buildChatSnippet,
  buildLetterSnippet,
  buildQuoteSnippet,
  buildSceneBreakSnippet,
  buildVerseSnippet,
} from '../narrativeInsert';

type Kind = 'poem' | 'letter' | 'chat' | 'quote' | 'scene';
type Side = 'left' | 'right';
interface ChatRow {
  side: Side;
  text: string;
}

const KINDS: ReadonlyArray<{ kind: Kind; label: string }> = [
  { kind: 'poem', label: 'Poem' },
  { kind: 'letter', label: 'Letter' },
  { kind: 'chat', label: 'Text Messages' },
  { kind: 'quote', label: 'Quotation' },
  { kind: 'scene', label: 'Scene break' },
];

const BTN =
  'border border-black dark:border-white rounded-none bg-white dark:bg-black text-black dark:text-white text-[12px] font-bold font-mono uppercase px-4 py-4 hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white disabled:opacity-40 disabled:cursor-not-allowed';
const FIELD =
  'w-full border border-black dark:border-white rounded-none bg-white dark:bg-black text-black dark:text-white text-[15px] p-2';
const LABEL = 'flex flex-col gap-1 text-[12px] font-mono text-black dark:text-white';

export interface InsertNarrativeModalProps {
  chapterTitle: string;
  onClose: () => void;
  onInsert: (snippet: string) => void;
}

export function InsertNarrativeModal({ chapterTitle, onClose, onInsert }: InsertNarrativeModalProps) {
  const [kind, setKind] = useState<Kind | null>(null);
  const [poem, setPoem] = useState('');
  const [greeting, setGreeting] = useState('');
  const [body, setBody] = useState('');
  const [signoff, setSignoff] = useState('');
  const [rows, setRows] = useState<ChatRow[]>([{ side: 'left', text: '' }]);
  const [quote, setQuote] = useState('');
  const [author, setAuthor] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const add = (snippet: string) => {
    onInsert(snippet);
    onClose();
  };

  const setRow = (i: number, patch: Partial<ChatRow>) =>
    setRows((r) => r.map((row, idx) => (idx === i ? { ...row, ...patch } : row)));

  const addButton = (label: string, disabled: boolean, snippet: () => string) => (
    <button type="button" className={BTN} disabled={disabled} onClick={() => add(snippet())}>
      {label}
    </button>
  );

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

        <div className="p-4 flex flex-col gap-3">
          {kind === null ? (
            <div className="grid grid-cols-2 gap-2">
              {KINDS.map((k) => (
                <button key={k.kind} type="button" className={BTN} onClick={() => setKind(k.kind)}>
                  {k.label}
                </button>
              ))}
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setKind(null)}
                className="self-start text-[12px] font-mono underline text-black dark:text-white"
              >
                ← Back
              </button>

              {kind === 'poem' && (
                <>
                  <label className={LABEL}>
                    Type or paste your poem. Each line stays its own line.
                    <textarea className={FIELD} rows={6} value={poem} onChange={(e) => setPoem(e.target.value)} />
                  </label>
                  {addButton('Add poem', !poem.trim(), () => buildVerseSnippet(poem.split(/\r?\n/)))}
                </>
              )}

              {kind === 'letter' && (
                <>
                  <label className={LABEL}>
                    Greeting (optional)
                    <input className={FIELD} value={greeting} onChange={(e) => setGreeting(e.target.value)} />
                  </label>
                  <label className={LABEL}>
                    Letter
                    <textarea className={FIELD} rows={5} value={body} onChange={(e) => setBody(e.target.value)} />
                  </label>
                  <label className={LABEL}>
                    Sign-off (optional)
                    <input className={FIELD} value={signoff} onChange={(e) => setSignoff(e.target.value)} />
                  </label>
                  {addButton('Add letter', !body.trim(), () =>
                    buildLetterSnippet(greeting, body, signoff),
                  )}
                </>
              )}

              {kind === 'chat' && (
                <>
                  {rows.map((row, i) => (
                    <div key={i} className="flex gap-2">
                      <select
                        aria-label="Who's speaking"
                        className={FIELD + ' !w-auto'}
                        value={row.side}
                        onChange={(e) => setRow(i, { side: e.target.value as Side })}
                      >
                        <option value="left">Left</option>
                        <option value="right">Right</option>
                      </select>
                      <input
                        aria-label="Message"
                        className={FIELD}
                        value={row.text}
                        onChange={(e) => setRow(i, { text: e.target.value })}
                      />
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => setRows((r) => [...r, { side: 'left', text: '' }])}
                    className="self-start text-[12px] font-mono underline text-black dark:text-white"
                  >
                    [+ another message]
                  </button>
                  {addButton(
                    'Add text messages',
                    rows.every((r) => !r.text.trim()),
                    () => buildChatSnippet(rows.map((r) => ({ speaker: r.side, text: r.text }))),
                  )}
                </>
              )}

              {kind === 'quote' && (
                <>
                  <label className={LABEL}>
                    Quote
                    <textarea className={FIELD} rows={4} value={quote} onChange={(e) => setQuote(e.target.value)} />
                  </label>
                  <label className={LABEL}>
                    Who said it (optional)
                    <input className={FIELD} value={author} onChange={(e) => setAuthor(e.target.value)} />
                  </label>
                  {addButton('Add quotation', !quote.trim(), () => buildQuoteSnippet(quote, author))}
                </>
              )}

              {kind === 'scene' && (
                <>
                  <p className="text-[15px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
                    A shaded divider reading “— scene break —” will appear where your cursor is. Its printed
                    look is chosen in Themes → Scene-break ornament.
                  </p>
                  {addButton('Add scene break', false, () => buildSceneBreakSnippet())}
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
