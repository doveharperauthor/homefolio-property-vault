import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ImportCounts } from './importCounts';

export type ImportDetailsSummary = ImportCounts & { fileName: string };

export interface ImportDetailsValues {
  title: string;
  author: string;
  penName: string;
  dedication: string;
  copyrightText: string;
  aboutAuthor: string;
}

interface ImportDetailsModalProps {
  summary: ImportDetailsSummary;
  initial: ImportDetailsValues;
  onSave: (values: ImportDetailsValues) => void;
  onKeep: () => void;
}

const FIELDS: { key: keyof ImportDetailsValues; label: string; multiline?: boolean }[] = [
  { key: 'title', label: 'Title' },
  { key: 'author', label: 'Author name' },
  { key: 'penName', label: 'Pen name' },
  { key: 'dedication', label: 'Dedication', multiline: true },
  { key: 'copyrightText', label: 'Copyright page', multiline: true },
  { key: 'aboutAuthor', label: 'About the author', multiline: true },
];

const FIELD_CLASS =
  'w-full border border-black dark:border-white rounded-none bg-white dark:bg-black text-black dark:text-white text-[15px] px-3 py-2 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white';

const BUTTON =
  'flex-1 min-h-[44px] border border-black dark:border-white text-[15px] font-bold px-4 py-3 text-center hover:opacity-60 active:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white';

/**
 * ImportDetailsModal: shown once after an import replaced an existing
 * manuscript. The top names the file the import came from (so the user can
 * tell which manuscript this now is); below are the book details, still
 * holding the previous book's values, for the user to change themselves.
 * Nothing is filled in from the file name. Only the two buttons dismiss it.
 */
export const ImportDetailsModal: React.FC<ImportDetailsModalProps> = ({
  summary,
  initial,
  onSave,
  onKeep,
}) => {
  const [values, setValues] = useState<ImportDetailsValues>(initial);
  // Derived, so the Save button and the message always agree with the field.
  const titleEmpty = values.title.trim() === '';
  const idPrefix = useId();
  const headingId = `${idPrefix}-heading`;
  const cardRef = useRef<HTMLDivElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // Focus Keep old details on open: the safe default, so stray typing can't
    // overwrite a field before the user has read the summary.
    keepRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      } else if (e.key === 'Tab') {
        // Keep focus cycling inside the card.
        const card = cardRef.current;
        if (!card) return;
        const focusable = Array.from(
          card.querySelectorAll<HTMLElement>('input, textarea, button'),
        ).filter((el) => !el.hasAttribute('disabled'));
        if (focusable.length === 0) return;
        e.preventDefault();
        const idx = focusable.indexOf(document.activeElement as HTMLElement);
        const next = e.shiftKey
          ? focusable[(idx - 1 + focusable.length) % focusable.length]
          : focusable[(idx + 1) % focusable.length];
        next?.focus();
      }
    };
    const onFocusIn = (e: FocusEvent) => {
      const card = cardRef.current;
      if (card && e.target instanceof Node && !card.contains(e.target)) keepRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('focusin', onFocusIn);
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  const setField = (key: keyof ImportDetailsValues, value: string) => {
    setValues((prev) => ({ ...prev, [key]: value }));
  };

  const handleSave = () => {
    if (titleEmpty) return;
    onSave(values);
  };

  const countLines = [`Chapters: ${summary.chapters}`];
  if (summary.parts > 0) countLines.push(`Parts: ${summary.parts}`);
  if (summary.images > 0) countLines.push(`Images: ${summary.images}`);
  if (summary.footnotes > 0) countLines.push(`Footnotes: ${summary.footnotes}`);
  if (summary.warnings > 0) countLines.push(`Warnings: ${summary.warnings}`);

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-[rgba(0,0,0,0.6)]"
      role="dialog"
      aria-modal="true"
      aria-labelledby={headingId}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onMouseDown={(e) => {
        // Tapping the backdrop must not move focus off the card.
        if (e.target === e.currentTarget) e.preventDefault();
        e.stopPropagation();
      }}
    >
      <div
        ref={cardRef}
        className="w-full max-w-[480px] max-h-[90dvh] overflow-y-auto flex flex-col bg-white dark:bg-black border-2 border-black dark:border-white rounded-none text-black dark:text-white"
      >
        <div className="p-4 border-b border-black dark:border-white">
          <h2 id={headingId} className="text-[16px] font-bold">
            Import finished
          </h2>
        </div>
        <div className="p-4 flex flex-col gap-3">
          <p className="text-[15px]">
            Imported from: <strong className="break-words font-bold">{summary.fileName}</strong>
          </p>
          <div className="text-[15px]">
            {countLines.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
          <p className="text-[15px]">
            Check the book details below — they still belong to the previous manuscript.
          </p>
          {FIELDS.map(({ key, label, multiline }) => {
            const id = `${idPrefix}-${key}`;
            return (
              <div key={key} className="flex flex-col gap-1">
                <label htmlFor={id} className="text-[13px] font-bold">
                  {label}
                </label>
                {multiline ? (
                  <textarea
                    id={id}
                    rows={3}
                    className={FIELD_CLASS}
                    value={values[key]}
                    onChange={(event) => setField(key, event.target.value)}
                  />
                ) : (
                  <input
                    id={id}
                    type="text"
                    className={FIELD_CLASS}
                    value={values[key]}
                    onChange={(event) => setField(key, event.target.value)}
                  />
                )}
                {key === 'title' && titleEmpty && (
                  <p role="alert" className="text-[13px] font-bold">
                    Title can&apos;t be empty.
                  </p>
                )}
              </div>
            );
          })}
        </div>
        <div className="p-4 border-t border-black dark:border-white flex gap-2">
          <button
            type="button"
            ref={keepRef}
            onClick={onKeep}
            className={`${BUTTON} bg-white dark:bg-black text-black dark:text-white`}
          >
            Keep old details
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={titleEmpty}
            className={`${BUTTON} bg-black dark:bg-white text-white dark:text-black disabled:opacity-50 disabled:cursor-not-allowed`}
          >
            Save details
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};
