import { useState } from 'react';
import { useAppState, useAppDispatch } from '../store';
import type { SeriesSettings, BookSettings } from '../types';

// ── Helper: generate a simple id ──────────────────────────────────────────────
function uid() {
  return Math.random().toString(36).slice(2, 10);
}

// ── Override-warning dialog ───────────────────────────────────────────────────

interface OverrideWarningProps {
  settingLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}

function OverrideWarning({ settingLabel, onConfirm, onCancel }: OverrideWarningProps) {
  return (
    <div className="mt-2 p-3 rounded-lg bg-yellow-50 border border-yellow-300 text-sm text-yellow-900 space-y-2">
      <p>
        <strong>{settingLabel}</strong> is set in the series overall — do you want to override it
        for this book only?
      </p>
      <div className="flex gap-2">
        <button
          onClick={onConfirm}
          className="px-3 py-1 rounded bg-yellow-600 hover:bg-yellow-700 text-white text-xs font-medium"
        >
          Yes (this book only)
        </button>
        <button
          onClick={onCancel}
          className="px-3 py-1 rounded border border-yellow-400 hover:bg-yellow-100 text-xs font-medium"
        >
          No (keep series setting)
        </button>
      </div>
    </div>
  );
}

// ── Book row inside a series ──────────────────────────────────────────────────

interface BookRowProps {
  book: BookSettings;
  series: SeriesSettings;
}

function BookRow({ book, series }: BookRowProps) {
  const dispatch = useAppDispatch();

  // Track which field (if any) is waiting for the override confirmation
  const [pendingField, setPendingField] = useState<string | null>(null);
  const [pendingValue, setPendingValue] = useState<string | boolean | null>(null);

  function requestOverride(field: string, value: string | boolean) {
    setPendingField(field);
    setPendingValue(value);
  }

  function confirmOverride() {
    if (pendingField === null || pendingValue === null) return;
    dispatch({
      type: 'UPDATE_BOOK',
      payload: { id: book.id, [pendingField]: pendingValue },
    });
    setPendingField(null);
    setPendingValue(null);
  }

  function cancelOverride() {
    setPendingField(null);
    setPendingValue(null);
  }

  const fieldLabels: Record<string, string> = {
    dropCapsOverride: 'Drop caps',
    bodyFontOverride: 'Body font',
    headingFontOverride: 'Heading font',
    sceneBreakOrnamentOverride: 'Scene-break ornament',
    themeOverride: 'Theme',
  };

  return (
    <div className="ml-4 mt-2 p-3 rounded border border-gray-200 bg-gray-50 space-y-2">
      <p className="font-medium text-gray-700 text-sm">{book.title}</p>
      <p className="text-xs text-gray-500">
        Position {book.seriesPosition ?? '—'} in series
      </p>

      {/* Show the pending override warning */}
      {pendingField && (
        <OverrideWarning
          settingLabel={fieldLabels[pendingField] ?? pendingField}
          onConfirm={confirmOverride}
          onCancel={cancelOverride}
        />
      )}

      <details className="text-xs">
        <summary className="cursor-pointer text-indigo-600 hover:underline select-none">
          Book-level overrides
        </summary>
        <div className="mt-2 space-y-2">
          {/* Drop caps override */}
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={book.dropCapsOverride ?? series.dropCaps}
              onChange={(e) => requestOverride('dropCapsOverride', e.target.checked)}
            />
            <span>Drop caps</span>
            {book.dropCapsOverride !== null && (
              <span className="text-yellow-600">(overridden)</span>
            )}
          </label>

          {/* Body font override */}
          <div>
            <label className="block text-gray-500 mb-1">Body font</label>
            <input
              type="text"
              className="w-full border rounded px-2 py-1 text-xs"
              value={book.bodyFontOverride ?? series.bodyFont}
              onChange={(e) => requestOverride('bodyFontOverride', e.target.value)}
            />
            {book.bodyFontOverride !== null && (
              <span className="text-yellow-600 text-xs">(overridden)</span>
            )}
          </div>

          {/* Heading font override */}
          <div>
            <label className="block text-gray-500 mb-1">Heading font</label>
            <input
              type="text"
              className="w-full border rounded px-2 py-1 text-xs"
              value={book.headingFontOverride ?? series.headingFont}
              onChange={(e) => requestOverride('headingFontOverride', e.target.value)}
            />
            {book.headingFontOverride !== null && (
              <span className="text-yellow-600 text-xs">(overridden)</span>
            )}
          </div>

          {/* Scene-break ornament override */}
          <div>
            <label className="block text-gray-500 mb-1">Scene-break ornament</label>
            <input
              type="text"
              className="w-full border rounded px-2 py-1 text-xs"
              value={book.sceneBreakOrnamentOverride ?? series.sceneBreakOrnament}
              onChange={(e) => requestOverride('sceneBreakOrnamentOverride', e.target.value)}
            />
            {book.sceneBreakOrnamentOverride !== null && (
              <span className="text-yellow-600 text-xs">(overridden)</span>
            )}
          </div>
        </div>
      </details>
    </div>
  );
}

