import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AppContent } from '../dovepress/App';
import { AppProvider } from '../dovepress/store';
import { DEFAULT_THEMES } from '../dovepress/themes';

const RAW = '# Chapter One\n\nFirst para.\n\n# Chapter Two\n\nSecond para.\n';

function seed(activePanel = 'manuscript') {
  localStorage.setItem(
    'dovepress-state',
    JSON.stringify({
      frontMatter: { title: 'Test Book', author: 'A. Writer' },
      chapters: [
        { id: 'c1', title: 'Chapter One', content: 'First para.', order: 0 },
        { id: 'c2', title: 'Chapter Two', content: 'Second para.', order: 1 },
      ],
      cover: null,
      series: [],
      themes: DEFAULT_THEMES,
      activeThemeId: 'modern-minimal',
      books: [{ id: 'book-1', title: 'Test Book', rawText: RAW }],
      activeBookId: 'book-1',
      viewMode: 'scroll',
      deviceMode: 'print',
      activePanel,
      rawText: RAW,
      isSaving: false,
      lastSaved: 0,
      setupDone: true,
    }),
  );
}

function renderWorkspace() {
  return render(
    <AppProvider>
      <AppContent />
    </AppProvider>,
  );
}

async function workspaceReady() {
  await waitFor(() => {
    const main = document.querySelector('main');
    if (!main || (main.textContent ?? '').includes('Loading...')) {
      throw new Error('panel still loading');
    }
  });
}

function tab(name: string): HTMLButtonElement {
  const header = document.querySelector('header');
  if (!header) throw new Error('workspace <header> was not rendered');
  return within(header as HTMLElement).getByRole('button', { name }) as HTMLButtonElement;
}

describe('tabs + shell redesign (Steps 3-4)', () => {
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('shows Write · Chapters · Design · Read + Export, no old labels', async () => {
    seed();
    renderWorkspace();
    await workspaceReady();
    for (const label of ['Write', 'Chapters', 'Design', 'Read', 'Export']) {
      expect(tab(label)).toBeTruthy();
    }
    expect(screen.queryByRole('button', { name: 'Text Editor' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Themes' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Preview' })).toBeNull();
    // No status rail: no chapter-count strip, no truncated theme name.
    expect(screen.queryByText(/CHAPTERS ·/)).toBeNull();
  });

  it('each tab renders its panel', async () => {
    seed();
    renderWorkspace();
    await workspaceReady();
    expect(document.querySelector('main textarea')).not.toBeNull(); // Write
    fireEvent.click(tab('Chapters'));
    await waitFor(
      () => expect(screen.getByRole('heading', { name: 'Chapters' })).toBeTruthy(),
      { timeout: 10000 },
    );
    fireEvent.click(tab('Design'));
    await waitFor(
      () => expect(screen.getByRole('heading', { name: 'Choose a theme' })).toBeTruthy(),
      { timeout: 10000 },
    );
    fireEvent.click(tab('Read'));
    await waitFor(
      () => expect(screen.getByRole('heading', { name: 'Preview & Proofing' })).toBeTruthy(),
      { timeout: 10000 },
    );
    fireEvent.click(tab('Export'));
    await waitFor(
      () => expect(screen.getByText('Preflight Inspection')).toBeTruthy(),
      { timeout: 10000 },
    );
  });

  it('Design tab is highlighted on themes and cover; inner switch toggles them', async () => {
    seed('themes');
    renderWorkspace();
    await workspaceReady();
    expect(tab('Design').getAttribute('aria-current')).toBe('page');
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Choose a theme' })).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cover' }));
    expect(tab('Design').getAttribute('aria-current')).toBe('page');
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Cover Image' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Theme' }));
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Choose a theme' })).toBeTruthy(),
    );
  });

  it('Export → Write → Export renders the export panel again without crashing', async () => {
    seed('export');
    renderWorkspace();
    await workspaceReady();
    expect(screen.getByText('Preflight Inspection')).toBeTruthy();
    fireEvent.click(tab('Write'));
    expect(document.querySelector('main textarea')).not.toBeNull();
    fireEvent.click(tab('Export'));
    expect(screen.getByText('Preflight Inspection')).toBeTruthy();
  });

  it('undo/redo buttons live on Write only, with the empty-stack labels', async () => {
    seed('chapters');
    renderWorkspace();
    await workspaceReady();
    expect(screen.queryByRole('button', { name: /^Undo/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Redo/ })).toBeNull();
    fireEvent.click(tab('Write'));
    const undo = screen.getByRole('button', { name: /^Undo/ });
    const redo = screen.getByRole('button', { name: /^Redo/ });
    expect(undo.getAttribute('aria-label')).toBe('Undo — Nothing to undo yet');
    expect(redo.getAttribute('aria-label')).toBe('Redo — Nothing to redo yet');
    expect(undo.textContent).toContain('Nothing to undo yet');
    expect(undo.hasAttribute('disabled')).toBe(true);
  });

  it('book title renders in full, never truncated', async () => {
    seed();
    renderWorkspace();
    await workspaceReady();
    const title = screen.getByText('Test Book');
    expect(title).toBeTruthy();
    expect(title.className).not.toContain('truncate');
  });
});
