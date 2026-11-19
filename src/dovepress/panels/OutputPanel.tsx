// @ts-nocheck -- imported DovePress code; type-clean under its original tsconfig, not the template strict flags.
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
      if (Array.isArray(parsed.chapters)) {
        dispatch({ type: 'SET_CHAPTERS', payload: parsed.chapters as never });
      }
      if (parsed.frontMatter && typeof parsed.frontMatter === 'object') {
        dispatch({ type: 'SET_FRONT_MATTER', payload: parsed.frontMatter as never });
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
    <div className="p-5 max-w-2xl mx-auto space-y-8">
      <section>
        <h2 className="text-lg font-semibold text-gray-800">Export</h2>
        <p className="text-sm text-gray-500 mt-1">
          {chapters.length} chapter{chapters.length === 1 ? '' : 's'} · Theme:{' '}
          {theme?.name ?? 'Unknown'} · Cover: {state.cover ? 'uploaded' : 'none yet'}
        </p>
      </section>

      <section className="border border-gray-200 rounded-xl p-5 space-y-4 bg-white">
        <div>
          <label className="block text-xs font-medium text-gray-500 mb-1">PDF page size</label>
          <div className="flex gap-2">
            {(Object.keys(TRIM_SIZES) as TrimSize[]).map((key) => (
              <button
                key={key}
                onClick={() => setTrim(key)}
                className={`px-3 py-1.5 text-sm rounded-lg border ${
                  trim === key
                    ? 'bg-gray-900 text-white border-gray-900'
                    : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                }`}
              >
                {TRIM_SIZES[key].label}
              </button>
            ))}
          </div>
          <p className="text-xs text-gray-400 mt-2">
            Ebook PDF only — no bleed, no crop marks. Fonts are embedded in the PDF
            (Crimson Text + Lato, shipped with the app). Your chosen Google Font is
            used in the EPUB and the preview; the PDF uses the closest embedded match.
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            disabled={busy || chapters.length === 0}
            onClick={handleEpub}
            className="px-5 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium disabled:opacity-40"
          >
            Export EPUB
          </button>
          <button
            disabled={busy || chapters.length === 0}
            onClick={handlePdf}
            className="px-5 py-2.5 rounded-lg border border-indigo-300 text-indigo-700 hover:bg-indigo-50 text-sm font-medium disabled:opacity-40"
          >
            Export PDF ({TRIM_SIZES[trim].label})
          </button>
        </div>

        {chapters.length === 0 && (
          <p className="text-sm text-gray-400">Add a manuscript first — there is nothing to export yet.</p>
        )}
        {status && <p className="text-sm text-gray-600">{status}</p>}
        {error && <p className="text-sm text-red-600">{error}</p>}
      </section>

      {exported && (
        <section className="border border-green-200 bg-green-50 rounded-xl p-5 space-y-2">
          <h3 className="text-sm font-semibold text-green-900">Next — sell it</h3>
          <ol className="text-sm text-green-900 list-decimal list-inside space-y-1">
            <li>Upload both files (EPUB + PDF) to one Payhip product and set the price.</li>
            <li>Make a Stripe Payment Link with Managed Payments turned on for that link.</li>
            <li>Put the Payhip / Stripe link on DoveHarperAuthor.com.</li>
          </ol>
          <p className="text-xs text-green-800">
            Payhip delivers the files to the buyer the moment they pay. Stripe handles
            the tax as merchant of record.
          </p>
        </section>
      )}

      <section className="border border-gray-200 rounded-xl p-5 space-y-3 bg-white">
        <h3 className="text-sm font-semibold text-gray-800">Project backup (optional)</h3>
        <p className="text-xs text-gray-500">
          Your work auto-saves in this browser — you never need to save to keep it.
          This is only a backup, for example to move to another computer.
        </p>
        <div className="flex flex-wrap gap-3">
          <button
            disabled={busy}
            onClick={handleProjectExport}
            className="px-4 py-2 text-sm border border-gray-300 rounded-lg bg-white hover:bg-gray-50 text-gray-700 disabled:opacity-40"
          >
            Download project backup (.zip)
          </button>
          <label className="px-4 py-2 text-sm border border-gray-300 rounded-lg bg-white hover:bg-gray-50 text-gray-700 cursor-pointer">
            Restore from backup
            <input type="file" accept=".zip" className="hidden" onChange={handleProjectImport} />
          </label>
        </div>
      </section>
    </div>
  );
}
