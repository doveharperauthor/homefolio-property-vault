import { useState, useEffect, useRef, type ChangeEvent } from 'react';
import { toast } from 'sonner';
import { hapticError, hapticSuccess, hapticTap, hapticWarning } from '../haptics';
import JSZip from 'jszip';
import { useAppState, useAppDispatch, normalizeTrimSize } from '../store';
import {
  buildBatchSeriesZip,
  buildEpub,
  buildPdf,
  buildProjectZip,
  downloadBlob,
  slugify,
  TRIM_SIZES,
  type TrimSize,
} from '../export';
import { activeSeries } from '../frontMatter';
import { exportProjectBackup } from '../backup';
import { runPreflightInspection, type PreflightReport } from '../preflight';
import { formatPreflightErrorBannerText } from '../preflightBannerText';
import type { ThemeSettings } from '../types';
import { ERR_BACKUP_CORRUPT, toAppError, type AppError } from '../errors';
import { saveImageRecord } from '../imageStorage';
import { base64ToArrayBufferChunked } from '../coverMigration';
import { ErrorAlert, ErrorDialog } from '../components/ErrorDialog';
import { logger, type LogSubsystem } from '../logger';

export default function OutputPanel() {
  const state = useAppState();
  const dispatch = useAppDispatch();
  const trim = normalizeTrimSize(state.trimSize);
  const setTrim = (size: TrimSize) => dispatch({ type: 'SET_TRIM_SIZE', payload: { size } });
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const [busy, setBusy] = useState(false);
  const [exported, setExported] = useState(false);
  const [preflight, setPreflight] = useState<PreflightReport | null>(null);
  const [preflightBusy, setPreflightBusy] = useState(false);
  const [preflightOpen, setPreflightOpen] = useState(false);

  const title = state.frontMatter.title?.trim() || 'Untitled';
  const fileBase = slugify(title);
  const chapters = [...state.chapters].sort((a, b) => a.order - b.order);
  const theme = state.themes.find((t) => t.id === state.activeThemeId);
  const series = activeSeries(state);
  const seriesBooks = series
    ? state.books.filter((b) => b.seriesId === series.id)
    : [];

  function updateTheme(partial: Partial<ThemeSettings>) {
    if (theme) {
      dispatch({ type: 'UPDATE_THEME', payload: { ...theme, ...partial } });
    }
  }

  // ─── Preflight export gate ─────────────────────────────────────────────────
  const [preflightRanForCurrentState, setPreflightRanForCurrentState] = useState(false);
  const [pendingExport, setPendingExport] = useState<'epub' | 'pdf' | 'series' | null>(null);
  const [showPreflightDialog, setShowPreflightDialog] = useState(false);

  // Any manuscript/app-state change invalidates the last inspection.
  useEffect(() => {
    setPreflightRanForCurrentState(false);
  }, [state]);

  function runPendingExport(kind: 'epub' | 'pdf' | 'series') {
    if (kind === 'epub') void handleEpub();
    else if (kind === 'pdf') void handlePdf();
    else void handleSeriesZip();
  }

  function requestExport(kind: 'epub' | 'pdf' | 'series') {
    if (preflightRanForCurrentState) {
      runPendingExport(kind);
      return;
    }
    setPendingExport(kind);
    setShowPreflightDialog(true);
  }

  function handleRunPreflightFromDialog() {
    setShowPreflightDialog(false);
    setPendingExport(null);
    void handlePreflight();
  }

  function handleExportAnyway() {
    const kind = pendingExport;
    setShowPreflightDialog(false);
    if (kind !== null) runPendingExport(kind);
    setPendingExport(null);
  }

  async function handleSeriesZip() {
    if (!series) return;
    setBusy(true);
    setError(null);
    try {
      const blob = await buildBatchSeriesZip(state, (done, total) =>
        setStatus('Exporting book ' + done + ' of ' + total + '…'),
      );
      await downloadBlob(blob, slugify(series.name) + '-series.zip');
      setStatus('Series exported — ' + seriesBooks.length + ' books.');
      setExported(true);
      void hapticSuccess();
    } catch (e) {
      setError(toAppError(e, 'APP'));
      void hapticError();
      setStatus(null);
    } finally {
      setBusy(false);
    }
  }

  async function run(
    fn: () => Promise<void>,
    label: string,
    subsystem: LogSubsystem = 'APP',
  ) {
    setBusy(true);
    setError(null);
    setStatus(label + '…');
    try {
      await fn();
      setStatus(label + ' done.');
      void hapticSuccess();
    } catch (e) {
      setError(toAppError(e, subsystem));
      void hapticError();
      setStatus(null);
    } finally {
      setBusy(false);
    }
  }

  async function handleEpub() {
    const warnings: string[] = [];
    await run(async () => {
      const blob = await buildEpub(state, warnings);
      await downloadBlob(blob, fileBase + '.epub');
      setExported(true);
    }, 'Building EPUB', 'EPUB');
    // Set AFTER run(): run() overwrites the status with its own 'done' line.
    if (warnings.length) {
      setStatus('EPUB done. Note: ' + warnings.join(' '));
    }
  }

  async function handlePdf() {
    let pdfWarnings: string[] = [];
    let pdfPageCount = 0;
    await run(async () => {
      const result = await buildPdf(state, trim);
      await downloadBlob(result.blob, fileBase + '.pdf');
      setExported(true);
      setPreflight(runPreflightInspection(state, result.pageCount));
      pdfWarnings = result.warnings;
      pdfPageCount = result.pageCount;
      setPreflightRanForCurrentState(true);
    }, 'Building PDF', 'PDF');
    // Set AFTER run(): run() overwrites the status with its own 'done' line,
    // which used to swallow the missing-image warnings entirely.
    if (pdfWarnings.length) {
      setStatus(
        'PDF done (' + pdfPageCount + ' pages). Note: ' + pdfWarnings.join(' '),
      );
    } else if (pdfPageCount > 0) {
      setStatus('PDF done — ' + pdfPageCount + ' pages, fonts embedded.');
    }
  }

  // (b) One error haptic per storage-quota dialog APPEARANCE — fired on the
  // dialog's actual OPEN TRANSITION (previous-visible -> visible), never on
  // mount, never on unrelated re-renders while it is open, never on close (no
  // cleanup haptic) and never twice for one appearance:
  //  * a fresh error while this panel is mounted fires once (false -> true);
  //  * a REMOUNT (tab-switch away and back — App renders this panel only while
  //    active — or StrictMode's double effect) while the same error is still
  //    set does NOT re-fire: the previous-visible ref is initialized to the
  //    current visibility, so there is no transition;
  //  * close then reopen with the SAME code fires again (genuine new
  //    appearance) — no per-code dedupe;
  //  * switching error codes while the dialog is already open does not
  //    re-fire: it is still one appearance.
  // Accepted trade-off (in-session transition semantics): an error that
  // arrives while this panel is UNMOUNTED does not buzz when the user next
  // opens the tab (the ref initializes to visible on that mount). Deliberately
  // NOT module-level last-buzzed-code state: that would leak across tests and
  // app instances.
  const storageErrorCode = state.storageError?.code;
  const storageErrorVisible = storageErrorCode !== undefined;
  const prevStorageErrorVisible = useRef(storageErrorVisible);
  useEffect(() => {
    const appeared = storageErrorVisible && !prevStorageErrorVisible.current;
    prevStorageErrorVisible.current = storageErrorVisible;
    if (appeared) {
      void hapticError();
    }
  }, [storageErrorVisible]);

  async function handlePreflight() {
    setPreflightBusy(true);
    setError(null);
    try {
      const result = await buildPdf(state, trim);
      const report = runPreflightInspection(state, result.pageCount);
      setPreflight(report);
      setPreflightOpen(report.status !== 'pass');
      if (report.status === 'error') {
        void hapticError();
      } else if (report.status === 'warning') {
        void hapticWarning();
      }
      setPreflightRanForCurrentState(true);
    } catch (err) {
      setError(toAppError(err, 'PDF'));
      void hapticError();
    } finally {
      setPreflightBusy(false);
    }
  }

  async function handleProjectExport() {
    await run(async () => {
      const blob = await buildProjectZip(state);
      await downloadBlob(blob, fileBase + '-dovepress-project.zip');
    }, 'Saving project backup', 'BACKUP');
  }

  async function handleProjectImport(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const zip = await JSZip.loadAsync(file);
      const jsonFile = zip.file('dovepress-project.json');
      if (!jsonFile) throw ERR_BACKUP_CORRUPT('That zip is not a DovePress project backup.');
      const parsed = JSON.parse(await jsonFile.async('text')) as Record<string, unknown>;
      const savedChapters = parsed['chapters'];
      if (Array.isArray(savedChapters)) {
        dispatch({ type: 'SET_CHAPTERS', payload: savedChapters as never });
      }
      const savedFrontMatter = parsed['frontMatter'];
      if (savedFrontMatter && typeof savedFrontMatter === 'object') {
        dispatch({ type: 'SET_FRONT_MATTER', payload: savedFrontMatter as never });
      }
      const coverMetaFile = zip.file('cover.json');
      if (coverMetaFile) {
        const meta = JSON.parse(await coverMetaFile.async('text')) as { ext: string; fileName: string; width: number; height: number };
        const imgFile = zip.file('cover.' + meta.ext);
        if (imgFile) {
          try {
            const base64 = await imgFile.async('base64');
            const bytes = base64ToArrayBufferChunked(base64);
            const mimeType = meta.ext === 'png' ? 'image/png' : 'image/jpeg';
            const imageId = 'img_cover_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
            await saveImageRecord({
              id: imageId,
              fileName: meta.fileName,
              mimeType,
              width: meta.width,
              height: meta.height,
              byteLength: bytes.byteLength,
              aspectRatio: meta.width / Math.max(meta.height, 1),
              addedAt: Date.now(),
              data: bytes,
            });
            dispatch({
              type: 'SET_COVER',
              payload: {
                imageId,
                fileName: meta.fileName,
                width: meta.width,
                height: meta.height,
              },
            });
          } catch (err) {
            logger.error('MEDIA', 'Restored project cover image could not be saved; rest of project restored', {
              error: err instanceof Error ? err.message : String(err),
            });
            setError(toAppError(err, 'MEDIA'));
          }
        }
      }
      // Chapter images + ornament. The ZIP doesn't carry themes, so a restored
      // ornament may sit unreferenced until the author re-picks that theme.
      let imagesRestored = 0;
      let imagesSkipped = 0;
      const imagesManifestFile = zip.file('images.json');
      if (imagesManifestFile) {
        try {
          const manifest = JSON.parse(await imagesManifestFile.async('text')) as Array<{
            id: string;
            fileName: string;
            mimeType: string;
            width: number;
            height: number;
            ext: string;
          }>;
          for (const entry of manifest) {
            const imgFile = zip.file(`images/${entry.id}.${entry.ext}`);
            if (!imgFile) {
              imagesSkipped++;
              continue;
            }
            if (
              entry.mimeType !== 'image/jpeg' &&
              entry.mimeType !== 'image/png' &&
              entry.mimeType !== 'image/webp'
            ) {
              logger.warn(
                'MEDIA',
                `Skipped bundled image "${entry.fileName}": unsupported format "${entry.mimeType}".`,
              );
              imagesSkipped++;
              continue;
            }
            try {
              const base64 = await imgFile.async('base64');
              const bytes = base64ToArrayBufferChunked(base64);
              await saveImageRecord({
                id: entry.id,
                fileName: entry.fileName,
                mimeType: entry.mimeType,
                width: entry.width,
                height: entry.height,
                byteLength: bytes.byteLength,
                aspectRatio: entry.width / Math.max(entry.height, 1),
                addedAt: Date.now(),
                data: bytes,
              });
              imagesRestored++;
            } catch (err) {
              logger.warn('MEDIA', `Skipped bundled image "${entry.fileName}": ${err instanceof Error ? err.message : String(err)}`);
              imagesSkipped++;
            }
          }
        } catch (err) {
          logger.warn('MEDIA', `Bundled images manifest could not be read: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      const imageSummary =
        imagesRestored > 0 || imagesSkipped > 0
          ? ` ${imagesRestored} image${imagesRestored === 1 ? '' : 's'} restored${imagesSkipped > 0 ? `, ${imagesSkipped} skipped` : ''}.`
          : '';
      setStatus('Project restored from backup.' + imageSummary);
    } catch (err) {
      setError(toAppError(err, 'BACKUP'));
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  }

  const focus =
    'focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white focus:outline-solid';
  const buttonWhite =
    'w-full border border-black dark:border-white bg-white dark:bg-black p-4 text-[15px] font-bold text-black dark:text-white hover:opacity-70 disabled:opacity-40 focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white focus:outline-solid';
  const buttonBlack =
    'w-full border border-black dark:border-white bg-black dark:bg-white p-4 text-[15px] font-bold text-white dark:text-black hover:opacity-70 disabled:opacity-40 focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white focus:outline-solid';

  return (
    <div className="mx-auto flex max-w-[480px] min-h-full flex-col gap-6 p-4 pb-24 text-[15px] text-black dark:text-white">
      <section className="flex flex-col gap-2">
        <h2 className="text-[22px] font-black tracking-tight leading-none uppercase text-black dark:text-white">
          Export
        </h2>
        <div className="flex flex-col gap-1 text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
          <p>
            Title: <span className="font-medium text-black dark:text-white">{title}</span>
          </p>
          <p>
            Chapters:{' '}
            <span className="font-medium text-black dark:text-white">{chapters.length}</span>
          </p>
          <p>
            Theme:{' '}
            <span className="font-medium text-black dark:text-white">
              {theme?.name ?? 'Unknown'}
            </span>
          </p>
          <p>
            Cover:{' '}
            <span className="font-medium text-black dark:text-white">
              {state.cover ? 'uploaded' : 'none yet'}
            </span>
          </p>
        </div>
      </section>

      {/* Fix G (Round 25): preflight text/buttons are display-only — suppress the iOS Copy/Look Up callout here. The manuscript textarea keeps select-text. */}
      <section className="flex flex-col gap-2 border border-black dark:border-white bg-white dark:bg-black p-4 select-none [-webkit-touch-callout:none]">
        <h2 className="text-[16px] font-bold text-black dark:text-white">Preflight Inspection</h2>
        {preflight === null ? (
          <div className="flex flex-col gap-2">
            <p>
              Checks your book against KDP and IngramSpark print rules. Runs the print PDF once to
              count pages.
            </p>
            <button
              type="button"
              className={buttonBlack}
              disabled={busy || preflightBusy || chapters.length === 0}
              onClick={() => void handlePreflight()}
            >
              Run preflight check
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {preflight.status === 'pass' ? (
              <p className="rounded-none bg-green-700 px-2 py-1 font-bold text-white">
                ✓ Preflight Passed: Ready for KDP &amp; IngramSpark
              </p>
            ) : preflight.status === 'warning' ? (
              <p className="rounded-none bg-amber-600 px-2 py-1 font-bold text-white">
                ! Preflight Warnings (
                {preflight.issues.filter((issue) => issue.severity === 'warning').length})
              </p>
            ) : (
              <p className="rounded-none bg-red-700 px-2 py-1 font-bold text-white">
                {(() => {
                  const ec = preflight.issues.filter((issue) => issue.severity === 'error').length;
                  const wc = preflight.issues.filter((issue) => issue.severity === 'warning').length;
                  return formatPreflightErrorBannerText(ec, wc);
                })()}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={buttonBlack}
                disabled={busy || preflightBusy || chapters.length === 0}
                onClick={() => void handlePreflight()}
              >
                Run preflight check
              </button>

              {preflight.status !== 'pass' && (
                <button
                  type="button"
                  className={buttonBlack}
                  onClick={() => setPreflightOpen((open) => !open)}
                >
                  {preflightOpen ? 'Hide details' : 'Show details'}
                </button>
              )}
            </div>
            {preflight.status !== 'pass' && preflightOpen && (
              <ul className="flex flex-col gap-2">
                {preflight.issues.map((issue) => (
                  <li key={issue.id} className="flex flex-col gap-1 border border-black dark:border-white p-2">
                    <p className="font-bold">{issue.title}</p>
                    <p>{issue.description}</p>
                    <ol className="list-decimal space-y-1 pl-5">
                      {issue.steps.map((step, index) => (
                        <li key={index}>{step}</li>
                      ))}
                    </ol>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-4 border border-black dark:border-white bg-white dark:bg-black p-4">
        <div className="flex flex-col gap-2">
          <label className="block text-[16px] font-bold text-black dark:text-white">
            PDF page size
          </label>
          <div className="grid grid-cols-3 border border-black dark:border-white">
            {(Object.keys(TRIM_SIZES) as TrimSize[]).map((key, index) => (
              <button
                key={key}
                type="button"
                onClick={() => { void hapticTap(); setTrim(key); }}
                aria-pressed={trim === key}
                aria-label={TRIM_SIZES[key].label}
                className={`flex flex-col items-center justify-center gap-0.5 px-1 py-3 text-center hover:opacity-70 ${focus} ${
                  index > 0 ? 'border-l border-black dark:border-white' : ''
                } ${
                  trim === key
                    ? 'bg-black text-white dark:bg-white dark:text-black'
                    : 'bg-white text-black dark:bg-black dark:text-white'
                }`}
              >
                <span className="text-[13px] font-bold">{key}</span>
                <span className="text-[11px] opacity-70 font-mono">{TRIM_SIZES[key].label}</span>
              </button>
            ))}
          </div>
          <p className="text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
            Ebook PDF · No bleed or crop marks · Selected fonts embedded in PDF and EPUB.
          </p>
        </div>

        <div className="flex flex-col gap-2 border border-black dark:border-white bg-white dark:bg-black p-4">
          <p className="text-[16px] font-bold text-black dark:text-white">
            Print options (saved with this theme)
          </p>
          <label className="flex flex-col gap-2 text-[15px]">
            <span>Gutter margin (pt)</span>
            <input
              type="number"
              min={0}
              max={36}
              step={1}
              value={theme?.gutterMargin ?? 0}
              onChange={(e) =>
                updateTheme({
                  gutterMargin: Math.max(
                    0,
                    Math.min(36, Number(e.target.value) || 0),
                  ),
                })
              }
              className="w-full rounded-none border border-black dark:border-white bg-white dark:bg-black p-4 text-[16px] text-black dark:text-white transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2"
            />
          </label>
          <label className="flex items-center gap-2 text-[15px]">
            <input
              type="checkbox"
              checked={theme?.rectoChapterStarts ?? false}
              onChange={(e) =>
                updateTheme({ rectoChapterStarts: e.target.checked })
              }
              className="h-5 w-5 rounded-none border border-black dark:border-white bg-white dark:bg-black accent-black dark:accent-white"
            />
            Chapters start on right-hand pages
          </label>
          <label className="flex items-center gap-2 text-[15px]">
            <input
              type="checkbox"
              checked={theme?.includeVisualToc ?? true}
              onChange={(e) =>
                updateTheme({ includeVisualToc: e.target.checked })
              }
              className="h-5 w-5 rounded-none border border-black dark:border-white bg-white dark:bg-black accent-black dark:accent-white"
            />
            Include a printed Contents page
          </label>
          <div className="flex flex-col gap-2">
            <p className="text-[15px] font-bold text-black dark:text-white">Table of contents — include</p>
            <div className="grid grid-cols-2 gap-2">
              <label className="flex items-center gap-2 text-[13px] text-black dark:text-white">
                <input
                  type="checkbox"
                  checked={theme?.tocIncludeParts ?? true}
                  onChange={(e) => updateTheme({ tocIncludeParts: e.target.checked })}
                  className="h-5 w-5 rounded-none border border-black dark:border-white bg-white dark:bg-black accent-black dark:accent-white"
                />
                <span>Parts</span>
              </label>
              <label className="flex items-center gap-2 text-[13px] text-black dark:text-white">
                <input
                  type="checkbox"
                  checked={theme?.tocIncludeChapters ?? true}
                  onChange={(e) => updateTheme({ tocIncludeChapters: e.target.checked })}
                  className="h-5 w-5 rounded-none border border-black dark:border-white bg-white dark:bg-black accent-black dark:accent-white"
                />
                <span>Chapters</span>
              </label>
              <label className="flex items-center gap-2 text-[13px] text-black dark:text-white">
                <input
                  type="checkbox"
                  checked={theme?.tocIncludeFrontMatter ?? true}
                  onChange={(e) => updateTheme({ tocIncludeFrontMatter: e.target.checked })}
                  className="h-5 w-5 rounded-none border border-black dark:border-white bg-white dark:bg-black accent-black dark:accent-white"
                />
                <span>Front matter</span>
              </label>
              <label className="flex items-center gap-2 text-[13px] text-black dark:text-white">
                <input
                  type="checkbox"
                  checked={theme?.tocIncludeBackMatter ?? true}
                  onChange={(e) => updateTheme({ tocIncludeBackMatter: e.target.checked })}
                  className="h-5 w-5 rounded-none border border-black dark:border-white bg-white dark:bg-black accent-black dark:accent-white"
                />
                <span>Back matter</span>
              </label>
              <label className="flex items-center gap-2 text-[13px] text-black dark:text-white">
                <input
                  type="checkbox"
                  checked={theme?.tocIncludeSubheadings ?? false}
                  onChange={(e) => updateTheme({ tocIncludeSubheadings: e.target.checked })}
                  className="h-5 w-5 rounded-none border border-black dark:border-white bg-white dark:bg-black accent-black dark:accent-white"
                />
                <span>Subheadings (H2)</span>
              </label>
            </div>
          </div>
        </div>

        {showPreflightDialog && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[rgba(0,0,0,0.4)]">
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Preflight Check Not Run"
              className="w-full max-w-[480px] max-h-[80dvh] overflow-y-auto overscroll-contain flex flex-col gap-3 bg-white dark:bg-black border border-black dark:border-white rounded-none text-black dark:text-white font-sans text-[15px] p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
            >
              <h2 className="text-[16px] font-bold text-black dark:text-white">
                Preflight Check Not Run
              </h2>
              <p className="text-[15px] text-black dark:text-white">
                You have not run a preflight inspection on this manuscript. Running preflight checks your book for KDP and IngramSpark formatting errors and odd-page parity issues.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleRunPreflightFromDialog}
                  className="min-h-[44px] border border-black dark:border-white rounded-none bg-black dark:bg-white text-white dark:text-black text-[15px] font-bold px-4 py-2 text-center hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white active:opacity-60"
                >
                  Run Preflight Now
                </button>
                <button
                  type="button"
                  onClick={handleExportAnyway}
                  className="min-h-[44px] border border-black dark:border-white rounded-none bg-white dark:bg-black text-black dark:text-white text-[15px] font-bold px-4 py-2 text-center hover:opacity-60 focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white active:opacity-60"
                >
                  Export Anyway
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="flex flex-col gap-2">
          <button
            disabled={busy || chapters.length === 0}
            onClick={() => requestExport('epub')}
            className={buttonBlack}
          >
            Export EPUB
          </button>
          <button
            disabled={busy || chapters.length === 0}
            onClick={() => requestExport('pdf')}
            className={buttonWhite}
          >
            Export PDF ({TRIM_SIZES[trim].label})
          </button>
          {series && seriesBooks.length > 1 && (
            <>
              <button
                disabled={busy || chapters.length === 0}
                onClick={() => requestExport('series')}
                className={buttonWhite}
              >
                Export Entire Series (.zip)
              </button>
              {busy && status && status.startsWith('Exporting book') && (
                <p className="text-[15px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">{status}</p>
              )}
            </>
          )}
        </div>

        {chapters.length === 0 && (
          <p className="text-[15px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
            Add a manuscript first — there is nothing to export yet.
          </p>
        )}
        {status && <p className="text-[15px] font-bold">{status}</p>}
        {error && (
          <ErrorAlert
            error={error}
            onDownloadDiagnostics={() => logger.downloadDiagnosticReport(state)}
          />
        )}
        {state.storageError && (
          <ErrorDialog
            error={state.storageError}
            primaryAction={{
              label: 'Download Emergency Backup (.dovepress)',
              onClick: () => { void exportProjectBackup(state).then((result) => {
                void hapticSuccess();
                if (result.warnings.length > 0) {
                  toast.warning('Backup downloaded, but some images were left out', {
                    description: result.warnings.join(' '),
                  });
                }
              }).catch((err: unknown) => { setError(toAppError(err instanceof Error ? err : new Error(String(err)), 'APP')); void hapticError(); }); },
            }}
            onClose={() => dispatch({ type: 'SET_STORAGE_ERROR', payload: null })}
          />
        )}
      </section>

      {exported && (
        <section className="flex flex-col gap-2 border border-black dark:border-white bg-white dark:bg-black p-4">
          <h3 className="text-[16px] font-bold text-black dark:text-white">Next — sell it</h3>
          <ol className="flex list-decimal flex-col gap-1 pl-5 text-[15px]">
            <li>Upload both files (EPUB + PDF) to one Payhip product and set the price.</li>
            <li>Make a Stripe Payment Link with Managed Payments turned on for that link.</li>
            <li>Put the Payhip / Stripe link on DoveHarperAuthor.com.</li>
          </ol>
          <p className="text-[15px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
            Payhip delivers the files to the buyer the moment they pay. Stripe handles
            the tax as merchant of record.
          </p>
        </section>
      )}

      <section className="flex flex-col gap-3 border border-black dark:border-white bg-white dark:bg-black p-4">
        <h3 className="text-[16px] font-bold text-black dark:text-white">
          Project backup (optional)
        </h3>
        <p className="text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
          Your work auto-saves in this browser — you never need to save to keep it.
          This is only a backup, for example to move to another computer.
        </p>
        <div className="flex flex-col gap-2">
          <button
            disabled={busy}
            onClick={handleProjectExport}
            className={buttonWhite}
          >
            Download project backup (.zip)
          </button>
          <label
            className={`block w-full cursor-pointer border border-black dark:border-white bg-white dark:bg-black p-4 text-[15px] font-bold text-black dark:text-white hover:opacity-70 ${focus}`}
          >
            Restore from backup
            <input type="file" accept=".zip" className="hidden" onChange={handleProjectImport} />
          </label>
        </div>
        <div className="flex flex-col gap-2 border border-black dark:border-white bg-white dark:bg-black p-4">
          <h4 className="text-[16px] font-bold text-black dark:text-white">Project Backup</h4>
          <p className="text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
            One .dovepress file holding your whole library — keep it somewhere safe.
          </p>
          <button
            type="button"
            onClick={() => { void exportProjectBackup(state).then((result) => {
                void hapticSuccess();
                if (result.warnings.length > 0) {
                  toast.warning('Backup downloaded, but some images were left out', {
                    description: result.warnings.join(' '),
                  });
                }
              }).catch((err: unknown) => { setError(toAppError(err instanceof Error ? err : new Error(String(err)), 'APP')); void hapticError(); }); }}
            className={buttonWhite}
          >
            Export .dovepress File
          </button>
        </div>
      </section>
    </div>
  );
}