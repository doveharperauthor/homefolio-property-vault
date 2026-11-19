import React, { Suspense, useState } from 'react';
import { useAppState, useAppDispatch } from '../store';
import type { CustomField, FrontMatter, SharedFrontMatter } from '../types';
import { EMPTY_SHARED, activeSeries } from '../frontMatter';

const SeriesPanel = React.lazy(() => import('./SeriesPanel'));

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

const FOCUS =
  'focus-visible:[outline:2px_solid_#000000] focus-visible:outline-offset-2';
const BTN =
  'w-full rounded-none border border-black px-4 py-3 text-[15px] font-bold hover:opacity-70 disabled:opacity-40 ' +
  FOCUS;
const BTN_ON = 'bg-black text-white';
const BTN_OFF = 'bg-white text-black';
const MUTED = 'text-[rgba(0,0,0,0.6)]';

const input =
  'w-full rounded-none border border-black bg-white p-4 text-[15px] text-black placeholder:text-[rgba(0,0,0,0.6)] ' +
  FOCUS;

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
      <p className="text-[18px] font-bold text-black">Custom pages</p>
      {fields.length === 0 && (
        <p className={'text-[15px] ' + MUTED}>e.g. Epigraph, Acknowledgements, Also by this author, Content note.</p>
      )}
      {fields.map((f) => (
        <div key={f.id} className="rounded-none border border-black bg-white p-4">
          <div className="flex flex-col gap-2">
            <input className={input} placeholder="Page name (e.g. Epigraph)" value={f.label} onChange={(e) => update(f.id, { label: e.target.value })} />
            <button
              onClick={() => onChange(fields.filter((x) => x.id !== f.id))}
              className={BTN + ' ' + BTN_OFF}
              aria-label="Remove page"
            >
              Remove
            </button>
            <textarea className={input + ' resize-y'} rows={3} placeholder="Text" value={f.value} onChange={(e) => update(f.id, { value: e.target.value })} />
          </div>
        </div>
      ))}
      <button
        onClick={() => onChange([...fields, { id: uid(), label: '', value: '' }])}
        className={BTN + ' ' + BTN_OFF}
      >
        + Add custom page
      </button>
    </div>
  );
}

function Card({ title, subtitle, children }: { title: string; subtitle?: string | undefined; children: React.ReactNode }) {
  return (
    <section className="rounded-none border border-black bg-white p-4">
      <div className="flex flex-col gap-4">
        <div>
          <h2 className="text-[16px] font-bold text-black">{title}</h2>
          {subtitle && <p className={'mt-1 text-[15px] ' + MUTED}>{subtitle}</p>}
        </div>
        {children}
      </div>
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
    <button
      onClick={() => setStep(to)}
      className={'text-[15px] font-bold text-black underline hover:opacity-70 ' + FOCUS}
    >
      ← {label}
    </button>
  );

  return (
    <div className="h-screen overflow-y-auto bg-white">
      <div className="mx-auto w-full max-w-[480px] p-4 text-black">
        <div className="flex flex-col gap-4">
          <header className="flex flex-col gap-1">
            <p className="text-[28px] font-bold text-black">DovePress</p>
            {step === 'choose' && <p className={'text-[15px] ' + MUTED}>What are you publishing?</p>}
          </header>

          {step === 'choose' && (
            <div className="flex flex-col gap-3">
              {(state.chapters.length > 0 || state.rawText.trim() || state.lastSaved > 0) && (
                <button
                  onClick={() => dispatch({ type: 'SET_SETUP_DONE', payload: true })}
                  className={
                    'w-full rounded-none border border-black bg-black p-4 text-left text-white hover:opacity-70 ' +
                    FOCUS
                  }
                >
                  <p className="text-[15px] font-bold uppercase">Continue where you left off</p>
                  <p className="mt-1 truncate text-[16px] font-bold">{fm.title || 'Untitled'}</p>
                  <div className="mt-1 text-[15px]">
                    <p>{series ? 'Series: ' + series.name : 'Type: Standalone'}</p>
                    {series && book?.seriesPosition ? <p>Book: {book.seriesPosition}</p> : null}
                    {state.chapters.length > 0 ? <p>Chapters: {state.chapters.length}</p> : null}
                  </div>
                </button>
              )}
              {[
                { t: 'Standalone book', d: 'A single book with its own front matter.', on: chooseStandalone },
                { t: 'Book in a series', d: 'Share author details, copyright and styling across volumes.', on: () => setStep('pickSeries') },
              ].map((o) => (
                <button
                  key={o.t}
                  onClick={o.on}
                  className={
                    'w-full rounded-none border border-black bg-white p-4 text-left text-black hover:opacity-70 ' +
                    FOCUS
                  }
                >
                  <p className="text-[16px] font-bold text-black">{o.t}</p>
                  <p className={'mt-1 text-[15px] ' + MUTED}>{o.d}</p>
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
                        className={BTN + ' ' + BTN_OFF + ' text-left'}
                      >
                        {s.name}
                        <span className="block text-[15px] font-bold">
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
                    className={BTN + ' ' + BTN_ON}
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
                  <button
                    onClick={() => setShowStyling((s) => !s)}
                    className={'text-[15px] font-bold text-black underline hover:opacity-70 ' + FOCUS}
                  >
                    {showStyling ? 'Hide' : 'Show'} series styling & books
                  </button>
                  {showStyling && (
                    <div className="-mx-4 border-t border-black">
                      <Suspense fallback={<p className={'p-4 text-[15px] ' + MUTED}>Loading…</p>}>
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
                className={BTN + ' ' + BTN_ON}
              >
                Open workspace →
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}