// ── Series card ───────────────────────────────────────────────────────────────

interface SeriesCardProps {
  series: SeriesSettings;
  books: BookSettings[];
  themes: import('../types').ThemeSettings[];
}

function SeriesCard({ series, books, themes }: SeriesCardProps) {
  const dispatch = useAppDispatch();
  const seriesBooks = books
    .filter((b) => b.seriesId === series.id)
    .sort((a, b) => (a.seriesPosition ?? 0) - (b.seriesPosition ?? 0));

  function update(partial: Partial<SeriesSettings>) {
    dispatch({ type: 'UPDATE_SERIES', payload: { id: series.id, ...partial } });
  }

  return (
    <div className="rounded-xl border border-gray-200 shadow-sm p-5 space-y-4 bg-white">
      {/* Series name heading */}
      <h3 className="font-semibold text-gray-800 text-base">{series.name}</h3>

      {/* Edit series settings */}
      <details open>
        <summary className="cursor-pointer text-sm font-medium text-indigo-600 hover:underline select-none">
          Edit series settings
        </summary>
        <div className="mt-3 space-y-3 text-sm">
          {/* Series name */}
          <div>
            <label className="block text-gray-600 mb-1">Series name</label>
            <input
              type="text"
              className="w-full border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
              value={series.name}
              onChange={(e) => update({ name: e.target.value })}
            />
          </div>

          {/* Theme */}
          <div>
            <label className="block text-gray-600 mb-1">Theme</label>
            <select
              className="w-full border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
              value={series.theme}
              onChange={(e) => update({ theme: e.target.value })}
            >
              {themes.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          {/* Drop caps */}
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={series.dropCaps}
              onChange={(e) => update({ dropCaps: e.target.checked })}
              className="rounded"
            />
            <span className="text-gray-700">Drop caps</span>
          </label>

          {/* Body font */}
          <div>
            <label className="block text-gray-600 mb-1">Body font</label>
            <input
              type="text"
              className="w-full border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
              value={series.bodyFont}
              placeholder="e.g. Lora"
              onChange={(e) => update({ bodyFont: e.target.value })}
            />
          </div>

          {/* Heading font */}
          <div>
            <label className="block text-gray-600 mb-1">Heading font</label>
            <input
              type="text"
              className="w-full border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
              value={series.headingFont}
              placeholder="e.g. Playfair Display"
              onChange={(e) => update({ headingFont: e.target.value })}
            />
          </div>

          {/* Scene-break ornament */}
          <div>
            <label className="block text-gray-600 mb-1">Scene-break ornament</label>
            <input
              type="text"
              className="w-full border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
              value={series.sceneBreakOrnament}
              placeholder="e.g. *** or ❧"
              onChange={(e) => update({ sceneBreakOrnament: e.target.value })}
            />
          </div>

          {/* Running header */}
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={series.runningHeader}
              onChange={(e) => update({ runningHeader: e.target.checked })}
              className="rounded"
            />
            <span className="text-gray-700">Running header</span>
          </label>

          {/* Running footer */}
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={series.runningFooter}
              onChange={(e) => update({ runningFooter: e.target.checked })}
              className="rounded"
            />
            <span className="text-gray-700">Running footer</span>
          </label>
        </div>
      </details>

      {/* Books in series */}
      <div>
        <p className="text-sm font-medium text-gray-600 mb-1">
          Books ({seriesBooks.length})
        </p>
        {seriesBooks.length === 0 ? (
          <p className="text-xs text-gray-400 italic">No books in this series yet.</p>
        ) : (
          <div className="space-y-2">
            {seriesBooks.map((book) => (
              <BookRow key={book.id} book={book} series={series} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Main panel ────────────────────────────────────────────────────────────────

export default function SeriesPanel() {
  const state = useAppState();
  const dispatch = useAppDispatch();

  const [newSeriesName, setNewSeriesName] = useState('');

  function createSeries() {
    const name = newSeriesName.trim();
    if (!name) return;
    const newSeries: SeriesSettings = {
      id: uid(),
      name,
      theme: state.activeThemeId,
      dropCaps: false,
      bodyFont: 'Lora',
      headingFont: 'Playfair Display',
      sceneBreakOrnament: '***',
      runningHeader: true,
      runningFooter: false,
    };
    dispatch({ type: 'ADD_SERIES', payload: newSeries });
    setNewSeriesName('');
  }

  function addStandaloneBook() {
    const book: BookSettings = {
      id: uid(),
      title: 'Untitled book',
      seriesId: null,
      seriesPosition: null,
      themeOverride: null,
      dropCapsOverride: null,
      bodyFontOverride: null,
      headingFontOverride: null,
      sceneBreakOrnamentOverride: null,
    };
    dispatch({ type: 'ADD_BOOK', payload: book });
  }

  const standaloneBooks = state.books.filter((b) => b.seriesId === null);

  return (
    <div className="p-6 max-w-2xl mx-auto space-y-8">
      <h2 className="text-xl font-semibold text-gray-800">Series</h2>

      {/* Create a series */}
      <div className="space-y-2">
        <label className="block text-sm font-medium text-gray-700">Create a new series</label>
        <div className="flex gap-2">
          <input
            type="text"
            className="flex-1 border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
            placeholder="Series name"
            value={newSeriesName}
            onChange={(e) => setNewSeriesName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && createSeries()}
          />
          <button
            onClick={createSeries}
            disabled={!newSeriesName.trim()}
            className="px-4 py-2 text-sm rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white font-medium transition-colors"
          >
            Create series
          </button>
        </div>
      </div>

      {/* Existing series */}
      {state.series.length === 0 ? (
        <p className="text-sm text-gray-400 italic">No series yet.</p>
      ) : (
        <div className="space-y-6">
          {state.series.map((s) => (
            <SeriesCard
              key={s.id}
              series={s}
              books={state.books}
              themes={state.themes}
            />
          ))}
        </div>
      )}

      {/* Standalone books */}
      <div className="border-t pt-6 space-y-3">
        <h3 className="text-base font-semibold text-gray-700">
          Standalone books (not in a series)
        </h3>
        {standaloneBooks.length === 0 ? (
          <p className="text-sm text-gray-400 italic">No standalone books.</p>
        ) : (
          <ul className="space-y-1">
            {standaloneBooks.map((b) => (
              <li key={b.id} className="text-sm text-gray-700 py-1 px-3 rounded bg-gray-50 border">
                {b.title}
              </li>
            ))}
          </ul>
        )}
        <button
          onClick={addStandaloneBook}
          className="mt-2 px-4 py-2 text-sm rounded-lg border border-indigo-300 text-indigo-700 hover:bg-indigo-50 font-medium transition-colors"
        >
          + Add standalone book
        </button>
      </div>
    </div>
  );
}
