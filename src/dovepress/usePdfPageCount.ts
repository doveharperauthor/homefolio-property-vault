import { useEffect, useRef, useState } from 'react';
import { layoutPdf } from './export';
import { normalizeTrimSize } from './store';
import type { AppState } from './types';

const DEBOUNCE_MS = 1000;

export interface PdfPageCount {
  /** Exact PDF page count from the last successful layout; null until one succeeds. */
  count: number | null;
  /** True while a recompute is scheduled or running. */
  stale: boolean;
  /** Message from the latest failed layout; cleared on the next success. */
  error: string | null;
}

function errorText(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'object' && err !== null) {
    const message = (err as { message?: unknown }).message;
    if (typeof message === 'string') return message;
  }
  return String(err);
}

/**
 * Exact PDF page count for proofing. Runs layoutPdf about 1s after the last
 * layout-relevant change. Results that finish after a newer change, or after
 * unmount, are dropped. A failed layout keeps the last good count.
 */
export function usePdfPageCount(state: AppState): PdfPageCount {
  const [count, setCount] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(true);
  const stateRef = useRef(state);
  const seqRef = useRef(0);

  // Declared before the scheduling effect so the ref is current when the timer fires.
  useEffect(() => {
    stateRef.current = state;
  });

  const trim = normalizeTrimSize(state.trimSize);

  useEffect(() => {
    setPending(true);
    const timer = window.setTimeout(() => {
      const token = ++seqRef.current;
      // Promise.resolve().then also turns a synchronous throw into a rejection.
      Promise.resolve()
        .then(() => layoutPdf(stateRef.current, trim))
        .then(
          (layout) => {
            if (token !== seqRef.current) return;
            setCount(layout.pageCount);
            setError(null);
            setPending(false);
          },
          (err: unknown) => {
            if (token !== seqRef.current) return;
            setError(errorText(err));
            setPending(false);
          },
        );
    }, DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      // Invalidates any in-flight run, on a newer change and on unmount.
      seqRef.current += 1;
    };
  }, [
    trim,
    state.frontMatter,
    state.chapters,
    state.parts,
    state.cover,
    state.themes,
    state.activeThemeId,
    state.series,
    state.books,
    state.activeBookId,
    state.rawText,
    state.customFontsVersion,
  ]);

  return { count, stale: pending, error };
}
