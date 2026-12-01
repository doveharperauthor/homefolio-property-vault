import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { useEpigraphEditor } from '../dovepress/panels/useEpigraphEditor';

type HookApi = ReturnType<typeof useEpigraphEditor>;
const apiRef: { current: HookApi | null } = { current: null };

function Probe(props: {
  chapterId: string;
  epigraph: string | undefined;
  onEpigraph: (id: string, value: string) => void;
}) {
  apiRef.current = useEpigraphEditor(props.chapterId, props.epigraph, props.onEpigraph);
  return null;
}

function renderHook(
  chapterId: string,
  epigraph: string | undefined,
  onEpigraph: (id: string, value: string) => void,
) {
  return render(<Probe chapterId={chapterId} epigraph={epigraph} onEpigraph={onEpigraph} />);
}

describe('useEpigraphEditor (Step 1 extraction)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('debounces: typing updates state at once, onEpigraph fires only after 300ms', () => {
    const onEpigraph = vi.fn();
    renderHook('c1', undefined, onEpigraph);
    act(() => {
      apiRef.current?.setQuote('Be kind.');
    });
    expect(apiRef.current?.quote).toBe('Be kind.');
    expect(apiRef.current?.saveState).toBe('saving');
    expect(onEpigraph).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(299);
    });
    expect(onEpigraph).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onEpigraph).toHaveBeenCalledTimes(1);
    expect(onEpigraph).toHaveBeenCalledWith('c1', '"Be kind."');
    expect(apiRef.current?.saveState).toBe('saved');
  });

  it('flush on unmount calls onEpigraph with the latest pending value', () => {
    const onEpigraph = vi.fn();
    const { unmount } = renderHook('c1', undefined, onEpigraph);
    act(() => {
      apiRef.current?.setQuote('First.');
      apiRef.current?.setAttribution('Someone');
    });
    expect(onEpigraph).not.toHaveBeenCalled();
    act(() => {
      unmount();
    });
    expect(onEpigraph).toHaveBeenCalledTimes(1);
    expect(onEpigraph).toHaveBeenCalledWith('c1', '"First." — Someone');
  });

  it('switching chapterId flushes the old pending save before reseeding', () => {
    const onEpigraph = vi.fn();
    const { rerender } = renderHook('c1', '"Old."', onEpigraph);
    act(() => {
      apiRef.current?.setQuote('New text.');
    });
    act(() => {
      rerender(<Probe chapterId="c2" epigraph='"Other."' onEpigraph={onEpigraph} />);
    });
    expect(onEpigraph).toHaveBeenCalledWith('c1', '"New text."');
    expect(apiRef.current?.quote).toBe('Other.');
  });

  it('saveState returns to idle 2s after a committed save', () => {
    const onEpigraph = vi.fn();
    renderHook('c1', undefined, onEpigraph);
    act(() => {
      apiRef.current?.setQuote('Done.');
    });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(apiRef.current?.saveState).toBe('saved');
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(apiRef.current?.saveState).toBe('idle');
  });
});
