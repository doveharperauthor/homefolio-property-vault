import { describe, it, expect } from 'vitest';
import { diffEntryDetail, formatHistoryDetail } from '../dovepress/historyDetail';
import type { AppState } from '../dovepress/types';

function mk(rawText: string, chapters: { id: string; title: string; content: string }[]): AppState {
  return { rawText, chapters } as unknown as AppState;
}

describe('historyDetail', () => {
  it('8a. word delta +42', () => {
    const older = mk('one '.repeat(10), []);
    const newer = mk('one '.repeat(52), []);
    const d = diffEntryDetail(older, newer);
    expect(d.wordDelta).toBe(42);
    expect(formatHistoryDetail(d)).toContain('+42 words');
  });

  it('8b. word delta -18', () => {
    const older = mk('one '.repeat(30), []);
    const newer = mk('one '.repeat(12), []);
    const d = diffEntryDetail(older, newer);
    expect(d.wordDelta).toBe(-18);
    expect(formatHistoryDetail(d)).toContain('-18 words');
  });

  it('8c. identical word count omits wordDelta', () => {
    const older = mk('same text here', []);
    const newer = mk('same text here', []);
    const d = diffEntryDetail(older, newer);
    expect(d.wordDelta).toBeUndefined();
    expect(formatHistoryDetail(d)).not.toContain('words');
  });

  it('8d. exactly one chapter changed shows its title', () => {
    const older = mk('', [
      { id: 'a', title: 'Alpha', content: 'old alpha' },
      { id: 'b', title: 'Beta', content: 'beta content' },
    ]);
    const newer = mk('', [
      { id: 'a', title: 'Alpha', content: 'new alpha' },
      { id: 'b', title: 'Beta', content: 'beta content' },
    ]);
    const d = diffEntryDetail(older, newer);
    expect(d.chapterName).toBe('Alpha');
    expect(formatHistoryDetail(d)).toContain('Ch. Alpha');
  });

  it('8e. two chapters changed omits chapterName', () => {
    const older = mk('', [
      { id: 'a', title: 'Alpha', content: 'old alpha' },
      { id: 'b', title: 'Beta', content: 'old beta' },
    ]);
    const newer = mk('', [
      { id: 'a', title: 'Alpha', content: 'new alpha' },
      { id: 'b', title: 'Beta', content: 'new beta' },
    ]);
    const d = diffEntryDetail(older, newer);
    expect(d.chapterName).toBeUndefined();
    expect(formatHistoryDetail(d)).not.toContain('Ch.');
  });

  it('8f. rename-only (title changed, content same) still shown', () => {
    const older = mk('', [{ id: 'a', title: 'Old Name', content: 'same content' }]);
    const newer = mk('', [{ id: 'a', title: 'New Name', content: 'same content' }]);
    const d = diffEntryDetail(older, newer);
    expect(d.chapterName).toBe('New Name');
  });

  it('8g. redo-side sign is opposite of undo-side sign for the same pair', () => {
    const entryState = mk('one '.repeat(5), []);
    const neighbourState = mk('one '.repeat(20), []);

    const undoSide = diffEntryDetail(entryState, neighbourState);
    const redoSide = diffEntryDetail(neighbourState, entryState);

    expect(undoSide.wordDelta).toBe(15);
    expect(redoSide.wordDelta).toBe(-15);
    expect(undoSide.wordDelta).toBe(-(redoSide.wordDelta as number));
  });
});
