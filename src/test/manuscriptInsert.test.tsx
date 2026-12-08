import { type Dispatch } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AppProvider, useAppDispatch, useAppState, type AppAction } from '../dovepress/store';
import ManuscriptPanel from '../dovepress/panels/ManuscriptPanel';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { detectChapters } from '../dovepress/chapterDetector';

const RAW = '# Chapter One\n\nFirst para.\n\n# Chapter Two\n\nSecond para.\n';
const RAW_VERSE =
  '# Chapter One\n\nFirst para.\n\n```verse\nRoses are red\nViolets are blue\n```\n\n# Chapter Two\n\nSecond para.\n';
const RAW_OPEN_VERSE = '# Chapter One\n\n```verse\nRoses are red\n';

function seed(rawText: string) {
  const state = {
    frontMatter: { title: 'Test Book', author: 'A. Writer' },
    chapters: detectChapters(rawText),
    cover: null,
    series: [],
    themes: DEFAULT_THEMES,
    activeThemeId: 'modern-minimal',
    books: [{ id: 'book-1', title: 'Test Book', rawText, chapters: detectChapters(rawText) }],
    activeBookId: 'book-1',
    viewMode: 'scroll',
    deviceMode: 'print',
    activePanel: 'manuscript',
    rawText,
    isSaving: false,
    lastSaved: 0,
  };
  localStorage.setItem('dovepress-state', JSON.stringify(state));
}

function renderPanel(rawText: string = RAW) {
  seed(rawText);
  return render(
    <AppProvider>
      <DispatchProbe />
      <ManuscriptPanel />
    </AppProvider>,
  );
}

// Exposes the store dispatch to the test body for driving state the UI
// cannot reach directly (reorders, text-only updates without a re-parse).
const dispatchRef: { current: Dispatch<AppAction> | null } = { current: null };
function DispatchProbe() {
  const dispatch = useAppDispatch();
  dispatchRef.current = dispatch;
  return null;
}

function textboxes(): HTMLTextAreaElement[] {
  return screen.getAllByRole('textbox') as HTMLTextAreaElement[];
}

function manuscript(): HTMLTextAreaElement {
  const found = textboxes().find((box) => box.value.includes('# Chapter One'));
  if (!found) throw new Error('manuscript textarea not found');
  return found;
}

function statusText(): string {
  return screen
    .queryAllByRole('status')
    .map((node) => node.textContent ?? '')
    .join(' | ');
}

function bodyText(): string {
  return document.body.textContent ?? '';
}

