import React, { Suspense, useState } from 'react';
import { useAppState, useAppDispatch } from '../store';
import type { CustomField, FrontMatter, SharedFrontMatter } from '../types';
import { EMPTY_SHARED, activeSeries } from '../frontMatter';

const SeriesPanel = React.lazy(() => import('./SeriesPanel'));

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

const input =
  'w-full border border-black rounded-none bg-white p-4 text-[15px] text-black placeholder:text-[rgba(0,0,0,0.6)] focus:outline-2 focus:outline-offset-2 focus:outline-black focus:outline-solid';

const buttonWhite =
  'w-full border border-black bg-white p-4 text-[15px] font-bold text-black hover:opacity-70 disabled:opacity-40 focus:outline-2 focus:outline-offset-2 focus:outline-black focus:outline-solid';

const buttonBlack =
  'w-full border border-black bg-black p-4 text-[15px] font-bold text-white hover:opacity-70 disabled:opacity-40 focus:outline-2 focus:outline-offset-2 focus:outline-black focus:outline-solid';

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
      <span className="mb-1 block text-[15px] font-bold text-black">{label}</span>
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
    <div className="flex flex-col gap-3">
      <p className="text-[16px] font-bold text-black">Custom pages</p>
      {fields.length === 0 && (
        <p className="text-[15px] text-[rgba(0,0,0,0.6)]">e.g. Epigraph, Acknowledgements, Also by this author, Content note.</p>
      )}
      {fields.map((f) => (
        <div key={f.id} className="flex flex-col gap-2 border border-black bg-white p-4">
          <input className={input} placeholder="Page name (e.g. Epigraph)" value={f.label} onChange={(e) => update(f.id, { label: e.target.value })} />
          <button
            onClick={() => onChange(fields.filter((x) => x.id !== f.id))}
            className={buttonWhite}
            aria-label="Remove page"
          >
            Remove
          </button>
          <textarea className={input + ' resize-y'} rows={3} placeholder="Text" value={f.value} onChange={(e) => update(f.id, { value: e.target.value })} />
        </div>
      ))}
      <button
        onClick={() => onChange([...fields, { id: uid(), label: '', value: '' }])}
        className={buttonWhite}
      >
        Add custom page
      </button>
    </div>
  );
}

function Card({ title, subtitle, children }: { title: string; subtitle?: string | undefined; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-4 border border-black bg-white p-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-[18px] font-bold text-black">{title}</h2>
        {subtitle && <p className="text-[15px] text-[rgba(0,0,0,0.6)]">{subtitle}</p>}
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
    <button onClick={() => setStep(to)} className={buttonWhite}>
      {label}
    </button>
  );

  return (
    <div className="h-screen overflow-y-auto bg-white">
      <div className="mx-auto flex max-w-[480px] flex-col gap-6 p-4 text-[15px] text-black">
        <header className="flex flex-col gap-1">
          <p className="text-[28px] font-bold text-black">DovePress</p>
          {step === 'choose' && <p className="text-[15px] text-[rgba(0,0,0,0.6)]">What are you publishing?</p>}
        </header>

        {step === 'choose' && (
          <div className="flex flex-col gap-3">
            {(state.chapters.length > 0 || state.rawText.trim() || state.lastSaved > 0) && (
              <button
                onClick={() => dispatch({ type: 'SET_SETUP_DONE', payload: true })}
                className="flex w-full flex-col gap-2 border border-black bg-black p-4 text-left text-white hover:opacity-70 focus:outline-2 focus:outline-offset-2 focus:outline-black focus:outline-solid"
              >
                <p className="text-[15px] font-bold">Continue where you left off</p>
                <p className="truncate text-[16px] font-bold">{fm.title || 'Untitled'}</p>
                <span className="flex flex-col gap-1 text-[15px]">
                  <span>Series: {series ? series.name : 'Standalone'}</span>
                  {series && book?.seriesPosition ? <span>Book: {book.seriesPosition}</span> : null}
                  {state.chapters.length > 0 ? <span>Chapters: {state.chapters.length}</span> : null}
                </span>
              </button>
            )}
            {[
              { t: 'Standalone book', d: 'A single book with its own front matter.', on: chooseStandalone },
              { t: 'Book in a series', d: 'Share author details, copyright and styling across volumes.', on: () => setStep('pickSeries') },
            ].map((o) => (
              <button
                key={o.t}
                onClick={o.on}
                className="flex w-full flex-col gap-1 border border-black bg-white p-4 text-left hover:opacity-70 focus:outline-2 focus:outline-offset-2 focus:outline-black focus:outline-solid"
              >
                <p className="text-[16px] font-bold text-black">{o.t}</p>
                <p className="text-[15px] text-[rgba(0,0,0,0.6)]">{o.d}</p>
              </button>
            ))}
          </div>
        )}

        {step === 'pickSeries' && (
          <>
            {back('choose')}
            <Card title="Choose a series">
              {state.series.length > 0 && (
                <div className="flex flex-col gap-2">
                  {state.series.map((s) => (
                    <button
                      key={s.id}
                      onClick={() => joinSeries(s.id)}
                      className="flex w-full flex-col gap-1 border border-black bg-white p-4 text-left hover:opacity-70 focus:outline-2 focus:outline-offset-2 focus:outline-black focus:outline-solid"
                    >
                      <span className="text-[16px] font-bold text-black">{s.name}</span>
                      <span className="text-[15px] text-[rgba(0,0,0,0.6)]">
                        Books: {state.books.filter((b) => b.seriesId === s.id).length}
                      </span>
                    </button>
                  ))}
                </div>
              )}
              <div className="flex flex-col gap-2">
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
                  className={buttonBlack}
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
                <button onClick={() => setShowStyling((s) => !s)} className={buttonWhite}>
                  {showStyling ? 'Hide' : 'Show'} series styling & books
                </button>
                {showStyling && (
                  <div className="-mx-4 border-t border-black">
                    <Suspense fallback={<p className="p-4 text-[15px] text-[rgba(0,0,0,0.6)]">Loading…</p>}>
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
              className={buttonBlack}
            >
              Open workspace
            </button>
          </>
        )}
      </div>
    </div>
  );
}