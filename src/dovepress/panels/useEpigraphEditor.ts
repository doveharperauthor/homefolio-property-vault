import { useEffect, useRef, useState } from 'react';
import { joinEpigraph, splitEpigraph } from '../narrativeInsert';

export type EpigraphSaveState = 'idle' | 'saving' | 'saved';

/**
 * Debounced epigraph (opening quote) editing, extracted verbatim from
 * ChapterRow. No UI change: the hook owns the quote/attribution fields,
 * the 300ms debounced save, flush-on-blur/unmount, and reseed on external
 * epigraph change.
 *
 * NOTE: there is no `aborted` here. The abort/resolve guards from fix
 * rounds 3-4 live in ManuscriptPanel (epigraphEditTargetRef /
 * resolveEditTarget) for the text-editor epigraph line, not in ChapterRow.
 * They stay there; this hook only moves ChapterRow's debounce logic.
 */
export function useEpigraphEditor(
  chapterId: string,
  epigraph: string | undefined,
  onEpigraph: (id: string, value: string) => void,
) {
  const [quote, setQuoteState] = useState<string>(
    () => splitEpigraph(epigraph ?? '').quote,
  );
  const [attribution, setAttributionState] = useState<string>(
    () => splitEpigraph(epigraph ?? '').attribution,
  );
  const [saveState, setSaveState] = useState<EpigraphSaveState>('idle');
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingEpigraphRef = useRef<{
    id: string;
    quote: string;
    attribution: string;
  } | null>(null);
  // Synchronous mirror of the fields. State setters are async, so a second
  // setQuote/setAttribution in the same tick would otherwise schedule a
  // save with the stale sibling value (the original ChapterRow avoided this
  // by passing both values explicitly at each call site).
  const latestRef = useRef({ quote, attribution });

  const flush = () => {
    const pending = pendingEpigraphRef.current;
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    if (pending) {
      pendingEpigraphRef.current = null;
      onEpigraph(pending.id, joinEpigraph(pending.quote, pending.attribution));
    }
  };

  useEffect(() => {
    // Flush any pending save for the previous chapter first: switching rows
    // within the debounce window would otherwise let the next keystroke
    // overwrite the pending ref and lose the previous chapter's quote.
    flush();
    const parsed = splitEpigraph(epigraph ?? '');
    latestRef.current = { quote: parsed.quote, attribution: parsed.attribution };
    setQuoteState(parsed.quote);
    setAttributionState(parsed.attribution);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapterId]);

  useEffect(() => {
    if (saveTimer.current !== null) return;
    if (joinEpigraph(latestRef.current.quote, latestRef.current.attribution) === epigraph) return;
    const parsed = splitEpigraph(epigraph ?? '');
    latestRef.current = { quote: parsed.quote, attribution: parsed.attribution };
    setQuoteState(parsed.quote);
    setAttributionState(parsed.attribution);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [epigraph]);

  useEffect(
    () => () => {
      flush();
      if (tickTimer.current) clearTimeout(tickTimer.current);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const scheduleEpigraphSave = (nextQuote: string, nextAttribution: string) => {
    pendingEpigraphRef.current = { id: chapterId, quote: nextQuote, attribution: nextAttribution };
    setSaveState('saving');
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null;
      pendingEpigraphRef.current = null;
      onEpigraph(chapterId, joinEpigraph(nextQuote, nextAttribution));
      setSaveState('saved');
      if (tickTimer.current) clearTimeout(tickTimer.current);
      tickTimer.current = setTimeout(() => setSaveState('idle'), 2000);
    }, 300);
  };

  // Drop a pending debounced save WITHOUT dispatching it. Used by
  // "Remove quote": the clear dispatch below replaces the pending value,
  // so flushing first would save the typed text and then clear it (two
  // history entries), and leaving the timer armed would re-save the typed
  // text after the clear.
  const cancel = () => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    pendingEpigraphRef.current = null;
  };

  const setQuote = (next: string) => {
    latestRef.current = { ...latestRef.current, quote: next };
    setQuoteState(next);
    scheduleEpigraphSave(latestRef.current.quote, latestRef.current.attribution);
  };

  const setAttribution = (next: string) => {
    latestRef.current = { ...latestRef.current, attribution: next };
    setAttributionState(next);
    scheduleEpigraphSave(latestRef.current.quote, latestRef.current.attribution);
  };

  return { quote, setQuote, attribution, setAttribution, saveState, flush, cancel };
}
