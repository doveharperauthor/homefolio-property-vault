import { useState } from 'react';
import { useAppState, useAppDispatch } from '../store';
import type { SeriesSettings, BookSettings } from '../types';

// ── Helper: generate a simple id ──────────────────────────────────────────────
function uid() {
  return Math.random().toString(36).slice(2, 10);
}

const input =
  'w-full border border-black rounded-none bg-white p-4 text-[15px] text-black placeholder:text-[rgba(0,0,0,0.6)] focus:outline-2 focus:outline-offset-2 focus:outline-black focus:outline-solid';

const focus =
  'focus:outline-2 focus:outline-offset-2 focus:outline-black focus:outline-solid';

const buttonWhite =
  'w-full border border-black bg-white p-4 text-[15px] font-bold text-black hover:opacity-70 disabled:opacity-40 ' +
  focus;

const buttonBlack =
  'w-full border border-black bg-black p-4 text-[15px] font-bold text-white hover:opacity-70 disabled:opacity-40 ' +
  focus;

const checkbox = 'h-5 w-5 shrink-0 rounded-none border border-black accent-black ' + focus;

// ── Override-warning dialog ───────────────────────────────────────────────────

interface OverrideWarningProps {
  settingLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}

function OverrideWarning({ settingLabel, onConfirm, onCancel }: OverrideWarningProps) {
  return (
    <div className="mt-2 flex flex-col gap-2 border border-black bg-white p-4 text-[15px] text-black">
      <p>
        <strong>{settingLabel}</strong> is set in the series overall — do you want to override it
        for this book only?
      </p>
      <div className="flex flex-col gap-2">
        <button onClick={onConfirm} className={buttonBlack}>
          Yes (this book only)
        </button>
        <button onClick={onCancel} className={buttonWhite}>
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
    <div className="flex flex-col gap-2 border border-black bg-white p-4">
      <p className="text-[16px] font-bold text-black">{book.title}</p>
      <p className="text-[15px] text-[rgba(0,0,0,0.6)]">
        Position: {book.seriesPosition ?? '—'}
      </p>

      {/* Show the pending override warning */}
      {pendingField && (
        <OverrideWarning
          settingLabel={fieldLabels[pendingField] ?? pendingField}
          onConfirm={confirmOverride}
          onCancel={cancelOverride}
        />
      )}

      <details className="text-[15px]">
        <summary className="cursor-pointer select-none text-[15px] font-bold text-black hover:opacity-70">
          Book-level overrides
        </summary>
        <div className="mt-2 flex flex-col gap-3">
          {/* Drop caps override */}
          <label className="flex items-center gap-3">
            <input
              type="checkbox"
              className={checkbox}
              checked={book.dropCapsOverride ?? series.dropCaps}
              onChange={(e) => requestOverride('dropCapsOverride', e.target.checked)}
            />
            <span className="text-[15px] text-black">Drop caps</span>
            {book.dropCapsOverride !== null && (
              <span className="text-[15px] text-[rgba(0,0,0,0.6)]">(overridden)</span>
            )}
          </label>

          {/* Body font override */}
          <div className="flex flex-col gap-1">
            <label className="block text-[15px] font-bold text-black">Body font</label>
            <input
              type="text"
              className={input}
              value={book.bodyFontOverride ?? series.bodyFont}
              onChange={(e) => requestOverride('bodyFontOverride', e.target.value)}
            />
            {book.bodyFontOverride !== null && (
              <span className="text-[15px] text-[rgba(0,0,0,0.6)]">(overridden)</span>
            )}
          </div>

          {/* Heading font override */}
          <div className="flex flex-col gap-1">
            <label className="block text-[15px] font-bold text-black">Heading font</label>
            <input
              type="text"
              className={input}
              value={book.headingFontOverride ?? series.headingFont}
              onChange={(e) => requestOverride('headingFontOverride', e.target.value)}
            />
            {book.headingFontOverride !== null && (
              <span className="text-[15px] text-[rgba(0,0,0,0.6)]">(overridden)</span>
            )}
          </div>

          {/* Scene-break ornament override */}
          <div className="flex flex-col gap-1">
            <label className="block text-[15px] font-bold text-black">Scene-break ornament</label>
            <input
              type="text"
              className={input}
              value={book.sceneBreakOrnamentOverride ?? series.sceneBreakOrnament}
              onChange={(e) => requestOverride('sceneBreakOrnamentOverride', e.target.value)}
            />
            {book.sceneBreakOrnamentOverride !== null && (
              <span className="text-[15px] text-[rgba(0,0,0,0.6)]">(overridden)</span>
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
    <div className="flex flex-col gap-4 border border-black bg-white p-4">
      {/* Series name heading */}
      <h3 className="text-[16px] font-bold text-black">{series.name}</h3>

      {/* Edit series settings */}
      <details open>
        <summary className="cursor-pointer select-none text-[15px] font-bold text-black hover:opacity-70">
          Edit series settings
        </summary>
        <div className="mt-3 flex flex-col gap-3 text-[15px]">
          {/* Series name */}
          <div className="flex flex-col gap-1">
            <label className="block text-[15px] font-bold text-black">Series name</label>
            <input
              type="text"
              className={input}
              value={series.name}
              onChange={(e) => update({ name: e.target.value })}
            />
          </div>

          {/* Theme */}
          <div className="flex flex-col gap-1">
            <label className="block text-[15px] font-bold text-black">Theme</label>
            <select
              className={input}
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
          <label className="flex cursor-pointer items-center gap-3">
            <input
              type="checkbox"
              checked={series.dropCaps}
              onChange={(e) => update({ dropCaps: e.target.checked })}
              className={checkbox}
            />
            <span className="text-[15px] text-black">Drop caps</span>
          </label>

          {/* Body font */}
          <div className="flex flex-col gap-1">
            <label className="block text-[15px] font-bold text-black">Body font</label>
            <input
              type="text"
              className={input}
              value={series.bodyFont}
              placeholder="e.g. Lora"
              onChange={(e) => update({ bodyFont: e.target.value })}
            />
          </div>

          {/* Heading font */}
          <div className="flex flex-col gap-1">
            <label className="block text-[15px] font-bold text-black">Heading font</label>
            <input
              type="text"
              className={input}
              value={series.headingFont}
              placeholder="e.g. Playfair Display"
              onChange={(e) => update({ headingFont: e.target.value })}
            />
          </div>

          {/* Scene-break ornament */}
          <div className="flex flex-col gap-1">
            <label className="block text-[15px] font-bold text-black">Scene-break ornament</label>
            <input
              type="text"
              className={input}
              value={series.sceneBreakOrnament}
              placeholder="e.g. ***"
              onChange={(e) => update({ sceneBreakOrnament: e.target.value })}
            />
          </div>

          {/* Running header */}
          <label className="flex cursor-pointer items-center gap-3">
            <input
              type="checkbox"
              checked={series.runningHeader}
              onChange={(e) => update({ runningHeader: e.target.checked })}
              className={checkbox}
            />
            <span className="text-[15px] text-black">Running header</span>
          </label>

          {/* Running footer */}
          <label className="flex cursor-pointer items-center gap-3">
            <input
              type="checkbox"
              checked={series.runningFooter}
              onChange={(e) => update({ runningFooter: e.target.checked })}
              className={checkbox}
            />
            <span className="text-[15px] text-black">Running footer</span>
          </label>
        </div>
      </details>

      {/* Books in series */}
      <div className="flex flex-col gap-2">
        <p className="text-[15px] font-bold text-black">
          Books: {seriesBooks.length}
        </p>
        {seriesBooks.length === 0 ? (
          <p className="text-[15px] text-[rgba(0,0,0,0.6)]">No books in this series yet.</p>
        ) : (
          <div className="flex flex-col gap-2">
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
    <div className="mx-auto flex max-w-[480px] flex-col gap-6 p-4 text-[15px] text-black">
      <h2 className="text-[28px] font-bold text-black">Series</h2>

      {/* Create a series */}
      <section className="flex flex-col gap-2 border border-black bg-white p-4">
        <label className="block text-[18px] font-bold text-black">Create a new series</label>
        <input
          type="text"
          className={input}
          placeholder="Series name"
          value={newSeriesName}
          onChange={(e) => setNewSeriesName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && createSeries()}
        />
        <button
          onClick={createSeries}
          disabled={!newSeriesName.trim()}
          className={buttonBlack}
        >
          Create series
        </button>
      </section>

      {/* Existing series */}
      {state.series.length === 0 ? (
        <p className="text-[15px] text-[rgba(0,0,0,0.6)]">No series yet.</p>
      ) : (
        <div className="flex flex-col gap-6">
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
      <section className="flex flex-col gap-3 border-t border-black pt-6">
        <h3 className="text-[18px] font-bold text-black">
          Standalone books (not in a series)
        </h3>
        {standaloneBooks.length === 0 ? (
          <p className="text-[15px] text-[rgba(0,0,0,0.6)]">No standalone books.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {standaloneBooks.map((b) => (
              <li key={b.id} className="border border-black bg-white p-4 text-[15px] text-black">
                {b.title}
              </li>
            ))}
          </ul>
        )}
        <button onClick={addStandaloneBook} className={buttonWhite}>
          Add standalone book
        </button>
      </section>
    </div>
  );
}