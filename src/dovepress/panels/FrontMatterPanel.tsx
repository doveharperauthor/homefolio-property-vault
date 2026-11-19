import { useEffect, useRef, useState } from 'react';
import { useAppState, useAppDispatch } from '../store';
import { FrontMatter } from '../types';

interface FrontMatterPanelProps {
  isOpen: boolean;
  onClose: () => void;
}

type FrontMatterKey = keyof FrontMatter;

const FIELDS: {
  key: FrontMatterKey;
  label: string;
  type: 'input' | 'textarea';
}[] = [
  { key: 'title', label: 'Title', type: 'input' },
  { key: 'author', label: 'Author', type: 'input' },
  { key: 'penName', label: 'Pen name', type: 'input' },
  { key: 'dedication', label: 'Dedication', type: 'textarea' },
  { key: 'copyrightText', label: 'Copyright page', type: 'textarea' },
  { key: 'aboutAuthor', label: 'About the author', type: 'textarea' },
];

export function FrontMatterPanel({ isOpen, onClose }: FrontMatterPanelProps) {
  const { frontMatter } = useAppState();
  const dispatch = useAppDispatch();

  // Local draft state so the UI stays responsive while dispatch is debounced
  const [draft, setDraft] = useState<FrontMatter>({ ...frontMatter });

  // Keep draft in sync when the panel opens (or when external state changes)
  useEffect(() => {
    if (isOpen) {
      setDraft({ ...frontMatter });
    }
  }, [isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  // Per-field debounce timers
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  function handleChange(key: FrontMatterKey, value: string) {
    setDraft((prev) => ({ ...prev, [key]: value }));

    // Clear any pending timer for this field
    if (timers.current[key]) {
      clearTimeout(timers.current[key]);
    }

    timers.current[key] = setTimeout(() => {
      dispatch({ type: 'SET_FRONT_MATTER', payload: { [key]: value } });
      delete timers.current[key];
    }, 500);
  }

  // Flush all pending timers when closing
  function handleClose() {
    Object.entries(timers.current).forEach(([key, timer]) => {
      clearTimeout(timer);
      dispatch({
        type: 'SET_FRONT_MATTER',
        payload: { [key as FrontMatterKey]: draft[key as FrontMatterKey] },
      });
    });
    timers.current = {};
    onClose();
  }

  // Dismiss on backdrop click
  function handleBackdropClick(e: React.MouseEvent<HTMLDivElement>) {
    if (e.target === e.currentTarget) {
      handleClose();
    }
  }

  // Dismiss on Escape
  useEffect(() => {
    if (!isOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') handleClose();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen, draft]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
      onClick={handleBackdropClick}
      aria-modal="true"
      role="dialog"
      aria-label="Front matter"
    >
      <div className="relative w-full max-w-lg mx-4 bg-white rounded-lg shadow-xl flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold text-gray-800">Front matter</h2>
          <button
            onClick={handleClose}
            className="text-sm text-gray-500 hover:text-gray-800 border border-gray-300 hover:border-gray-400 rounded px-3 py-1 transition-colors"
            aria-label="Close front matter panel"
          >
            Close
          </button>
        </div>

        {/* Fields */}
        <div className="overflow-y-auto px-6 py-4 space-y-5 flex-1">
          {FIELDS.map(({ key, label, type }) => (
            <div key={key} className="flex flex-col gap-1">
              <label
                htmlFor={`fm-${key}`}
                className="text-sm font-medium text-gray-700"
              >
                {label}
              </label>
              {type === 'input' ? (
                <input
                  id={`fm-${key}`}
                  type="text"
                  value={draft[key]}
                  onChange={(e) => handleChange(key, e.target.value)}
                  className="border border-gray-300 rounded px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-400 focus:border-transparent"
                />
              ) : (
                <textarea
                  id={`fm-${key}`}
                  value={draft[key]}
                  onChange={(e) => handleChange(key, e.target.value)}
                  rows={4}
                  className="border border-gray-300 rounded px-3 py-2 text-sm text-gray-800 resize-y focus:outline-none focus:ring-2 focus:ring-blue-400 focus:border-transparent"
                />
              )}
            </div>
          ))}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-gray-200 flex justify-end">
          <button
            onClick={handleClose}
            className="text-sm bg-gray-800 text-white hover:bg-gray-700 rounded px-4 py-2 transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

export default FrontMatterPanel;