function insertPoemAtEndOfChapterOne() {
  const ta = manuscript();
  const splitAt = ta.value.indexOf('# Chapter Two');
  const caret = splitAt > 0 ? splitAt - 1 : ta.value.length;
  fireEvent.focus(ta);
  ta.setSelectionRange(caret, caret);
  fireEvent.select(ta);
  fireEvent.click(ta);

  // Step 7 redesign: one tap inserts the example poem at the caret.
  fireEvent.click(screen.getByRole('button', { name: 'Insert…' }));
  fireEvent.click(screen.getByRole('button', { name: /Poem/ }));
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe('ManuscriptPanel insert flow', () => {
  it('renders the Insert button', () => {
    renderPanel();
    expect(screen.getByRole('button', { name: 'Insert…' })).toBeTruthy();
    expect(screen.getByText(/manuscript text/i)).toBeTruthy();
  });

  it('inserts a verse block at the remembered caret inside Chapter One', () => {
    renderPanel();
    insertPoemAtEndOfChapterOne();

    const value = manuscript().value;
    const parts = value.split('# Chapter Two');
    const chapterOne = parts[0] ?? '';
    const chapterTwo = parts[1] ?? '';

    expect(chapterOne).toContain('```verse');
    expect(chapterOne).toContain('First line of your poem');
    expect(chapterTwo).not.toContain('First line of your poem');
    expect(screen.getByText('Poem added — Undo')).toBeTruthy();
  });

  it('lists the inserted poem in the chapter block list with its first line', () => {
    renderPanel();
    insertPoemAtEndOfChapterOne();

    const heading = screen.getByText(/blocks in this chapter/i);
    const container = heading.parentElement?.parentElement ?? heading.parentElement ?? heading;
    const text = container.textContent ?? '';

    expect(text.toUpperCase()).toContain('POEM');
    expect(text.toLowerCase()).toContain('first line of your poem');
  });

  it('rejects an edit that deletes a fence marker line', () => {
    renderPanel(RAW_VERSE);
    const ta = manuscript();
    const before = ta.value;

    fireEvent.change(ta, { target: { value: before.replace('```verse\n', '') } });

    expect(manuscript().value).toBe(before);
    expect(statusText()).toMatch(/marker lines can.t be deleted/i);
  });

  it('allows an edit that deletes an ordinary line', () => {
    renderPanel(RAW);
    const ta = manuscript();
    const before = ta.value;
    const after = before.replace('Second para.\n', '');

    expect(after).not.toBe(before);
    fireEvent.change(ta, { target: { value: after } });
    expect(manuscript().value).toBe(after);
  });

  it('warns about an unclosed poem fence with its line number', () => {
    renderPanel(RAW_OPEN_VERSE);
    const openerLine =
      RAW_OPEN_VERSE.split('\n').findIndex((line) => line.trim() === '```verse') + 1;

    const text = bodyText();
    expect(text).toMatch(/This poem has no ending line\.\s*Fix it\?/);
    expect(text).toContain(`Line ${openerLine}`);
  });

  it('shows no unclosed-fence warning for a closed verse block', () => {
    renderPanel(RAW_VERSE);
    expect(bodyText()).not.toMatch(/has no ending line/i);
  });

  it('adds an opening quote from the manuscript panel and shows it on the grey line', async () => {
    renderPanel(RAW);

    const ta = document.querySelector('textarea');
    if (!(ta instanceof HTMLTextAreaElement)) throw new Error('no textarea');
    fireEvent.focus(ta);
    ta.setSelectionRange(5, 5);
    fireEvent.click(ta);

    const line = screen.getByText(/Opening quote: none set/i);
    expect(line.textContent).toContain('tap to add');

    fireEvent.click(line);
    fireEvent.change(screen.getByPlaceholderText('Quote text'), { target: { value: 'Be kind.' } });
    fireEvent.change(screen.getByPlaceholderText('Optional'), { target: { value: 'Plato' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await screen.findByText(/Saved ✓/);
    await screen.findByText(/Opening quote: "Be kind\."/i);
  });

  it('cancels the opening quote editor without saving', () => {
    renderPanel(RAW);

    fireEvent.click(screen.getByText(/Opening quote: none set/i));
    fireEvent.change(screen.getByPlaceholderText('Quote text'), { target: { value: 'Be kind.' } });
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));

    expect(screen.getByText(/Opening quote: none set/i)).toBeTruthy();
    expect(screen.queryByText(/Opening quote: "Be kind\."/i)).toBeNull();
  });

  it('shows the detected opening quote for the chapter at the cursor', () => {
    renderPanel('# Chapter One\n> "Be kind." — Plato\n\nFirst para.\n\n# Chapter Two\n\nSecond para.\n');

    expect(screen.getByText(/Opening quote: "Be kind\."/i)).toBeTruthy();
    expect(screen.queryByText(/Opening quote: none set/i)).toBeNull();
  });
});

describe('ManuscriptPanel Opus fix round', () => {
  it('typing still works after a rejected fence-line deletion (no frozen editor)', () => {
    renderPanel(RAW_VERSE);
    const ta = manuscript();
    const before = ta.value;

    fireEvent.change(ta, { target: { value: before.replace('```verse\n', '') } });
    expect(manuscript().value).toBe(before);
    expect(statusText()).toMatch(/marker lines can.t be deleted/i);

    // The DOM value was restored, so the next keystroke applies cleanly.
    fireEvent.change(ta, { target: { value: before + '\nTyped after rejection.' } });
    expect(manuscript().value).toContain('Typed after rejection.');
  });

  it('a prose line mentioning a chapter title does not shift the block list', () => {
    const doc =
      '# Chapter One\n\n```verse\nPoem one\n```\n\nI loved Chapter One.\n\n# Chapter Two\n\nSecond para.\n';
    renderPanel(doc);
    const ta = manuscript();
    // Cursor after the prose mention, still inside Chapter One.
    const caret = ta.value.indexOf('I loved Chapter One.') + 'I loved Chapter One.'.length;
    fireEvent.focus(ta);
    ta.setSelectionRange(caret, caret);
    fireEvent.select(ta);
    fireEvent.click(ta);

    const heading = screen.getByText(/blocks in this chapter/i);
    const container = heading.parentElement?.parentElement ?? heading.parentElement ?? heading;
    const text = container.textContent ?? '';
    expect(text.toUpperCase()).toContain('POEM');
    expect(text.toLowerCase()).toContain('poem one');
  });

  it('cursor before the first heading shows only the first chapter blocks', () => {
    const doc =
      'A note before the book.\n\n# Chapter One\n\n```verse\nPoem one\n```\n\n# Chapter Two\n\n```verse\nPoem two\n```\n\nSecond para.\n';
    renderPanel(doc);
    // cursorPos starts at 0 (before the first heading).
    const heading = screen.getByText(/blocks in this chapter/i);
    const container = heading.parentElement ?? heading;
    const text = container.textContent ?? '';
    expect(text.toLowerCase()).toContain('poem one');
    expect(text.toLowerCase()).not.toContain('poem two');
  });

  it('saving an epigraph keeps text typed in the textarea', async () => {
    renderPanel(RAW);
    const ta = manuscript();
    fireEvent.change(ta, { target: { value: ta.value + '\n\nNew typed line.' } });
    expect(manuscript().value).toContain('New typed line.');

    fireEvent.click(screen.getByText(/Opening quote: none set/i));
    fireEvent.change(screen.getByPlaceholderText('Quote text'), { target: { value: 'Be kind.' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await screen.findByText(/Saved ✓/);
    expect(manuscript().value).toContain('New typed line.');
    expect(manuscript().value).toContain('"Be kind."');
  });

  it('an open epigraph editor survives the cursor leaving every chapter', () => {
    renderPanel(RAW);
    fireEvent.click(screen.getByText(/Opening quote: none set/i));
    fireEvent.change(screen.getByPlaceholderText('Quote text'), { target: { value: 'Be kind.' } });

    // Clear the whole manuscript: the cursor chapter no longer resolves.
    const ta = manuscript();
    fireEvent.change(ta, { target: { value: '' } });

    expect(screen.getByPlaceholderText('Quote text')).toBeTruthy();
    expect((screen.getByPlaceholderText('Quote text') as HTMLInputElement).value).toBe('Be kind.');
    expect(screen.getByRole('button', { name: /^save$/i })).toBeTruthy();
  });

  it('epigraph line renders for a manuscript with no headings', async () => {
    // No headings at all: the opening-quote line must still render (it used
    // to vanish because the cursor chapter resolved to null), and the editor
    // must open and save against the single fallback chapter.
    const withoutQuote = 'Body text, no headings, no epigraph.\n';
    renderPanel(withoutQuote);
    expect(screen.getByText(/Opening quote: none set/i)).toBeTruthy();

    fireEvent.click(screen.getByText(/Opening quote: none set/i));
    fireEvent.change(screen.getByPlaceholderText('Quote text'), { target: { value: 'Be kind.' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await screen.findByText(/Saved ✓/);
    expect(screen.getByText(/Opening quote: "Be kind\."/i)).toBeTruthy();
    cleanup();

    // A leading `> ...` line in heading-less text stays in the body (the
    // no-heading fallback does not parse epigraphs), but the line still renders.
    const withQuote = '> "A quote" — Someone\n\nBody text, no headings at all.\n';
    renderPanel(withQuote);
    expect(screen.getByText(/Opening quote: none set/i)).toBeTruthy();
  });
});

describe('ManuscriptPanel Opus fix round 2', () => {
  it('epigraph line follows the cursor chapter after a reorder, not the state index', () => {
    const raw =
      '# Chapter One\n\nFirst para.\n\n# Chapter Two\n> "Second quote." — Someone\n\nSecond para.\n';
    seed(raw);
    const seeded = JSON.parse(localStorage.getItem('dovepress-state') ?? '{}') as {
      chapters: { id: string; title: string }[];
    };
    const oneId = seeded.chapters.find((c) => c.title === 'Chapter One')?.id;
    const twoId = seeded.chapters.find((c) => c.title === 'Chapter Two')?.id;
    if (!oneId || !twoId) throw new Error('seeded chapters not found');
    render(
      <AppProvider>
        <DispatchProbe />
        <ManuscriptPanel />
      </AppProvider>,
    );
    // Move Chapter Two above Chapter One in the store order; the text is unchanged.
    act(() => {
      dispatchRef.current?.({ type: 'REORDER_CHAPTERS', payload: { newOrder: [twoId, oneId] } });
    });

    const ta = manuscript();
    const caret = ta.value.indexOf('Second para.');
    fireEvent.focus(ta);
    ta.setSelectionRange(caret, caret);
    fireEvent.select(ta);
    fireEvent.click(ta);

    // The cursor is in Chapter Two's text, so its quote shows — not Chapter One's.
    expect(screen.getByText(/Opening quote: "Second quote\."/i)).toBeTruthy();
  });

  it('saves the quote to the chapter named on the editor when the live list has one more chapter', () => {
    renderPanel(RAW);
    const ta = manuscript();
    // Cursor inside Chapter Two, then open its editor.
    const caret = ta.value.indexOf('Second para.');
    fireEvent.focus(ta);
    ta.setSelectionRange(caret, caret);
    fireEvent.select(ta);
    fireEvent.click(ta);
    fireEvent.click(screen.getByText(/Opening quote: none set/i));
    fireEvent.change(screen.getByPlaceholderText('Quote text'), { target: { value: 'Be kind.' } });

    // A heading was typed above Chapter Two in the text but the chapter list
    // has not been re-parsed yet: live text has 3 chapters, state still has 2.
    const diverged =
      '# Chapter One\n\nFirst para.\n\n# New Chapter\n\nNew text.\n\n# Chapter Two\n\nSecond para.\n';
    act(() => {
      dispatchRef.current?.({ type: 'SET_RAW_TEXT', payload: diverged });
    });
    expect(screen.getByPlaceholderText('Quote text')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    // The editor closes on save; the quote lands under Chapter Two in the
    // text (not under the newer heading above it).
    expect(screen.queryByPlaceholderText('Quote text')).toBeNull();
    const value = manuscript().value;
    const twoSection = value.split('# Chapter Two')[1] ?? '';
    const newSection = (value.split('# New Chapter')[1] ?? '').split('# Chapter Two')[0] ?? '';
    expect(twoSection).toContain('"Be kind."');
    expect(newSection).not.toContain('"Be kind."');

    // The store chapter got the epigraph too, not just the serialised text.
    const stored = JSON.parse(localStorage.getItem('dovepress-state') ?? '{}') as {
      chapters: { title: string; epigraph?: string }[];
    };
    expect(stored.chapters.find((c) => c.title === 'Chapter Two')?.epigraph).toContain('Be kind.');
    expect(stored.chapters.find((c) => c.title === 'Chapter One')?.epigraph ?? '').not.toContain(
      'Be kind.',
    );
  });

  it('Insert modal names the fallback chapter for a manuscript with no headings', () => {
    renderPanel('Just some prose, no headings.\n\nMore prose.\n');
    fireEvent.click(screen.getByRole('button', { name: 'Insert…' }));
    const dialog = screen.getByRole('dialog', { name: 'Insert element' });
    expect(dialog.textContent).toContain('Chapter 1');
    expect(dialog.textContent).not.toContain('Manuscript');
  });

  it('restores the caret from the edit event after a rejected fence-line deletion', () => {
    renderPanel(RAW_VERSE);
    const ta = manuscript();
    const before = ta.value;
    const caret = before.indexOf('Roses are red');
    fireEvent.focus(ta);
    ta.setSelectionRange(caret, caret);

    fireEvent.change(ta, { target: { value: before.replace('```verse\n', '') } });

    expect(manuscript().value).toBe(before);
    expect(statusText()).toMatch(/marker lines can.t be deleted/i);
    // jsdom moves the caret to the end when the value is set, so the edit
    // event reports the end of the attempted text — the caret must be
    // restored there, not to the stale cursorPos (0: no click happened yet).
    expect(manuscript().selectionStart).toBe(before.replace('```verse\n', '').length);
  });

  it('closes the epigraph editor when its chapter heading is deleted', () => {
    renderPanel(RAW);
    const ta = manuscript();
    const caret = ta.value.indexOf('Second para.');
    fireEvent.focus(ta);
    ta.setSelectionRange(caret, caret);
    fireEvent.select(ta);
    fireEvent.click(ta);
    fireEvent.click(screen.getByText(/Opening quote: none set/i));
    fireEvent.change(screen.getByPlaceholderText('Quote text'), { target: { value: 'Be kind.' } });

    // Delete Chapter Two's heading line.
    fireEvent.change(ta, { target: { value: '# Chapter One\n\nFirst para.\n' } });

    expect(screen.queryByPlaceholderText('Quote text')).toBeNull();
    expect(screen.queryByRole('button', { name: /^save$/i })).toBeNull();
    expect(screen.getByText(/Opening quote: none set/i)).toBeTruthy();
  });
});

describe('ManuscriptPanel Opus fix round 3', () => {
  it('aborts the save when a same-title heading is typed above the target, keeping the typed quote', () => {
    renderPanel(RAW);
    const ta = manuscript();
    // Cursor inside Chapter Two, then open its editor.
    const caret = ta.value.indexOf('Second para.');
    fireEvent.focus(ta);
    ta.setSelectionRange(caret, caret);
    fireEvent.select(ta);
    fireEvent.click(ta);
    fireEvent.click(screen.getByText(/Opening quote: none set/i));
    fireEvent.change(screen.getByPlaceholderText('Quote text'), { target: { value: 'Be kind.' } });
    fireEvent.change(screen.getByPlaceholderText('Optional'), { target: { value: 'Plato' } });

    // A second '# Chapter Two' heading appears above the target in the live
    // text, but the chapter list has not been re-parsed yet: live has two
    // 'Chapter Two's, state still has one.
    const diverged =
      '# Chapter One\n\nFirst para.\n\n# Chapter Two\n\nNew text.\n\n# Chapter Two\n\nSecond para.\n';
    act(() => {
      dispatchRef.current?.({ type: 'SET_RAW_TEXT', payload: diverged });
    });
    expect(screen.getByPlaceholderText('Quote text')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    // Aborted: the editor stays open with the typed quote and author, the
    // message explains why, and nothing was written anywhere.
    expect(screen.getByPlaceholderText('Quote text')).toBeTruthy();
    expect((screen.getByPlaceholderText('Quote text') as HTMLInputElement).value).toBe('Be kind.');
    expect((screen.getByPlaceholderText('Optional') as HTMLInputElement).value).toBe('Plato');
    expect(statusText()).toMatch(/couldn't save that quote/i);
    expect(manuscript().value).not.toContain('"Be kind."');
    const stored = JSON.parse(localStorage.getItem('dovepress-state') ?? '{}') as {
      chapters: { title: string; epigraph?: string }[];
    };
    expect(stored.chapters.every((c) => !(c.epigraph ?? '').includes('Be kind.'))).toBe(true);
  });

  it('still aborts a retry after the lists sync, when the recorded occurrence has shifted', () => {
    renderPanel(RAW);
    const ta = manuscript();
    const caret = ta.value.indexOf('Second para.');
    fireEvent.focus(ta);
    ta.setSelectionRange(caret, caret);
    fireEvent.select(ta);
    fireEvent.click(ta);
    fireEvent.click(screen.getByText(/Opening quote: none set/i));
    fireEvent.change(screen.getByPlaceholderText('Quote text'), { target: { value: 'Be kind.' } });

    const diverged =
      '# Chapter One\n\nFirst para.\n\n# Chapter Two\n\nNew text.\n\n# Chapter Two\n\nSecond para.\n';
    act(() => {
      dispatchRef.current?.({ type: 'SET_RAW_TEXT', payload: diverged });
    });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    expect(screen.getByPlaceholderText('Quote text')).toBeTruthy();

    // The re-parse catches up: live and state now agree with each other
    // (two 'Chapter Two's each), but the occurrence recorded at open has
    // shifted under the new heading, so a retry must still abort rather
    // than write the quote under the new heading.
    act(() => {
      dispatchRef.current?.({ type: 'SET_CHAPTERS', payload: detectChapters(diverged) });
    });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    expect(screen.getByPlaceholderText('Quote text')).toBeTruthy();
    expect((screen.getByPlaceholderText('Quote text') as HTMLInputElement).value).toBe('Be kind.');
    expect(manuscript().value).not.toContain('"Be kind."');
  });

  it('saves the quote to the renamed chapter when its heading is renamed while the editor is open', async () => {
    renderPanel(RAW);
    const ta = manuscript();
    const caret = ta.value.indexOf('Second para.');
    fireEvent.focus(ta);
    ta.setSelectionRange(caret, caret);
    fireEvent.select(ta);
    fireEvent.click(ta);
    fireEvent.click(screen.getByText(/Opening quote: none set/i));
    fireEvent.change(screen.getByPlaceholderText('Quote text'), { target: { value: 'Be kind.' } });

    // Rename Chapter Two's heading in the manuscript while the editor is
    // open, one keystroke at a time: handleTextChange re-parses on every
    // keystroke with fresh ids, so the target must survive every
    // intermediate state (e.g. '# Chapter Two R'), not just the final one.
    const suffix = ' Revised';
    for (let i = 1; i <= suffix.length; i++) {
      fireEvent.change(manuscript(), {
        target: {
          value: manuscript().value.replace(/^# Chapter Two.*$/m, '# Chapter Two' + suffix.slice(0, i)),
        },
      });
    }

    // The editor stays open (a rename is not a delete) with the typed quote.
    expect(screen.getByPlaceholderText('Quote text')).toBeTruthy();
    expect((screen.getByPlaceholderText('Quote text') as HTMLInputElement).value).toBe('Be kind.');

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await screen.findByText(/Saved ✓/);
    const text = manuscript().value;
    // Exactly one insertion, in the right place: not twice, not into
    // Chapter One, not under a recreated old heading, not after the body.
    expect(text.split('"Be kind."').length - 1).toBe(1);
    expect(text.split('# Chapter Two Revised')[0]).not.toContain('Be kind.');
    expect(text).not.toMatch(/^# Chapter Two$/m);
    const revised = text.split('# Chapter Two Revised')[1] ?? '';
    expect(revised.indexOf('"Be kind."')).toBeGreaterThan(-1);
    expect(revised.indexOf('"Be kind."')).toBeLessThan(revised.indexOf('Second para.'));
    const stored = JSON.parse(localStorage.getItem('dovepress-state') ?? '{}') as {
      chapters: { title: string; epigraph?: string }[];
    };
    expect(stored.chapters.find((c) => c.title === 'Chapter Two Revised')?.epigraph).toContain(
      'Be kind.',
    );
    // Exact stored list: no duplicate or leftover chapter, one epigraph only.
    expect(stored.chapters.map((c) => c.title)).toEqual(['Chapter One', 'Chapter Two Revised']);
    expect(stored.chapters.filter((c) => c.epigraph?.includes('Be kind.')).length).toBe(1);
  });
});

describe('ManuscriptPanel Opus fix round 4', () => {
  it('renaming the target still saves after a chapter is added elsewhere while the editor is open', async () => {
    renderPanel(RAW);
    const ta = manuscript();
    const caret = ta.value.indexOf('Second para.');
    fireEvent.focus(ta);
    ta.setSelectionRange(caret, caret);
    fireEvent.select(ta);
    fireEvent.click(ta);
    fireEvent.click(screen.getByText(/Opening quote: none set/i));
    fireEvent.change(screen.getByPlaceholderText('Quote text'), { target: { value: 'Be kind.' } });

    // A chapter is added elsewhere (target unchanged, only the total count
    // moves): the editor must stay open with the typed quote, not close.
    fireEvent.change(manuscript(), {
      target: { value: `${manuscript().value}\n# Chapter Three\n\nThird para.\n` },
    });
    expect(screen.getByPlaceholderText('Quote text')).toBeTruthy();
    expect((screen.getByPlaceholderText('Quote text') as HTMLInputElement).value).toBe('Be kind.');

    // Rename the target heading: with the stale-count bug the editor would
    // false-close here because the recorded count no longer matches.
    fireEvent.change(manuscript(), {
      target: { value: manuscript().value.replace('# Chapter Two', '# Chapter Two Revised') },
    });
    expect(screen.getByPlaceholderText('Quote text')).toBeTruthy();
    expect((screen.getByPlaceholderText('Quote text') as HTMLInputElement).value).toBe('Be kind.');

    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await screen.findByText(/Saved ✓/);
    const text = manuscript().value;
    expect(text.split('"Be kind."').length - 1).toBe(1);
    const revised = text.split('# Chapter Two Revised')[1] ?? '';
    expect(revised.indexOf('"Be kind."')).toBeGreaterThan(-1);
    expect(revised.indexOf('"Be kind."')).toBeLessThan(revised.indexOf('Second para.'));
    const stored = JSON.parse(localStorage.getItem('dovepress-state') ?? '{}') as {
      chapters: { title: string; epigraph?: string }[];
    };
    expect(stored.chapters.map((c) => c.title)).toEqual([
      'Chapter One',
      'Chapter Two Revised',
      'Chapter Three',
    ]);
    expect(stored.chapters.filter((c) => c.epigraph?.includes('Be kind.')).length).toBe(1);
  });
});

type StateRef = { current: ReturnType<typeof useAppState> | null };

function StateProbe({ stateRef }: { stateRef: StateRef }) {
  stateRef.current = useAppState();
  return null;
}

describe('typing preserves chapter metadata', () => {
  function seedWithMetadata() {
    localStorage.clear();
    seed(RAW);
    const stored = JSON.parse(localStorage.getItem('dovepress-state') ?? '{}');
    const ids: string[] = stored.chapters.map((c: { id: string }) => c.id);
    stored.chapters = stored.chapters.map((c: Record<string, unknown>, index: number) =>
      index === 0
        ? { ...c, partId: 'p1', headingImageId: 'img-1', includeInToc: false }
        : { ...c, headingImageId: 'img-2' },
    );
    stored.parts = [{ id: 'p1', title: 'Part One', number: 1, order: 0 }];
    localStorage.setItem('dovepress-state', JSON.stringify(stored));
    return ids;
  }

  function renderWithState() {
    const stateRef: StateRef = { current: null };
    render(
      <AppProvider>
        <StateProbe stateRef={stateRef} />
        <ManuscriptPanel />
      </AppProvider>,
    );
    return stateRef;
  }

  function typeText(value: string) {
    act(() => {
      fireEvent.change(manuscript(), { target: { value } });
    });
  }

  it('keeps metadata and id when one character is typed', () => {
    const ids = seedWithMetadata();
    const stateRef = renderWithState();

    typeText(RAW.replace('First para.', 'First para!'));

    const chapters = stateRef.current!.chapters;
    expect(chapters[0]!.id).toBe(ids[0]);
    expect(chapters[0]!.partId).toBe('p1');
    expect(chapters[0]!.headingImageId).toBe('img-1');
    expect(chapters[0]!.includeInToc).toBe(false);
  });

  it('keeps metadata when a heading is renamed', () => {
    const ids = seedWithMetadata();
    const stateRef = renderWithState();

    typeText(RAW.replace('# Chapter One', '# Opening'));

    const chapters = stateRef.current!.chapters;
    expect(chapters[0]!.id).toBe(ids[0]);
    expect(chapters[0]!.title).toBe('Opening');
    expect(chapters[0]!.partId).toBe('p1');
    expect(chapters[0]!.headingImageId).toBe('img-1');
  });

  it('does not move a deleted heading’s metadata onto the remaining chapter', () => {
    const ids = seedWithMetadata();
    const stateRef = renderWithState();

    typeText('# Chapter One\n\nFirst para.\n\nSecond para.\n');

    const chapters = stateRef.current!.chapters;
    expect(chapters).toHaveLength(1);
    expect(chapters[0]!.id).toBe(ids[0]);
    expect(chapters[0]!.partId).toBe('p1');
    expect(chapters.some((c) => c.headingImageId === 'img-2')).toBe(false);
  });
});
