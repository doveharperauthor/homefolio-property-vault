import { useState } from 'react';
import JSZip from 'jszip';
import { useAppState, useAppDispatch } from '../store';
import {
  buildEpub,
  buildPdf,
  buildProjectZip,
  downloadBlob,
  slugify,
  TRIM_SIZES,
  type TrimSize,
} from '../export';

const FOCUS =
  'focus-visible:[outline:2px_solid_#000000] focus-visible:outline-offset-2';
const BTN =
  'w-full rounded-none border border-black px-4 py-3 text-[15px] font-bold hover:opacity-70 disabled:opacity-40 ' +
  FOCUS;
const BTN_ON = 'bg-black text-white';
const BTN_OFF = 'bg-white text-black';
const MUTED = 'text-[rgba(0,0,0,0.6)]';
const CARD = 'rounded-none border border-black bg-white p-4';

export default function OutputPanel() {
  const state = useAppState();
  const dispatch = useAppDispatch();
  const [trim, setTrim] = useState<TrimSize>('6x9');
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [exported, setExported] = useState(false);

  const title = state.frontMatter.title?.trim() || 'Untitled';
  const fileBase = slugify(title);
  const chapters = [...state.chapters].sort((a, b) => a.order - b.order);
  const theme = state.themes.find((t) => t.id === state.activeThemeId);

  async function run(fn: () => Promise<void>, label: string) {
    setBusy(true);
    setError(null);
    setStatus(label + '…');
    try {
      await fn();
      setStatus(label + ' done.');
    } catch (e) {
      setError((e as Error).message || 'Export failed.');
      setStatus(null);
    } finally {
      setBusy(false);
    }
  }

  async function handleEpub() {
    await run(async () => {
      const blob = await buildEpub(state);
      downloadBlob(blob, fileBase + '.epub');
      setExported(true);
    }, 'Building EPUB');
  }

  async function handlePdf() {
    await run(async () => {
      const result = await buildPdf(state, trim);
      downloadBlob(result.blob, fileBase + '.pdf');
      setExported(true);
      if (result.warnings.length) {
        setStatus(
          'PDF done (' + result.pageCount + ' pages). Note: ' + result.warnings.join(' '),
        );
      } else {
        setStatus('PDF done — ' + result.pageCount + ' pages, fonts embedded.');
      }
    }, 'Building PDF');
  }

  async function handleProjectExport() {
    await run(async () => {
      const blob = await buildProjectZip(state);
      downloadBlob(blob, fileBase + '-dovepress-project.zip');
    }, 'Saving project backup');
  }

  async function handleProjectImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const zip = await JSZip.loadAsync(file);
      const jsonFile = zip.file('dovepress-project.json');
      if (!jsonFile) throw new Error('That zip is not a DovePress project backup.');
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
          const base64 = await imgFile.async('base64');
          dispatch({
            type: 'SET_COVER',
            payload: {
              dataUrl: 'data:image/' + (meta.ext === 'png' ? 'png' : 'jpeg') + ';base64,' + base64,
              fileName: meta.fileName,
              width: meta.width,
              height: meta.height,
            },
          });
        }
      }
      setStatus('Project restored from backup.');
    } catch (err) {
      setError((err as Error).message || 'Could not restore that backup.');
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  }

  return (
    <div className="mx-auto w-full max-w-[480px] bg-white p-4 text-black">
      <div className="flex flex-col gap-4">
        <section className="flex flex-col gap-2">
          <h2 className="text-[28px] font-bold text-black">Export</h2>
          <div className="text-[15px]">
            <p>Title: {title}</p>
            <p>Chapters: {chapters.length}</p>
            <p>Theme: {theme?.name ?? 'Unknown'}</p>
            <p>Cover: {state.cover ? 'uploaded' : 'none yet'}</p>
          </div>
        </section>

        <section className={CARD}>
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <label className="block text-[18px] font-bold text-black">PDF page size</label>
              {(Object.keys(TRIM_SIZES) as TrimSize[]).map((key) => (
                <button
                  key={key}
                  onClick={() => setTrim(key)}
                  className={BTN + ' ' + (trim === key ? BTN_ON : BTN_OFF)}
                >
                  {TRIM_SIZES[key].label}
                </button>
              ))}
              <p className={'text-[15px] ' + MUTED}>
                Ebook PDF · No bleed or crop marks · Selected fonts embedded in PDF and EPUB.
              </p>
            </div>

            <div className="flex flex-col gap-3">
              <button
                disabled={busy || chapters.length === 0}
                onClick={handleEpub}
                className={BTN + ' ' + BTN_ON}
              >
                Export EPUB
              </button>
              <button
                disabled={busy || chapters.length === 0}
                onClick={handlePdf}
                className={BTN + ' ' + BTN_OFF}
              >
                Export PDF ({TRIM_SIZES[trim].label})
              </button>
            </div>

            {chapters.length === 0 && (
              <p className={'text-[15px] ' + MUTED}>
                Add a manuscript first — there is nothing to export yet.
              </p>
            )}
            {status && <p className="text-[15px] text-black">{status}</p>}
            {error && <p className="text-[15px] font-bold text-black">{error}</p>}
          </div>
        </section>

        {exported && (
          <section className={CARD}>
            <div className="flex flex-col gap-2">
              <h3 className="text-[18px] font-bold text-black">Next — sell it</h3>
              <ol className="list-decimal list-inside space-y-1 text-[15px] text-black">
                <li>Upload both files (EPUB + PDF) to one Payhip product and set the price.</li>
                <li>Make a Stripe Payment Link with Managed Payments turned on for that link.</li>
                <li>Put the Payhip / Stripe link on DoveHarperAuthor.com.</li>
              </ol>
              <p className={'text-[15px] ' + MUTED}>
                Payhip delivers the files to the buyer the moment they pay. Stripe handles
                the tax as merchant of record.
              </p>
            </div>
          </section>
        )}

        <section className={CARD}>
          <div className="flex flex-col gap-3">
            <h3 className="text-[18px] font-bold text-black">Project backup (optional)</h3>
            <p className={'text-[15px] ' + MUTED}>
              Your work auto-saves in this browser — you never need to save to keep it.
              This is only a backup, for example to move to another computer.
            </p>
            <button
              disabled={busy}
              onClick={handleProjectExport}
              className={BTN + ' ' + BTN_OFF}
            >
              Download project backup (.zip)
            </button>
            <label className={BTN + ' ' + BTN_OFF + ' block cursor-pointer text-center'}>
              Restore from backup
              <input type="file" accept=".zip" className="hidden" onChange={handleProjectImport} />
            </label>
          </div>
        </section>
      </div>
    </div>
  );
}