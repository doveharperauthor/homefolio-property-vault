import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { ConfirmPopover } from './ConfirmPopover';
import { useAppDispatch, useAppState, themesWithoutCustomFont } from '../store';
import { parseFontMetadata } from '../parsers/fontParser';
import { deleteCustomFontFamily, saveCustomFont } from '../customFontStorage';
import {
  getCustomFontDetails,
  getCustomFontFamilies,
  registerCustomFontInBrowser,
  unregisterCustomFontFamily,
} from '../customFontCatalog';
import { ERR_FONT_PARSE_ERROR } from '../errors';

const STYLE_ORDER = ['normal', 'bold', 'italic', 'bolditalic'] as const;
type StyleVariant = (typeof STYLE_ORDER)[number];

const STYLE_LABELS: Record<StyleVariant, string> = {
  normal: 'Regular',
  bold: 'Bold',
  italic: 'Italic',
  bolditalic: 'Bold Italic',
};

const FONT_ACCEPT = '.ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2';
const FONT_EXTENSION = /\.(ttf|otf|woff|woff2)$/i;
const DEFAULT_SAMPLE = 'The quick brown fox jumps over the lazy dog.';

export interface FontImportResult {
  family: string;
  styles: StyleVariant[];
}

type RefreshDispatch = (action: { type: 'REFRESH_CUSTOM_FONTS' }) => void;

function orderedStyles(styles: Set<StyleVariant>): StyleVariant[] {
  return STYLE_ORDER.filter((style) => styles.has(style));
}

function formatBytes(bytes: number): string {
  return bytes >= 1024 ? `${Math.round(bytes / 1024)} KB` : `${bytes} B`;
}

function describeImportFailure(file: File, err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return `Could not import "${file.name}": the file could not be read as a font. Choose a .ttf, .otf, .woff or .woff2 file exported from a font editor.`;
}

/**
 * Reads a whole file as an ArrayBuffer. Uses FileReader (not
 * arrayBuffer()): jsdom's Blob has no arrayBuffer(), and FileReader
 * works in real browsers and jsdom alike (same pattern as
 * importHeadBytes in chapterDetector.ts).
 */
export function readFileAsArrayBuffer(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') return file.arrayBuffer();
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () =>
      reject(reader.error ?? new Error(`Could not read "${file.name}".`));
    reader.readAsArrayBuffer(file);
  });
}

/**
 * Imports font files into browser storage + the live font registry.
 * Throws an AppError (PARSE_ERROR) for the offending file; callers that accept
 * batches should use `importFontFilesWithToasts` so one bad file never aborts
 * the rest of the batch.
 */
export async function importFontFiles(files: FileList | File[]): Promise<FontImportResult[]> {
  const byFamily = new Map<string, Set<StyleVariant>>();
  for (const file of Array.from(files)) {
    if (!FONT_EXTENSION.test(file.name)) {
      throw ERR_FONT_PARSE_ERROR(
        file.name,
        'only .ttf, .otf, .woff and .woff2 font files can be imported',
      );
    }
    const buf = await readFileAsArrayBuffer(file);
    const meta = await parseFontMetadata(buf, file.name);
    const saved = await saveCustomFont({
      family: meta.family,
      style: meta.style,
      format: meta.format,
      fileName: file.name,
      data: buf,
      byteLength: buf.byteLength,
    });
    await registerCustomFontInBrowser(saved);
    const styles = byFamily.get(saved.family) ?? new Set<StyleVariant>();
    styles.add(saved.style);
    byFamily.set(saved.family, styles);
  }
  return Array.from(byFamily, ([family, styles]) => ({ family, styles: orderedStyles(styles) }));
}

/**
 * Per-file batch import shared by FontManager and FontPicker: failures toast the
 * AppError message and the batch continues; successes refresh the registry
 * counter and toast once per family.
 */
export async function importFontFilesWithToasts(
  files: FileList | File[],
  dispatch: RefreshDispatch,
): Promise<FontImportResult[]> {
  const list = Array.from(files);
  const merged = new Map<string, Set<StyleVariant>>();
  for (const file of list) {
    try {
      const results = await importFontFiles([file]);
      for (const result of results) {
        const styles = merged.get(result.family) ?? new Set<StyleVariant>();
        for (const style of result.styles) styles.add(style);
        merged.set(result.family, styles);
      }
    } catch (err) {
      toast.error(describeImportFailure(file, err));
    }
  }
  if (list.length > 0) dispatch({ type: 'REFRESH_CUSTOM_FONTS' });
  const results: FontImportResult[] = Array.from(merged, ([family, styles]) => ({
    family,
    styles: orderedStyles(styles),
  }));
  for (const result of results) {
    toast.success(
      `Imported font: ${result.family} (${result.styles.map((style) => STYLE_LABELS[style]).join(', ')})`,
    );
  }
  return results;
}

