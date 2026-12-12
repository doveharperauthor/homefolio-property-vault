import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { AppProvider } from '../dovepress/store';
import { AppContent } from '../dovepress/App';
import { DEFAULT_THEMES } from '../dovepress/themes';

const FONTS_DIR = join(process.cwd(), 'public', 'fonts');

// The "PDF: N pages" readout runs the real layout, which fetches /fonts/*.ttf.
// Serve them from disk (same stub as export-verify.test.ts); pass the rest through.
function stubFontFetch() {
  const realFetch = globalThis.fetch;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const at = url.lastIndexOf('/fonts/');
      if (at >= 0) {
        const buf = readFileSync(join(FONTS_DIR, url.slice(at + '/fonts/'.length)));
        return new Response(buf as unknown as BodyInit, { status: 200 });
      }
      return realFetch(input, init);
    }),
  );
}

function seed(viewMode: 'spread' | 'scroll', deviceMode: 'print' | 'tablet' | 'phone' | 'kindle' | 'print55' = 'print') {
  const chapters = Array.from({ length: 6 }, (_, i) => ({
    id: `ch-${i + 1}`,
    title: `Chapter ${i + 1}`,
    content: `Content for chapter ${i + 1}.`,
    order: i,
  }));
  const rawText = chapters.map((c) => `# ${c.title}\n\n${c.content}`).join('\n\n');
  const themes = DEFAULT_THEMES.map((t) =>
    t.id === 'modern-minimal' ? { ...t, rectoChapterStarts: false } : t,
  );
  localStorage.setItem(
    'dovepress-state',
    JSON.stringify({
      frontMatter: { title: 'Test Book', author: 'Test Author' },
      chapters,
      cover: null,
      series: [],
      themes,
      activeThemeId: 'modern-minimal',
      books: [{ id: 'book-1', title: 'Test Book', rawText }],
      activeBookId: 'book-1',
      viewMode,
      deviceMode,
      activePanel: 'preview',
      rawText,
      isSaving: false,
      lastSaved: 0,
      setupDone: true,
    }),
  );
}

async function openFullscreen() {
  render(
    <AppProvider>
      <AppContent />
    </AppProvider>,
  );
  await waitFor(() => {
    const main = document.querySelector('main');
    if (!main || (main.textContent ?? '').includes('Loading...')) {
      throw new Error('panel still loading');
    }
  });
  fireEvent.click(screen.getByRole('button', { name: /FULLSCREEN PROOFING/ }));
  const overlay = screen.getByRole('dialog', { name: 'Fullscreen proofing' });
  return overlay;
}

