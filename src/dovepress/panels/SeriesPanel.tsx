import { useState } from 'react';
import { useAppState, useAppDispatch } from '../store';
import type { SeriesSettings, BookSettings } from '../types';

// ── Space Dog chrome helpers ──────────────────────────────────────────────────

const FOCUS =
  'focus-visible:[outline:2px_solid_#000000] focus-visible:outline-offset-2';
const BTN =
  'w-full rounded-none border border-black px-4 py-3 text-[15px] font-bold hover:opacity-70 disabled:opacity-40 ' +
  FOCUS;
const BTN_ON = 'bg-black text-white';
const BTN_OFF = 'bg-white text-black';
const MUTED = 'text-[rgba(0,0,0,0.6)]';
const INPUT =
  'w-full rounded-none border border-black bg-white p-4 text-[15px] text-black placeholder:text-[rgba(0,0,0,0.6)] ' +
  FOCUS;
const CHECK = 'h-4 w-4 rounded-none accent-black ' + FOCUS;
const LABEL = 'mb-1 block text-[15px] font-bold text-black';
const SUMMARY =
  'cursor-pointer select-none text-[15px] font-bold text-black underline hover:opacity-70 ' + FOCUS;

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
    <div className="mt-2 rounded-none border border-black bg-white p-4 text-[15px] text-black">
      <div className="flex flex-col gap-3">
        <p>
          <strong>{settingLabel}</strong> is set in the series overall — do you want to override it
          for this book only?
        </p>
        <button onClick={onConfirm} className={BTN + ' ' + BTN_ON}>
          Yes (this book only)
        </button>
        <button onClick={onCancel} className={BTN + ' ' + BTN_OFF}>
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
    <div className="mt-2 rounded-none border border-black bg-white p-4">
      <div className="flex flex-col gap-2">
        <p className="text-[16px] font-bold text-black">{book.title}</p>
        <p className={'text-[15px] ' + MUTED}>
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

        <details>
          <summary className={SUMMARY}>Book-level overrides</summary>
          <div className="mt-3 flex flex-col gap-3">
            {/* Drop caps override */}
            <label className="flex items-center gap-2 text-[15px] text-black">
              <input
                type="checkbox"
                className={CHECK}
                checked={book.dropCapsOverride ?? series.dropCaps}
                onChange={(e) => requestOverride('dropCapsOverride', e.target.checked)}
              />
              <span>Drop caps</span>
              {book.dropCapsOverride !== null && (
                <span className={MUTED}>(overridden)</span>
              )}
            </label>

            {/* Body font override */}
            <div>
              <label className={LABEL}>Body font</label>
              <input
                type="text"
                className={INPUT}
                value={book.bodyFontOverride ?? series.bodyFont}
                onChange={(e) => requestOverride('bodyFontOverride', e.target.value)}
              />
              {book.bodyFontOverride !== null && (
                <span className={'text-[15px] ' + MUTED}>(overridden)</span>
              )}
            </div>

            {/* Heading font override */}
            <div>
              <label className={LABEL}>Heading font</label>
              <input
                type="text"
                className={INPUT}
                value={book.headingFontOverride ?? series.headingFont}
                onChange={(e) => requestOverride('headingFontOverride', e.target.value)}
              />
              {book.headingFontOverride !== null && (
                <span className={'text-[15px] ' + MUTED}>(overridden)</span>
              )}
            </div>

            {/* Scene-break ornament override */}
            <div>
              <label className={LABEL}>Scene-break ornament</label>
              <input
                type="text"
                className={INPUT}
                value={book.sceneBreakOrnamentOverride ?? series.sceneBreakOrnament}
                onChange={(e) => requestOverride('sceneBreakOrnamentOverride', e.target.value)}
              />
              {book.sceneBreakOrnamentOverride !== null && (
                <span className={'text-[15px] ' + MUTED}>(overridden)</span>
              )}
            </div>
          </div>
        </details>
      </div>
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
    <div className="rounded-none border border-black bg-white p-4">
      <div className="flex flex-col gap-4">
        {/* Series name heading */}
        <h3 className="text-[16px] font-bold text-black">{series.name}</h3>

        {/* Edit series settings */}
        <details open>
          <summary className={SUMMARY}>Edit series settings</summary>
          <div className="mt-3 flex flex-col gap-3">
            {/* Series name */}
            <div>
              <label className={LABEL}>Series name</label>
              <input
                type="text"
                className={INPUT}
                value={series.name}
                onChange={(e) => update({ name: e.target.value })}
              />
            </div>

            {/* Theme */}
            <div>
              <label className={LABEL}>Theme</label>
              <select
                className={INPUT}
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
            <label className="flex cursor-pointer items-center gap-2 text-[15px] text-black">
              <input
                type="checkbox"
                checked={series.dropCaps}
                onChange={(e) => update({ dropCaps: e.target.checked })}
                className={CHECK}
              />
              <span>Drop caps</span>
            </label>

            {/* Body font */}
            <div>
              <label className={LABEL}>Body font</label>
              <input
                type="text"
                className={INPUT}
                value={series.bodyFont}
                placeholder="e.g. Lora"
                onChange={(e) => update({ bodyFont: e.target.value })}
              />
            </div>

            {/* Heading font */}
            <div>
              <label className={LABEL}>Heading font</label>
              <input
                type="text"
                className={INPUT}
                value={series.headingFont}
                placeholder="e.g. Playfair Display"
                onChange={(e) => update({ headingFont: e.target.value })}
              />
            </div>

            {/* Scene-break ornament */}
            <div>
              <label className={LABEL}>Scene-break ornament</label>
              <input
                type="text"
                className={INPUT}
                value={series.sceneBreakOrnament}
                placeholder="e.g. *** or ❧"
                onChange={(e) => update({ sceneBreakOrnament: e.target.value })}
              />
            </div>

            {/* Running header */}
            <label className="flex cursor-pointer items-center gap-2 text-[15px] text-black">
              <input
                type="checkbox"
                checked={series.runningHeader}
                onChange={(e) => update({ runningHeader: e.target.checked })}
                className={CHECK}
              />
              <span>Running header</span>
            </label>

            {/* Running footer */}
            <label className="flex cursor-pointer items-center gap-2 text-[15px] text-black">
              <input
                type="checkbox"
                checked={series.runningFooter}
                onChange={(e) => update({ runningFooter: e.target.checked })}
                className={CHECK}
              />
              <span>Running footer</span>
            </label>
          </div>
        </details>

        {/* Books in series */}
        <div>
          <p className="mb-1 text-[18px] font-bold text-black">
            Books: {seriesBooks.length}
          </p>
          {seriesBooks.length === 0 ? (
            <p className={'text-[15px] ' + MUTED}>No books in this series yet.</p>
          ) : (
            <div className="flex flex-col gap-2">
              {seriesBooks.map((book) => (
                <BookRow key={book.id} book={book} series={series} />
              ))}
            </div>
          )}
        </div>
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
    <div className="mx-auto w-full max-w-[480px] bg-white p-4 text-black">
      <div className="flex flex-col gap-4">
        <h2 className="text-[28px] font-bold text-black">Series</h2>

        {/* Create a series */}
        <section className="rounded-none border border-black bg-white p-4">
          <div className="flex flex-col gap-2">
            <label className="block text-[18px] font-bold text-black">Create a new series</label>
            <input
              type="text"
              className={INPUT}
              placeholder="Series name"
              value={newSeriesName}
              onChange={(e) => setNewSeriesName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && createSeries()}
            />
            <button
              onClick={createSeries}
              disabled={!newSeriesName.trim()}
              className={BTN + ' ' + BTN_ON}
            >
              Create series
            </button>
          </div>
        </section>

        {/* Existing series */}
        {state.series.length === 0 ? (
          <p className={'text-[15px] ' + MUTED}>No series yet.</p>
        ) : (
          <div className="flex flex-col gap-4">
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
        <section className="border-t border-black pt-4">
          <div className="flex flex-col gap-3">
            <h3 className="text-[18px] font-bold text-black">
              Standalone books (not in a series)
            </h3>
            {standaloneBooks.length === 0 ? (
              <p className={'text-[15px] ' + MUTED}>No standalone books.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {standaloneBooks.map((b) => (
                  <li
                    key={b.id}
                    className="rounded-none border border-black bg-white p-4 text-[15px] text-black"
                  >
                    {b.title}
                  </li>
                ))}
              </ul>
            )}
            <button onClick={addStandaloneBook} className={BTN + ' ' + BTN_OFF}>
              + Add standalone book
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}