export function FontManager() {
  const state = useAppState();
  const dispatch = useAppDispatch();
  void state.customFontsVersion;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [samples, setSamples] = useState<Record<string, string>>({});
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const families = getCustomFontFamilies();

  const handleFiles = (files: FileList | File[] | null) => {
    if (!files) return;
    const list = Array.from(files);
    if (list.length === 0) return;
    void importFontFilesWithToasts(list, dispatch);
  };

  const requestDelete = (family: string) => {
    setDeleteTarget(family);
  };

  const performDelete = async (family: string) => {
    setDeleteTarget(null);
    await deleteCustomFontFamily(family);
    unregisterCustomFontFamily(family);
    const nextThemes = themesWithoutCustomFont(state.themes, family);
    nextThemes.forEach((nextTheme, index) => {
      if (nextTheme !== state.themes[index]) {
        dispatch({ type: 'UPDATE_THEME', payload: nextTheme });
      }
    });
    dispatch({ type: 'REFRESH_CUSTOM_FONTS' });
    toast.success(`Deleted font: ${family}`);
  };

  return (
    <section className="min-w-0 border border-black dark:border-white bg-white dark:bg-black p-4 text-black dark:text-white">
      <h3 className="text-[18px] font-bold text-black dark:text-white">Fonts</h3>
      <p className="mt-1 text-[15px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
        Import .ttf, .otf, .woff or .woff2 files. Imported fonts are stored in this browser only and
        become available in the body and heading font pickers.
      </p>

      <div
        className="mt-4 border border-black dark:border-white bg-white dark:bg-black p-4 text-[15px] text-black dark:text-white"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          handleFiles(e.dataTransfer.files);
        }}
      >
        Drop font files here, or choose files
      </div>

      <button
        type="button"
        onClick={() => fileInputRef.current?.click()}
        className="min-h-[44px] mt-3 rounded-none border border-black dark:border-white bg-black dark:bg-white px-4 py-2 text-[15px] font-bold text-white dark:text-black transition-none hover:opacity-70 focus-visible:ring-0 focus-visible:[outline:2px_solid_#000000] dark:focus-visible:[outline:2px_solid_#FFFFFF] focus-visible:outline-offset-2 active:opacity-60"
      >
        Choose font files
      </button>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={FONT_ACCEPT}
        aria-label="Choose font files"
        className="hidden"
        onChange={(e) => {
          const input = e.currentTarget;
          const files = input.files ? Array.from(input.files) : [];
          handleFiles(files);
          input.value = '';
        }}
      />

      {families.length === 0 ? (
        <p className="mt-4 text-[15px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
          No custom fonts imported yet.
        </p>
      ) : (
        <ul className="mt-4 flex flex-col gap-4">
          {families.map((family) => {
            const details = getCustomFontDetails(family);
            if (!details) return null;
            const present = STYLE_ORDER.filter((style) => details.variants[style]);
            const bytes = present.reduce(
              (sum, style) => sum + (details.variants[style]?.byteLength ?? 0),
              0,
            );
            const sample = samples[family] ?? DEFAULT_SAMPLE;
            return (
              <li
                key={family}
                className="min-w-0 border border-black dark:border-white bg-white dark:bg-black p-4"
              >
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-[15px] font-bold text-black dark:text-white">{family}</span>
                  {present.map((style) => (
                    <span
                      key={style}
                      className="border border-black dark:border-white px-2 py-0.5 text-[15px]"
                    >
                      [{STYLE_LABELS[style]}]
                    </span>
                  ))}
                  <span className="border border-black dark:border-white px-2 py-0.5 text-[15px]">
                    [{details.format.toUpperCase()}]
                  </span>
                  <span className="text-[15px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
                    {formatBytes(bytes)}
                  </span>
                  <button
                    type="button"
                    onClick={() => requestDelete(family)}
                    className="min-h-[44px] ml-auto rounded-none border border-black dark:border-white bg-white dark:bg-black px-3 py-1 text-[15px] text-black dark:text-white transition-none hover:opacity-70 focus-visible:ring-0 focus-visible:[outline:2px_solid_#000000] dark:focus-visible:[outline:2px_solid_#FFFFFF] focus-visible:outline-offset-2 active:opacity-60"
                  >
                    Delete
                  </button>
                </div>
                <input
                  aria-label={`Sample text for ${family}`}
                  value={sample}
                  onChange={(e) => {
                    const next = e.target.value;
                    setSamples((prev) => ({ ...prev, [family]: next }));
                  }}
                  className="mt-3 w-full min-w-0 rounded-none border border-black dark:border-white bg-white dark:bg-black px-3 py-2 text-[16px] text-black dark:text-white outline-none transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2"
                />
                <p
                  className="mt-3 text-[18px] text-black dark:text-white"
                  style={{ fontFamily: `"${family}"` }}
                >
                  {sample}
                </p>
              </li>
            );
          })}
        </ul>
      )}

      {deleteTarget !== null && (
        <ConfirmPopover
          title="Delete font"
          message={`Delete "${deleteTarget}" and all its styles? The font will be removed from this browser and any theme using it will fall back to Crimson Text.`}
          confirmLabel="Delete"
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => {
            void performDelete(deleteTarget);
          }}
        />
      )}
    </section>
  );
}