describe('fullscreen proofing page nav — Bug B', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it('spread seed still renders single pages: Next Page advances by 1', async () => {
    seed('spread', 'tablet');
    const overlay = await openFullscreen();
    const scope = within(overlay as HTMLElement);
    expect(scope.getByText(/Proof page 1 · /)).toBeInTheDocument();
    fireEvent.click(scope.getByText('Next Page ›'));
    expect(scope.getByText(/Proof page 2 · /)).toBeInTheDocument();
    fireEvent.click(scope.getByText('‹ Prev Page'));
    expect(scope.getByText(/Proof page 1 · /)).toBeInTheDocument();
  });

  it('Next Page disables at the last page', async () => {
    seed('spread', 'tablet');
    const overlay = await openFullscreen();
    const scope = within(overlay as HTMLElement);
    const next = scope.getByText('Next Page ›') as HTMLButtonElement;
    for (let i = 0; i < 20 && !next.disabled; i++) {
      fireEvent.click(next);
    }
    expect(next).toBeDisabled();
    expect(scope.getByText('Next Chap »')).toBeDisabled();
  });

  it('exposes the 4-button nav with the spec labels and classes', async () => {
    seed('spread', 'tablet');
    const overlay = await openFullscreen();
    const scope = within(overlay as HTMLElement);
    expect(scope.getByTestId('fullscreen-page-nav')).toBeInTheDocument();
    expect(scope.getByText('« Prev Chap').className).toContain('border-white');
    expect(scope.getByText('‹ Prev Page').className).toContain('border-white');
    expect(scope.getByText('Next Page ›').className).toContain('border-white');
    expect(scope.getByText('Next Chap »').className).toContain('border-white');
    expect(scope.getByText('« Prev Chap').className).toContain('text-[12px]');
    expect(scope.getByText('Next Chap »').className).toContain('text-[12px]');
    expect(scope.getByText('‹ Prev Page').className).toContain('text-[14px]');
    expect(scope.getByText('Next Page ›').className).toContain('text-[14px]');
    expect(scope.getByTestId('fullscreen-page-nav').className).toContain('grid-cols-[auto_1fr_1fr_auto]');
    expect(scope.queryByText('Next ›')).not.toBeInTheDocument();
    expect(scope.queryByText('‹ Previous')).not.toBeInTheDocument();
  });

  it('scroll mode: Next Page advances by 1', async () => {
    seed('scroll');
    const overlay = await openFullscreen();
    const scope = within(overlay as HTMLElement);
    expect(scope.getByText(/Proof page 1 · /)).toBeInTheDocument();
    fireEvent.click(scope.getByText('Next Page ›'));
    expect(scope.getByText(/Proof page 2 · /)).toBeInTheDocument();
  });

  it('long chapter on phone paginates into multiple pages, Next Page advances by 1 page', async () => {
    const longContent = Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1} ` + 'x'.repeat(60)).join('\n\n');
    const chapters = [{ id: 'ch-long', title: 'Chapter 1', content: longContent, order: 0 }];
    localStorage.setItem(
      'dovepress-state',
      JSON.stringify({
        frontMatter: { title: 'Test Book', author: 'Test Author' },
        chapters,
        cover: null,
        series: [],
        themes: DEFAULT_THEMES.map((t) =>
          t.id === 'modern-minimal' ? { ...t, rectoChapterStarts: false } : t,
        ),
        activeThemeId: 'modern-minimal',
        books: [{ id: 'book-1', title: 'Test Book', rawText: '' }],
        activeBookId: 'book-1',
        viewMode: 'scroll',
        deviceMode: 'phone',
        activePanel: 'preview',
        rawText: '',
        isSaving: false,
        lastSaved: 0,
        setupDone: true,
      }),
    );
    stubFontFetch();
    const overlay = await openFullscreen();
    const scope = within(overlay as HTMLElement);
    // Book length now comes from the PDF layout: "Counting…" during the 1s
    // debounce, then the real count.
    expect(scope.getByText(/Counting PDF pages/)).toBeInTheDocument();
    expect(scope.getByText(/Proof page 1 · /)).toBeInTheDocument();
    // Frame totals are no longer shown. Page 1 is front matter, so step to the
    // chapter's first proof page, then advance exactly one page and stay inside
    // Chapter 1. That shows the chapter spans more than one frame.
    let start = 0;
    for (let i = 0; i < 10; i++) {
      const text = scope.getByText(/Proof page \d+ · /).textContent ?? '';
      if (text.includes('Chapter 1')) {
        start = Number(/Proof page (\d+)/.exec(text)?.[1]);
        break;
      }
      fireEvent.click(scope.getByText('Next Page ›'));
    }
    expect(start).toBeGreaterThan(0);
    fireEvent.click(scope.getByText('Next Page ›'));
    expect(scope.getByText(new RegExp(`Proof page ${start + 1} · Chapter 1 · `))).toBeInTheDocument();
    const pdfLine = await waitFor(() => scope.getByText(/PDF: \d+ pages at 6x9/), { timeout: 15_000 });
    expect(Number(/PDF: (\d+) pages/.exec(pdfLine.textContent ?? '')?.[1])).toBeGreaterThan(1);
  }, 20_000);

  it('chapter heading renders only on the first proof page, not page 2', async () => {
    const longContent = Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1} ` + 'x'.repeat(60)).join('\n\n');
    const chapters = [{ id: 'ch-long', title: 'Chapter 1', content: longContent, order: 0 }];
    localStorage.setItem(
      'dovepress-state',
      JSON.stringify({
        frontMatter: { title: 'Test Book', author: 'Test Author' },
        chapters,
        cover: null,
        series: [],
        themes: DEFAULT_THEMES.map((t) =>
          t.id === 'modern-minimal' ? { ...t, rectoChapterStarts: false } : t,
        ),
        activeThemeId: 'modern-minimal',
        books: [{ id: 'book-1', title: 'Test Book', rawText: '' }],
        activeBookId: 'book-1',
        viewMode: 'scroll',
        deviceMode: 'phone',
        activePanel: 'preview',
        rawText: '',
        isSaving: false,
        lastSaved: 0,
        setupDone: true,
      }),
    );
    const overlay = await openFullscreen();
    const scope = within(overlay as HTMLElement);
    // Page 1 is a front-matter page: step forward until the footer shows the
    // chapter, i.e. we are on the chapter's first proof page.
    for (let i = 0; i < 10; i++) {
      const footer = scope.getByText(/Proof page \d+ · /);
      if ((footer.textContent ?? '').includes('Chapter 1')) break;
      fireEvent.click(scope.getByText('Next Page ›'));
    }
    expect(scope.getByRole('heading', { name: 'Chapter One' })).toBeInTheDocument();
    fireEvent.click(scope.getByText('Next Page ›'));
    expect(scope.queryByRole('heading', { name: 'Chapter One' })).not.toBeInTheDocument();
    // Still inside Chapter 1: page 1 → page 2 of the same chapter.
    expect(scope.getByText(/Proof page \d+ · Chapter 1 · /)).toBeInTheDocument();
  });

  it('Prev Chap jumps to page 1 of the previous chapter (Ch4 → Ch3)', async () => {
    seed('scroll');
    const overlay = await openFullscreen();
    const scope = within(overlay as HTMLElement);
    for (let i = 0; i < 4; i++) {
      fireEvent.click(scope.getByText('Next Chap »'));
    }
    const ch4Footer = scope.getByText(/Proof page \d+ · /);
    expect(ch4Footer.textContent ?? '').toContain('Chapter 4');
    fireEvent.click(scope.getByText('« Prev Chap'));
    expect(scope.getByText(/Proof page \d+ · Chapter 3 · /)).toBeInTheDocument();
    fireEvent.click(scope.getByText('‹ Prev Page'));
    expect(scope.getByText(/Proof page \d+ · Chapter 2 · /)).toBeInTheDocument();
  });

  it('Next Chap jumps to page 1 of the next chapter (Ch2 → Ch3)', async () => {
    seed('scroll');
    const overlay = await openFullscreen();
    const scope = within(overlay as HTMLElement);
    fireEvent.click(scope.getByText('Next Chap »'));
    fireEvent.click(scope.getByText('Next Chap »'));
    const ch2Footer = scope.getByText(/Proof page \d+ · /);
    expect(ch2Footer.textContent ?? '').toContain('Chapter 2');
    fireEvent.click(scope.getByText('Next Chap »'));
    expect(scope.getByText(/Proof page \d+ · Chapter 3 · /)).toBeInTheDocument();
    fireEvent.click(scope.getByText('‹ Prev Page'));
    expect(scope.getByText(/Proof page \d+ · Chapter 2 · /)).toBeInTheDocument();
  });

  it('Prev Chap disabled on the first chapter and in front matter', async () => {
    seed('scroll');
    const overlay = await openFullscreen();
    const scope = within(overlay as HTMLElement);
    expect(scope.getByText('« Prev Chap')).toBeDisabled();
    expect(scope.getByText('‹ Prev Page')).toBeDisabled();
    fireEvent.click(scope.getByText('Next Chap »'));
    expect(scope.getByText('« Prev Chap')).toBeDisabled();
    expect(scope.getByText('‹ Prev Page')).not.toBeDisabled();
  });

  it('single page in every device mode, even with spread seeded', async () => {
    const devices: Array<{ mode: 'phone' | 'tablet' | 'kindle' | 'print' | 'print55'; single: number; double: number }> = [
      { mode: 'phone', single: 390, double: 780 },
      { mode: 'tablet', single: 768, double: 1536 },
      { mode: 'kindle', single: 600, double: 1200 },
      { mode: 'print', single: 432, double: 864 },
      { mode: 'print55', single: 396, double: 792 },
    ];
    for (const { mode, single, double } of devices) {
      cleanup();
      localStorage.clear();
      seed('spread', mode);
      const overlay = await openFullscreen();
      const scope = within(overlay as HTMLElement);
      const singleEl = Array.from(overlay.querySelectorAll('[style]')).find(
        (el) => (el as HTMLElement).style.width === `${single}px`,
      );
      expect(singleEl).toBeDefined();
      const doubleEl = Array.from(overlay.querySelectorAll('[style]')).find(
        (el) => (el as HTMLElement).style.width === `${double}px`,
      );
      expect(doubleEl).toBeUndefined();
      expect(scope.getByText(/Proof page 1 · /)).toBeInTheDocument();
      fireEvent.click(scope.getByText('Next Page ›'));
      expect(scope.getByText(/Proof page 2 · /)).toBeInTheDocument();
    }
  });

  it('Prev Chap from back matter lands on the last chapter, page 1', async () => {
    const chapters = Array.from({ length: 6 }, (_, i) => ({
      id: `ch-${i + 1}`,
      title: `Chapter ${i + 1}`,
      content: `Content for chapter ${i + 1}.`,
      order: i,
    }));
    localStorage.setItem(
      'dovepress-state',
      JSON.stringify({
        frontMatter: { title: 'Test Book', author: 'Test Author', aboutAuthor: 'The author lives by the sea and writes at dawn.' },
        chapters,
        cover: null,
        series: [],
        themes: DEFAULT_THEMES.map((t) =>
          t.id === 'modern-minimal' ? { ...t, rectoChapterStarts: false } : t,
        ),
        activeThemeId: 'modern-minimal',
        books: [{ id: 'book-1', title: 'Test Book', rawText: '' }],
        activeBookId: 'book-1',
        viewMode: 'scroll',
        deviceMode: 'phone',
        activePanel: 'preview',
        rawText: '',
        isSaving: false,
        lastSaved: 0,
        setupDone: true,
      }),
    );
    const overlay = await openFullscreen();
    const scope = within(overlay as HTMLElement);
    // Page forward until the About the Author back-matter page is on screen.
    for (let i = 0; i < 20; i++) {
      if (scope.queryByText(/lives by the sea/)) break;
      fireEvent.click(scope.getByText('Next Page ›'));
    }
    expect(scope.getByText(/lives by the sea/)).toBeInTheDocument();
    // Prev Chap from back matter must land on Chapter 6 (the last chapter),
    // not skip it for Chapter 5.
    fireEvent.click(scope.getByText('« Prev Chap'));
    expect(scope.getByText(/Proof page \d+ · Chapter 6 · /)).toBeInTheDocument();
    // Prove it is page 1 of Chapter 6: one page back is Chapter 5.
    fireEvent.click(scope.getByText('‹ Prev Page'));
    expect(scope.getByText(/Proof page \d+ · Chapter 5 · /)).toBeInTheDocument();
  });

  it('Next Chap disabled on the final chapter first page, not just the last page', async () => {
    const longContent = Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1} ` + 'x'.repeat(60)).join('\n\n');
    const chapters = Array.from({ length: 5 }, (_, i) => ({
      id: `ch-${i + 1}`,
      title: `Chapter ${i + 1}`,
      content: `Content for chapter ${i + 1}.`,
      order: i,
    }));
    chapters.push({ id: 'ch-6', title: 'Chapter 6', content: longContent, order: 5 });
    localStorage.setItem(
      'dovepress-state',
      JSON.stringify({
        frontMatter: { title: 'Test Book', author: 'Test Author' },
        chapters,
        cover: null,
        series: [],
        themes: DEFAULT_THEMES.map((t) =>
          t.id === 'modern-minimal' ? { ...t, rectoChapterStarts: false } : t,
        ),
        activeThemeId: 'modern-minimal',
        books: [{ id: 'book-1', title: 'Test Book', rawText: '' }],
        activeBookId: 'book-1',
        viewMode: 'scroll',
        deviceMode: 'phone',
        activePanel: 'preview',
        rawText: '',
        isSaving: false,
        lastSaved: 0,
        setupDone: true,
      }),
    );
    const overlay = await openFullscreen();
    const scope = within(overlay as HTMLElement);
    for (let i = 0; i < 6; i++) {
      fireEvent.click(scope.getByText('Next Chap »'));
    }
    expect(scope.getByText(/Proof page \d+ · Chapter 6 · /)).toBeInTheDocument();
    // No later chapter exists, so Next Chap is disabled even though Chapter 6
    // still has pages after this one.
    expect(scope.getByText('Next Chap »')).toBeDisabled();
    expect(scope.getByText('Next Page ›')).not.toBeDisabled();
  });
});
