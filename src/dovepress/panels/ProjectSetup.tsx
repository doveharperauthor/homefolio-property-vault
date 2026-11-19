import React, { Suspense, useState } from 'react';
import { useAppState, useAppDispatch } from '../store';
import type { CustomField, FrontMatter, SharedFrontMatter } from '../types';
import { EMPTY_SHARED, activeSeries } from '../frontMatter';

const SeriesPanel = React.lazy(() => import('./SeriesPanel'));

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

const input =
  'w-full border border-stone-300 rounded-md px-3 py-2 text-sm text-stone-900 bg-white focus:outline-hidden focus:ring-2 focus:ring-stone-400';

function Field({
  label,
  value,
  onChange,
  multiline,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  multiline?: boolean | undefined;
  hint?: string | undefined;
}) {
  return (
    <label className="block">
      <span className="block text-xs font-medium text-stone-600 mb-1">{label}</span>
      {multiline ? (
        <textarea className={input + ' resize-y'} rows={3} value={value} placeholder={hint} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input className={input} value={value} placeholder={hint} onChange={(e) => onChange(e.target.value)} />
      )}
    </label>
  );
}

function CustomFields({ fields, onChange }: { fields: CustomField[]; onChange: (f: CustomField[]) => void }) {
  const update = (id: string, patch: Partial<CustomField>) =>
    onChange(fields.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  return (
    <div className="space-y-3">
      <p className="text-xs font-medium text-stone-600">Custom pages</p>
      {fields.length === 0 && (
        <p className="text-xs text-stone-400">e.g. Epigraph, Acknowledgements, Also by this author, Content note.</p>
      )}
      {fields.map((f) => (
        <div key={f.id} className="rounded-md border border-stone-200 bg-stone-50 p-3 space-y-2">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
            <input className={input} placeholder="Page name (e.g. Epigraph)" value={f.label} onChange={(e) => update(f.id, { label: e.target.value })} />
            <button
              onClick={() => onChange(fields.filter((x) => x.id !== f.id))}
              className="shrink-0 px-3 text-sm text-stone-500 hover:text-red-600"
              aria-label="Remove page"
            >
              Remove
            </button>
          </div>
          <textarea className={input + ' resize-y'} rows={3} placeholder="Text" value={f.value} onChange={(e) => update(f.id, { value: e.target.value })} />
        </div>
      ))}
      <button
        onClick={() => onChange([...fields, { id: uid(), label: '', value: '' }])}
        className="w-full rounded-md border border-dashed border-stone-400 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
      >
        + Add custom page
      </button>
    </div>
  );
}

function Card({ title, subtitle, children }: { title: string; subtitle?: string | undefined; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-stone-200 bg-white p-5 shadow-xs space-y-4">
      <div>
        <h2 className="text-base font-semibold text-stone-900">{title}</h2>
        {subtitle && <p className="text-xs text-stone-500 mt-0.5">{subtitle}</p>}
      </div>
      {children}
    </section>
  );
}

export default function ProjectSetup() {
  const state = useAppState();
  const dispatch = useAppDispatch();
  const book = state.books.find((b) => b.id === state.activeBookId) ?? state.books[0];
  const series = activeSeries(state);
  const [step, setStep] = useState<'choose' | 'pickSeries' | 'details'>(book && state.setupDone === false ? 'details' : 'choose');
  const [newSeries, setNewSeries] = useState('');
  const [showStyling, setShowStyling] = useState(false);

  const fm = state.frontMatter;
  const setFm = (patch: Partial<FrontMatter>) => {
    dispatch({ type: 'SET_FRONT_MATTER', payload: patch });
    if (patch.title !== undefined && book) dispatch({ type: 'UPDATE_BOOK', payload: { id: book.id, title: patch.title } });
  };
  const shared = series?.frontMatter ?? EMPTY_SHARED;
  const setShared = (patch: Partial<SharedFrontMatter>) =>
    series && dispatch({ type: 'UPDATE_SERIES', payload: { id: series.id, frontMatter: { ...shared, ...patch } } });

  function chooseStandalone() {
    if (book) dispatch({ type: 'UPDATE_BOOK', payload: { id: book.id, seriesId: null, seriesPosition: null } });
    setStep('details');
  }
  function joinSeries(id: string) {
    if (!book) return;
    const count = state.books.filter((b) => b.seriesId === id && b.id !== book.id).length;
    dispatch({ type: 'UPDATE_BOOK', payload: { id: book.id, seriesId: id, seriesPosition: count + 1 } });
    setStep('details');
  }
  function createSeries() {
    const name = newSeries.trim();
    if (!name) return;
    const id = uid();
    const theme = state.themes.find((t) => t.id === state.activeThemeId) ?? state.themes[0];
    dispatch({
      type: 'ADD_SERIES',
      payload: {
        id,
        name,
        theme: state.activeThemeId,
        dropCaps: theme?.dropCaps ?? false,
        bodyFont: theme?.bodyFont ?? '',
        headingFont: theme?.headingFont ?? '',
        sceneBreakOrnament: theme?.sceneBreakOrnament ?? '***',
        runningHeader: theme?.runningHeader ?? false,
        runningFooter: theme?.runningFooter ?? false,
        frontMatter: { ...EMPTY_SHARED, author: fm.author, penName: fm.penName },
      },
    });
    setNewSeries('');
    joinSeries(id);
  }

  const back = (to: typeof step, label = 'Back') => (
    <button onClick={() => setStep(to)} className="text-sm text-stone-500 hover:text-stone-900">
      ← {label}
    </button>
  );

  return (
    <div className="h-screen overflow-y-auto bg-stone-100">
      <div className="mx-auto max-w-xl px-4 py-8 space-y-5">
        <header className="text-center space-y-1">
          <p className="font-serif text-2xl font-semibold text-stone-900">DovePress</p>
          {step === 'choose' && <p className="text-sm text-stone-500">What are you publishing?</p>}
        </header>

        {step === 'choose' && (
          <div className="grid gap-3">
            {(state.chapters.length > 0 || state.rawText.trim() || state.lastSaved > 0) && (
              <button
                onClick={() => dispatch({ type: 'SET_SETUP_DONE', payload: true })}
                className="text-left rounded-xl bg-stone-900 p-5 text-white hover:bg-stone-800 transition-colors"
              >
                <p className="text-xs uppercase tracking-wide text-stone-400">Continue where you left off</p>
                <p className="font-serif text-lg font-semibold mt-1 truncate">{fm.title || 'Untitled'}</p>
                <p className="text-sm text-stone-300 mt-0.5">
                  {series ? series.name + (book?.seriesPosition ? ` · Book ${book.seriesPosition}` : '') : 'Standalone'}
                  {state.chapters.length > 0 ? ` · ${state.chapters.length} chapters` : ''}
                </p>
              </button>
            )}
            {[
              { t: 'Standalone book', d: 'A single book with its own front matter.', on: chooseStandalone },
              { t: 'Book in a series', d: 'Share author details, copyright and styling across volumes.', on: () => setStep('pickSeries') },
            ].map((o) => (
              <button
                key={o.t}
                onClick={o.on}
                className="text-left rounded-xl border-2 border-stone-200 bg-white p-5 hover:border-stone-800 transition-colors"
              >
                <p className="font-serif text-lg font-semibold text-stone-900">{o.t}</p>
                <p className="text-sm text-stone-500 mt-1">{o.d}</p>
              </button>
            ))}
          </div>
        )}

        {step === 'pickSeries' && (
          <>
            {back('choose')}
            <Card title="Choose a series">
              {state.series.length > 0 && (
                <div className="grid gap-2">
                  {state.series.map((s) => (
                    <button
                      key={s.id}
                      onClick={() => joinSeries(s.id)}
                      className="text-left rounded-md border border-stone-300 px-4 py-3 text-sm font-medium text-stone-900 hover:border-stone-800"
                    >
                      {s.name}
                      <span className="block text-xs font-normal text-stone-500">
                        {state.books.filter((b) => b.seriesId === s.id).length} book(s)
                      </span>
                    </button>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                <input
                  className={input}
                  placeholder="New series name"
                  value={newSeries}
                  onChange={(e) => setNewSeries(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && createSeries()}
                />
                <button
                  onClick={createSeries}
                  disabled={!newSeries.trim()}
                  className="shrink-0 rounded-md bg-stone-900 px-4 text-sm font-medium text-white disabled:opacity-40"
                >
                  Create
                </button>
              </div>
            </Card>
          </>
        )}

        {step === 'details' && (
          <>
            {back(series ? 'pickSeries' : 'choose', series ? 'Change series' : 'Change type')}
            {series && (
              <Card title={`${series.name} — series front matter`} subtitle="Used by every book in this series unless a book fills in its own.">
                <Field label="Author name" value={shared.author} onChange={(v) => setShared({ author: v })} />
                <Field label="Pen name" value={shared.penName} onChange={(v) => setShared({ penName: v })} />
                <Field label="Copyright page" multiline value={shared.copyrightText} onChange={(v) => setShared({ copyrightText: v })} />
                <Field label="About the author" multiline value={shared.aboutAuthor} onChange={(v) => setShared({ aboutAuthor: v })} />
                <CustomFields fields={shared.customFields} onChange={(f) => setShared({ customFields: f })} />
                <button onClick={() => setShowStyling((s) => !s)} className="text-sm font-medium text-stone-700 underline underline-offset-4">
                  {showStyling ? 'Hide' : 'Show'} series styling & books
                </button>
                {showStyling && (
                  <div className="-mx-5 border-t border-stone-200">
                    <Suspense fallback={<p className="p-4 text-sm text-stone-400">Loading…</p>}>
                      <SeriesPanel />
                    </Suspense>
                  </div>
                )}
              </Card>
            )}
            <Card
              title={series ? `This book${book?.seriesPosition ? ` (Book ${book.seriesPosition})` : ''}` : 'Book front matter'}
              subtitle={series ? 'Leave a field empty to use the series value.' : undefined}
            >
              <Field label="Title" value={fm.title} onChange={(v) => setFm({ title: v })} />
              <Field label="Author name" value={fm.author} hint={series ? shared.author : undefined} onChange={(v) => setFm({ author: v })} />
              <Field label="Pen name" value={fm.penName} hint={series ? shared.penName : undefined} onChange={(v) => setFm({ penName: v })} />
              <Field label="Dedication" multiline value={fm.dedication} onChange={(v) => setFm({ dedication: v })} />
              <Field label="Copyright page" multiline value={fm.copyrightText} hint={series ? 'Uses series copyright' : undefined} onChange={(v) => setFm({ copyrightText: v })} />
              <Field label="About the author" multiline value={fm.aboutAuthor} hint={series ? 'Uses series version' : undefined} onChange={(v) => setFm({ aboutAuthor: v })} />
              <CustomFields fields={fm.customFields ?? []} onChange={(f) => setFm({ customFields: f })} />
            </Card>
            <button
              onClick={() => dispatch({ type: 'SET_SETUP_DONE', payload: true })}
              className="w-full rounded-xl bg-stone-900 py-3 text-base font-semibold text-white hover:bg-stone-800"
            >
              Open workspace →
            </button>
          </>
        )}
      </div>
    </div>
  );
}
