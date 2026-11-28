import React, { Suspense, useEffect, useRef, useState } from 'react';
import { hapticSuccess } from '../haptics';
import { FontManager } from '../components/FontManager';
import { toast } from 'sonner';
import { useAppState, useAppDispatch } from '../store';
import { exportProjectBackup, parseProjectBackup, parseProjectBackupFile, restoreCustomFontsFromBackup, restoreImagesFromBackup } from '../backup';
import { useHistory } from '../historyStore';
import { logger } from '../logger';
import { getImageUrl, listUnreferencedImages, pruneUnreferencedImages } from '../imageStorage';
import { formatBytes } from '../imageOptimizer';
import type { CustomField, FrontMatter, ImageMetadata, SharedFrontMatter } from '../types';
import { CHAPTERS_MARKER, EMPTY_SHARED, activeSeries, createAlsoByAuthorPage, createNewsletterPage, createReviewPromptPage, effectiveFrontMatter, matterPages, resolveOrder } from '../frontMatter';

/**
 * Single-file .dovepress backup controls (separate from the .zip project backup).
 * Restore errors live in local state only — never in AppState.
 */
import { ERR_BACKUP_CORRUPT, toAppError, type AppError } from '../errors';
import { ErrorDialog } from '../components/ErrorDialog';
function PruneThumbnail({ imageId }: { imageId: string }): React.ReactElement {
  const [url, setUrl] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void getImageUrl(imageId).then((resolved) => {
      if (cancelled) return;
      if (resolved === null) {
        logger.warn('STORAGE', 'Unreferenced image has no blob', { id: imageId });
      }
      setUrl(resolved);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [imageId]);
  if (!loaded || url === null) {
    return (
      <div className="w-[40px] h-[40px] shrink-0 border border-black/20 dark:border-white/20 flex items-center justify-center text-[10px] text-[rgba(0,0,0,0.5)] dark:text-[rgba(255,255,255,0.5)]">
        No preview
      </div>
    );
  }
  return (
    <img
      src={url}
      alt=""
      className="w-[40px] h-[40px] shrink-0 border border-black/20 dark:border-white/20 object-contain"
    />
  );
}

export function BackupLibraryControls() {
  const state = useAppState();
  const dispatch = useAppDispatch();
  const { past, future, restoreHistory } = useHistory();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [restoreError, setRestoreError] = useState<AppError | null>(null);
  const [pruneConfirm, setPruneConfirm] = useState<{ metadata: ImageMetadata[]; bytes: number } | null>(null);
  const [pruneBusy, setPruneBusy] = useState(false);

  // Two-step delete: first count what would go, then delete only on confirm.
  // A storage-list failure shows an error instead of silently doing nothing.
  const handlePrunePreview = (): void => {
    if (pruneBusy) return;
    setPruneBusy(true);
    const historyStates = [...past, ...future].map((e) => e.state);
    void listUnreferencedImages(state, historyStates)
      .then((preview) => {
        setPruneBusy(false);
        if (preview.metadata.length === 0) {
          toast('No unused images to delete');
        } else {
          setPruneConfirm({ metadata: preview.metadata, bytes: preview.bytes });
        }
      })
      .catch((err) => {
        setPruneBusy(false);
        setRestoreError(toAppError(err, 'STORAGE'));
      });
  };

  const handlePruneConfirm = (): void => {
    if (pruneBusy || pruneConfirm === null) return;
    setPruneBusy(true);
    const previewedIds = pruneConfirm.metadata.map((meta) => meta.id);
    const historyStates = [...past, ...future].map((e) => e.state);
    void listUnreferencedImages(state, historyStates)
      .then((fresh) => {
        const stillUnreferenced = new Set(fresh.metadata.map((meta) => meta.id));
        const idsToDelete = previewedIds.filter((id) => stillUnreferenced.has(id));
        return pruneUnreferencedImages(state, historyStates, idsToDelete);
      })
      .then((result) => {
        setPruneBusy(false);
        setPruneConfirm(null);
        if (result.deleted === 0) {
          toast('No unused images to delete');
        } else {
          toast(
            'Deleted ' +
              result.deleted +
              ' unused images (' +
              formatBytes(result.bytesFreed) +
              ' freed)',
          );
        }
      })
      .catch((err) => {
        setPruneBusy(false);
        setPruneConfirm(null);
        setRestoreError(toAppError(err, 'STORAGE'));
      });
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const inputEl = e.currentTarget;
    const file = inputEl.files?.[0];
    if (!file) {
      inputEl.value = '';
      return;
    }
    try {
      const text = await file.text();
      const restored = parseProjectBackup(text);
      void hapticSuccess();
      dispatch({ type: 'RESTORE_BACKUP', payload: restored });
      // Fonts, images, and history are three independent bonuses: a failure in
      // one must not skip the others — each gets its own try/catch.
      let envelope: ReturnType<typeof parseProjectBackupFile> | null = null;
      try {
        envelope = parseProjectBackupFile(text);
      } catch (envelopeErr) {
        logger.warn(
          'BACKUP',
          'Library restored, but fonts/images/history could not be read from the backup: ' +
            (envelopeErr instanceof Error ? envelopeErr.message : String(envelopeErr)),
        );
      }
      let imagesSkipped = 0;
      if (envelope) {
        try {
          if (envelope.customFonts?.length) {
            await restoreCustomFontsFromBackup(envelope.customFonts);
            dispatch({ type: 'REFRESH_CUSTOM_FONTS' });
          }
        } catch (fontErr) {
          logger.warn(
            'BACKUP',
            'Library restored, but its custom fonts could not be re-imported: ' +
              (fontErr instanceof Error ? fontErr.message : String(fontErr)) +
              '. Re-import those fonts in the Fonts panel.',
          );
        }
        try {
          if (envelope.images?.length) {
            const result = await restoreImagesFromBackup(envelope.images);
            imagesSkipped = result.skipped;
          }
        } catch (imageErr) {
          logger.warn(
            'BACKUP',
            'Library restored, but its images could not be re-imported: ' +
              (imageErr instanceof Error ? imageErr.message : String(imageErr)),
          );
        }
        try {
          if (envelope.history?.length) {
            restoreHistory(envelope.history);
          }
        } catch (historyErr) {
          logger.warn(
            'BACKUP',
            'Library restored, but its undo history could not be read: ' +
              (historyErr instanceof Error ? historyErr.message : String(historyErr)) +
              '. Undo starts empty.',
          );
        }
      }
      toast.success(
        imagesSkipped > 0
          ? `Library successfully restored. ${imagesSkipped} image${imagesSkipped === 1 ? '' : 's'} could not be restored.`
          : 'Library successfully restored.',
      );
    } catch (err) {
      setRestoreError(
        err instanceof SyntaxError
          ? ERR_BACKUP_CORRUPT('File is not valid JSON: ' + err.message)
          : toAppError(err, 'BACKUP'),
      );
    } finally {
      inputEl.value = '';
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        className={buttonWhite}
        onClick={() => {
          void exportProjectBackup(state, past).then((result) => {
            if (result.warnings.length > 0) {
              toast.warning('Backup downloaded, but some images were left out', {
                description: result.warnings.join(' '),
              });
            }
          });
        }}
      >
        Backup Library (.dovepress)
      </button>
      <button
        type="button"
        className={buttonWhite}
        onClick={() => fileRef.current?.click()}
      >
        Restore from Backup
      </button>
      <button
        type="button"
        className={buttonWhite}
        disabled={pruneBusy}
        onClick={handlePrunePreview}
      >
        Delete unused images
      </button>
      {pruneConfirm !== null && (
        <div className="border border-black bg-white p-4 text-[15px] text-black dark:border-white dark:bg-black dark:text-white">
          <p>
            Delete {pruneConfirm.metadata.length} unused image{pruneConfirm.metadata.length === 1 ? '' : 's'} (
            {formatBytes(pruneConfirm.bytes)} freed)? This cannot be undone.
          </p>
          <p className="mt-1 text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
            These images are not used anywhere — not in any chapter, the cover, a theme, or a custom page.
          </p>
          <div className="mt-3 max-h-[50vh] overflow-y-auto flex flex-col gap-2">
            {pruneConfirm.metadata.map((image) => {
              const added = new Date(image.addedAt);
              const addedValid = !Number.isNaN(added.getTime());
              return (
                <div key={image.id} className="flex items-center gap-2 border border-black/10 dark:border-white/10 p-2">
                  <PruneThumbnail imageId={image.id} />
                  <div className="min-w-0 flex flex-col gap-0.5">
                    <span className="truncate font-bold">{image.fileName || 'Untitled image'}</span>
                    <span className="text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
                      {image.width && image.height ? `${image.width}×${image.height}px · ` : ''}
                      {formatBytes(image.byteLength)}
                      {addedValid ? ` · ${added.toLocaleDateString()}` : ''}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              className={buttonBlack}
              disabled={pruneBusy}
              onClick={handlePruneConfirm}
            >
              Delete {pruneConfirm.metadata.length} image{pruneConfirm.metadata.length === 1 ? '' : 's'}
            </button>
            <button
              type="button"
              className={buttonWhite}
              disabled={pruneBusy}
              onClick={() => setPruneConfirm(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      <input
        ref={fileRef}
        type="file"
        accept=".dovepress,.json"
        className="hidden"
        onChange={handleRestoreFile}
      />
      {restoreError !== null && (
        <ErrorDialog error={restoreError} onClose={() => setRestoreError(null)} />
      )}
    </div>
  );
}

const SeriesPanel = React.lazy(() => import('./SeriesPanel'));

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

const input =
  'w-full border border-black dark:border-white rounded-none bg-white dark:bg-black p-4 text-[15px] text-black dark:text-white placeholder:text-[rgba(0,0,0,0.6)] dark:placeholder:text-[rgba(255,255,255,0.6)] focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white';

const buttonWhite =
  'w-full border border-black dark:border-white bg-white dark:bg-black p-4 text-[15px] font-bold text-black dark:text-white hover:opacity-70 disabled:opacity-40 focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white';

const buttonBlack =
  'w-full border border-black dark:border-white bg-black dark:bg-white p-4 text-[15px] font-bold text-white dark:text-black hover:opacity-70 disabled:opacity-40 focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white';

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
      <span className="mb-1 block text-[15px] font-bold text-black dark:text-white">{label}</span>
      {multiline ? (
        <textarea className={input + ' resize-y'} rows={3} value={value} placeholder={hint} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input className={input} value={value} placeholder={hint} onChange={(e) => onChange(e.target.value)} />
      )}
    </label>
  );
}

function CustomFields({
  fields: all,
  onChange,
  placement,
  onTogglePlacement,
}: {
  fields: CustomField[];
  onChange: (f: CustomField[]) => void;
  placement: 'front' | 'back';
  onTogglePlacement?: (f: CustomField) => void;
}) {
  const fields = all.filter((f) => (f.placement ?? 'front') === placement);
  const update = (id: string, patch: Partial<CustomField>) =>
    onChange(all.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[16px] font-bold text-black dark:text-white">{placement === 'front' ? 'Front matter pages' : 'Back matter pages'}</p>
      {fields.length === 0 && (
        <p className="text-[15px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
          {placement === 'front' ? 'e.g. Foreword, Epigraph, Content note.' : 'e.g. Epilogue, Acknowledgements, Also by this author, Newsletter.'}
        </p>
      )}
      {fields.map((f) => (
        <div key={f.id} className="flex flex-col gap-2 border border-black bg-white p-4 dark:border-white dark:bg-black">
          <input className={input} placeholder="Page name (e.g. Epigraph)" value={f.label} onChange={(e) => update(f.id, { label: e.target.value })} />
          <button
            onClick={() => onChange(all.filter((x) => x.id !== f.id))}
            className={buttonWhite}
            aria-label="Remove page"
          >
            Remove
          </button>
          <button
            onClick={() => onTogglePlacement && onTogglePlacement(f)}
            className={buttonWhite}
            aria-label="Move page between front and back matter"
          >
            {(f.placement ?? 'front') === 'front' ? 'Move to back matter' : 'Move to front matter'}
          </button>
          <textarea className={input + ' resize-y'} rows={3} placeholder="Text" value={f.value} onChange={(e) => update(f.id, { value: e.target.value })} />
        </div>
      ))}
      <button
        onClick={() => onChange([...all, { id: uid(), label: '', value: '', placement }])}
        className={buttonWhite}
      >
        Add {placement} matter page
      </button>
    </div>
  );
}

function PageOrder({ order, labels, onChange }: { order: string[]; labels: Map<string, string>; onChange: (o: string[]) => void }) {
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= order.length) return;
    const next = [...order];
    const a = next[i];
    const b = next[j];
    if (a === undefined || b === undefined) return;
    next[i] = b;
    next[j] = a;
    onChange(next);
  };
  const arrow = 'h-11 w-11 shrink-0 border border-black bg-white text-[18px] font-bold text-black hover:opacity-70 disabled:opacity-30 dark:border-white dark:bg-black dark:text-white';
  return (
    <ol className="flex flex-col gap-2">
      {order.map((id, i) => {
        const marker = id === CHAPTERS_MARKER;
        return (
          <li key={id} className={'flex items-center gap-2 border border-black p-2 dark:border-white ' + (marker ? 'bg-black text-white dark:bg-white dark:text-black' : 'bg-white dark:bg-black')}>
            <span className="w-6 shrink-0 text-center text-[15px] font-bold">{marker ? '' : order.slice(0, i + 1).filter((x) => x !== CHAPTERS_MARKER).length}</span>
            <span className="min-w-0 flex-1 truncate text-[15px] font-bold">{marker ? 'Your chapters' : labels.get(id) || 'Untitled page'}</span>
            {!marker && (
              <>
                <button className={arrow} aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                <button className={arrow} aria-label="Move down" disabled={i === order.length - 1} onClick={() => move(i, 1)}>↓</button>
              </>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function Card({ title, subtitle, children }: { title: string; subtitle?: string | undefined; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-4 border border-black dark:border-white bg-white dark:bg-black p-4 text-black dark:text-white">
      <div className="flex flex-col gap-1">
        <h2 className="text-[18px] font-bold text-black dark:text-white">{title}</h2>
        {subtitle && <p className="text-[15px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">{subtitle}</p>}
      </div>
      {children}
    </section>
  );
}

import CopyrightWizardModal from '../components/CopyrightWizardModal';

export default function ProjectSetup() {
  const state = useAppState();
  const dispatch = useAppDispatch();
  const book = state.books.find((b) => b.id === state.activeBookId) ?? state.books[0];
  const series = activeSeries(state);
  const [step, setStep] = useState<'choose' | 'pickSeries' | 'details'>(book && state.setupDone === false ? 'details' : 'choose');
  const [newSeries, setNewSeries] = useState('');
  const [showFonts, setShowFonts] = useState(false);
  const [showStyling, setShowStyling] = useState(false);
  const [showCopyrightWizard, setShowCopyrightWizard] = useState(false);

  const fm = state.frontMatter;
  const setFm = (patch: Partial<FrontMatter>) => {
    dispatch({ type: 'SET_FRONT_MATTER', payload: patch });
    if (patch.title !== undefined && book) dispatch({ type: 'UPDATE_BOOK', payload: { id: book.id, title: patch.title } });
  };
  const shared = series?.frontMatter ?? EMPTY_SHARED;
  const orderPages = matterPages(effectiveFrontMatter(state), true);
  const order = resolveOrder(orderPages, fm.pageOrder);
  const orderLabels = new Map(orderPages.map((p) => [p.id, p.label]));
  const setShared = (patch: Partial<SharedFrontMatter>) =>
    series && dispatch({ type: 'UPDATE_SERIES', payload: { id: series.id, frontMatter: { ...shared, ...patch } } });

  // Placement is only the default; pageOrder is what actually moves the page
  // across the chapters divider, so both change in the same click.
  const togglePlacement = (field: CustomField, inShared: boolean) => {
    const newPlacement: 'front' | 'back' = (field.placement ?? 'front') === 'front' ? 'back' : 'front';
    const current = resolveOrder(matterPages(effectiveFrontMatter(state), true), fm.pageOrder);
    const next = current.filter((id) => id !== field.id);
    if (newPlacement === 'front') {
      const i = next.indexOf(CHAPTERS_MARKER);
      if (i === -1) next.push(field.id);
      else next.splice(i, 0, field.id);
    } else {
      next.push(field.id);
    }
    const flip = (list: CustomField[]) =>
      list.map((x) => (x.id === field.id ? { ...x, placement: newPlacement } : x));
    if (inShared) {
      setShared({ customFields: flip(shared.customFields) });
      setFm({ pageOrder: next });
    } else {
      setFm({ customFields: flip(fm.customFields ?? []), pageOrder: next });
    }
  };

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
    <div className="app-chrome h-screen overflow-y-auto bg-white dark:bg-black">
      <div className="mx-auto flex max-w-[480px] flex-col gap-6 p-4 text-[15px] text-black dark:text-white">
        <header className="flex flex-col gap-1">
          <p className="text-[28px] font-bold text-black dark:text-white">DovePress</p>
          {step === 'choose' && <p className="text-[15px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">What are you publishing?</p>}
        </header>

        {step === 'choose' && (
          <div className="flex flex-col gap-3">
            {(state.chapters.length > 0 || state.rawText.trim() || state.lastSaved > 0) && (
              <button
                onClick={() => dispatch({ type: 'SET_SETUP_DONE', payload: true })}
                className="flex w-full flex-col gap-2 border border-black bg-black p-4 text-left text-white hover:opacity-70 focus:outline-2 focus:outline-offset-2 focus:outline-black focus:outline-solid dark:border-white dark:bg-white dark:text-black dark:focus:outline-white"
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
                className="flex w-full flex-col gap-1 border border-black bg-white p-4 text-left hover:opacity-70 focus:outline-2 focus:outline-offset-2 focus:outline-black focus:outline-solid dark:border-white dark:bg-black dark:focus:outline-white"
              >
                <p className="text-[16px] font-bold text-black dark:text-white">{o.t}</p>
                <p className="text-[15px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">{o.d}</p>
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
                      className="flex w-full flex-col gap-1 border border-black bg-white p-4 text-left hover:opacity-70 focus:outline-2 focus:outline-offset-2 focus:outline-black focus:outline-solid dark:border-white dark:bg-black dark:focus:outline-white"
                    >
                      <span className="text-[16px] font-bold text-black dark:text-white">{s.name}</span>
                      <span className="text-[15px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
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
                <CustomFields placement="front" fields={shared.customFields} onChange={(f) => setShared({ customFields: f })} onTogglePlacement={(f) => togglePlacement(f, true)} />
                <CustomFields placement="back" fields={shared.customFields} onChange={(f) => setShared({ customFields: f })} onTogglePlacement={(f) => togglePlacement(f, true)} />
                <button
                  onClick={() => dispatch({ type: 'UPDATE_SERIES', payload: { id: series.id, includeSeriesPage: !series.includeSeriesPage } })}
                  className={buttonWhite}
                >
                  {`Include "Also in this series" page — ${series.includeSeriesPage ? 'On' : 'Off'}`}
                </button>
                <p className="text-xs">Lists the books in this series at the end, marking the one being read now.</p>
                <button onClick={() => setShowStyling((s) => !s)} className={buttonWhite}>
                  {showStyling ? 'Hide' : 'Show'} series styling & books
                </button>
                {showStyling && (
                  <div className="-mx-4 border-t border-black dark:border-white">
                    <Suspense fallback={<p className="p-4 text-[15px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">Loading…</p>}>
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
              <button
                type="button"
                className={buttonWhite}
                onClick={() => setShowCopyrightWizard(true)}
              >
                Create Copyright Page
              </button>
              <div className="border border-black dark:border-white bg-white dark:bg-black p-4 flex flex-col gap-2">
                <p className="text-[15px] font-bold text-black dark:text-white">HALF-TITLE PAGE</p>
                <p className="text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
                  Inserts a traditional opening recto page bearing only the book title in restrained typography before the full title page.
                </p>
                <button
                  type="button"
                  className={buttonWhite}
                  aria-pressed={fm.includeHalfTitle ?? false}
                  onClick={() =>
                    dispatch({
                      type: 'SET_HALF_TITLE',
                      payload: { enabled: !(fm.includeHalfTitle ?? false) },
                    })
                  }
                >
                  {(fm.includeHalfTitle ?? false) ? '[ON]' : '[OFF]'}
                </button>
              </div>
              <CustomFields placement="front" fields={fm.customFields ?? []} onChange={(f) => setFm({ customFields: f })} onTogglePlacement={(f) => togglePlacement(f, false)} />
              <CustomFields placement="back" fields={fm.customFields ?? []} onChange={(f) => setFm({ customFields: f })} onTogglePlacement={(f) => togglePlacement(f, false)} />
              <select
                className={input}
                value=""
                onChange={(e) => {
                  const select = e.currentTarget;
                  const kind = select.value;
                  if (!kind) return;
                  const eff = effectiveFrontMatter(state);
                  const author = eff.penName.trim() || eff.author.trim() || 'The Author';
                  const activeBook = state.books.find((b) => b.id === state.activeBookId);
                  const currentTitle = activeBook?.title.trim() || 'Untitled';
                  let field: CustomField;
                  if (kind === 'newsletter') {
                    // Placeholder hook + URL: the author edits these in the page editor.
                    field = createNewsletterPage(author, 'Sign up for the newsletter to get a free bonus story.', 'https://example.com/newsletter');
                  } else if (kind === 'review') {
                    // Placeholder URL: the author edits this in the page editor.
                    field = createReviewPromptPage(currentTitle, 'https://example.com/review');
                  } else {
                    const alsoBy = state.books.map((b) => {
                      const seriesName = b.seriesId ? state.series.find((s) => s.id === b.seriesId)?.name : undefined;
                      return seriesName ? { title: b.title, series: seriesName } : { title: b.title };
                    });
                    field = createAlsoByAuthorPage(author, alsoBy);
                  }
                  const existing = fm.customFields ?? [];
                  if (existing.some((f) => f.id === field.id)) field = { ...field, id: field.id + '-' + Date.now() };
                  const nextOrder = [...resolveOrder(matterPages(effectiveFrontMatter(state), true), fm.pageOrder), field.id];
                  setFm({ customFields: [...existing, field], pageOrder: nextOrder });
                  select.value = '';
                }}
              >
                <option value="" disabled>+ Add Pre-Built Back Matter</option>
                <option value="newsletter">Reader Magnet / Newsletter Signup</option>
                <option value="review">Review Request Note</option>
                <option value="also-by">Also by the Author List</option>
              </select>
            </Card>
            <Card title="Page order" subtitle="Pages above “Your chapters” print before the story, pages below print after. Use the arrows to move any page, including across.">
              <PageOrder order={order} labels={orderLabels} onChange={(o) => setFm({ pageOrder: o })} />
            </Card>
            <Card title="Fonts" subtitle="Import .ttf, .otf, .woff or .woff2 font files. They are stored in this browser and become selectable for the body and heading fonts.">
              <button type="button" aria-expanded={showFonts} onClick={() => setShowFonts((v) => !v)} className="rounded-none border border-black bg-black px-4 py-2 text-[15px] font-bold text-white transition-none hover:opacity-70 focus-visible:ring-0 focus-visible:[outline:2px_solid_#000000] focus-visible:outline-offset-2 dark:border-white dark:bg-white dark:text-black dark:focus-visible:[outline:2px_solid_#FFFFFF]">Manage fonts</button>
              {showFonts && <div className="mt-4"><FontManager /></div>}
            </Card>
            <Card
              title="Preferences"
              subtitle="Configure workspace and editor display settings. These options do not affect your book's interior design or exported files."
            >
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-1">
                  <span className="text-[15px] font-bold text-black dark:text-white">Workspace theme</span>
                  <span className="text-[14px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
                    Switch the editor between high-contrast light and dark workspace modes.
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => dispatch({ type: 'SET_DARK_MODE', payload: false })}
                    className={[
                      'border p-3 text-[15px] font-bold',
                      !state.darkMode
                        ? 'border-black bg-black text-white dark:border-white dark:bg-white dark:text-black'
                        : 'border-black bg-white text-black dark:border-white dark:bg-black dark:text-white hover:opacity-70',
                    ].join(' ')}
                    aria-pressed={!state.darkMode}
                  >
                    Light
                  </button>
                  <button
                    type="button"
                    onClick={() => dispatch({ type: 'SET_DARK_MODE', payload: true })}
                    className={[
                      'border p-3 text-[15px] font-bold',
                      state.darkMode
                        ? 'border-black bg-black text-white dark:border-white dark:bg-white dark:text-black'
                        : 'border-black bg-white text-black dark:border-white dark:bg-black dark:text-white hover:opacity-70',
                    ].join(' ')}
                    aria-pressed={state.darkMode}
                  >
                    Dark
                  </button>
                </div>
              </div>
            </Card>
            <BackupLibraryControls />
            {showCopyrightWizard && (
              <CopyrightWizardModal onClose={() => setShowCopyrightWizard(false)} />
            )}
            <button
              type="button"
              onClick={() =>
                void import('../mobileLogger').then((module) =>
                  module.exportNativeDiagnosticReport(),
                )
              }
              className={buttonWhite}
            >
              [EXPORT DIAGNOSTIC LOGS]
            </button>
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