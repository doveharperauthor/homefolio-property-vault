import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { AppProvider } from '../dovepress/store';
import { DEFAULT_THEMES } from '../dovepress/themes';
import ThemesPanel from '../dovepress/panels/ThemesPanel';

function seed() {
  localStorage.setItem(
    'dovepress-state',
    JSON.stringify({
      frontMatter: { title: 'Test Book', author: 'A. Writer' },
      chapters: [],
      cover: null,
      series: [],
      themes: DEFAULT_THEMES,
      activeThemeId: 'fantasy-high',
      books: [{ id: 'b1', title: 'Test Book' }],
      activeBookId: 'b1',
      viewMode: 'scroll',
      deviceMode: 'print',
      activePanel: 'themes',
      rawText: '',
      isSaving: false,
      lastSaved: 0,
    }),
  );
  render(
    <AppProvider>
      <ThemesPanel />
    </AppProvider>,
  );
}

describe('Heading image discoverability on presets', () => {
  beforeEach(() => {
    localStorage.clear();
    seed();
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('preset note tells David heading images need a custom copy', () => {
    expect(
      screen.getByText(/Select 'Custom Theme' to customize fonts.*heading images/),
    ).toBeInTheDocument();
  });

  it('making a custom copy unlocks the heading image controls', () => {
    fireEvent.click(screen.getByText('Custom Theme'));
    fireEvent.click(screen.getByText('Advanced Print & Geometry · Heading Image'));
    const chooseBtn = screen.getByText('CHOOSE HEADING IMAGE (BANNER / SPOT ART)');
    expect(chooseBtn).not.toBeDisabled();
  });
});
