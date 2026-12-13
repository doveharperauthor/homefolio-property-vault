import { describe, it, expect } from 'vitest';
import { pushEntry, maxEntries, createHistoryEntry, type HistoryEntry } from '../dovepress/historyStore';
import type { AppState } from '../dovepress/types';

const mk = (label: string, chars: number): HistoryEntry =>
  createHistoryEntry(label, { rawText: 'x'.repeat(chars) } as unknown as AppState);

describe('history cap', () => {
  it('maxEntries clamps', () => {
    expect(maxEntries(240_000)).toBe(50);
    expect(maxEntries(1_900_000)).toBe(6);
    expect(maxEntries(100_000_000)).toBe(5);
  });
  it('small book keeps 50', () => {
    let p: HistoryEntry[] = [];
    const first = mk('e0', 100);
    p = pushEntry(p, first);
    for (let i = 1; i < 60; i++) p = pushEntry(p, mk('e' + i, 100));
    expect(p.length).toBe(50);
    expect(p.includes(first)).toBe(false);
  });
  it('large book keeps 6', () => {
    const big = 'x'.repeat(1_900_000);
    const e = (l: string) => createHistoryEntry(l, { rawText: big } as unknown as AppState);
    let p: HistoryEntry[] = [];
    for (let i = 0; i < 10; i++) p = pushEntry(p, e('t' + i));
    expect(p.length).toBe(6);
  });
  it('protects latest import', () => {
    const big = 'x'.repeat(1_900_000);
    const e = (l: string) => createHistoryEntry(l, { rawText: big } as unknown as AppState);
    const imp = e('Imported Scrivener project');
    let p = pushEntry([], imp);
    for (let i = 0; i < 20; i++) p = pushEntry(p, e('t' + i));
    expect(p.includes(imp)).toBe(true);
    expect(p.length).toBeLessThanOrEqual(7);
  });
  it('explicit max respected', () => {
    let p: HistoryEntry[] = [];
    for (let i = 0; i < 10; i++) p = pushEntry(p, mk('t' + i, 10), 3);
    expect(p.length).toBe(3);
  });
});
