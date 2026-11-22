import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import App from '../dovepress/App';
import ProjectSetup from '../dovepress/panels/ProjectSetup';
import { DesignPreview } from '../dovepress/components/DesignPreview';
import { AppProvider, appReducer } from '../dovepress/store';
import { parseProjectBackup, serializeProjectBackup } from '../dovepress/backup';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { SAMPLE_FRONT_MATTER } from '../dovepress/sample';
import type { AppState } from '../dovepress/types';

// Browser API boundary stubs (jsdom has no FontFace and no document.fonts).
// Nothing of our own is mocked: loadFont, the store and the reducer run for real.
// `check` returns false so the real loadFont path proceeds to FontFace construction.
class FakeFontFace {
  constructor(..._args: unknown[]) {}
  load() {
    return Promise.resolve(this);
  }
}
(globalThis as { FontFace?: unknown }).FontFace = FakeFontFace;
Object.defineProperty(document, 'fonts', {
  value: {
    add: () => {},
    check: () => false,
  },
  configurable: true,
});

const STORAGE_KEY = 'dovepress-state';

function makeState(overrides: Partial<AppState> = {}): AppState {
  return {
    frontMatter: { ...SAMPLE_FRONT_MATTER },
    chapters: [],
    cover: null,
    themes: DEFAULT_THEMES,
    activeThemeId: 'modern-minimal',
    series: [],
    books: [{
      id: 'default-book', title: 'My Novel', seriesId: null, seriesPosition: null,
      themeOverride: null, dropCapsOverride: null, bodyFontOverride: null,
      headingFontOverride: null, sceneBreakOrnamentOverride: null,
    }],
    activeBookId: 'default-book',
    viewMode: 'scroll',
    deviceMode: 'print',
    activePanel: 'manuscript',
    rawText: '',
    isSaving: false,
    lastSaved: 0,
    setupDone: true,
    darkMode: false,
    ...overrides,
  };
}

function seedStorage(state: AppState): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function resetDocumentTheme(): void {
  document.documentElement.classList.remove('dark');
  document.documentElement.style.colorScheme = '';
}

const THEME_TOGGLE_PATTERN = /dark mode|toggle theme/i;

beforeEach(() => {
  localStorage.clear();
  resetDocumentTheme();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  resetDocumentTheme();
});

describe('dark mode', () => {
  it('appReducer sets darkMode from the SET_DARK_MODE payload', () => {
    const base = makeState({ darkMode: false });

    const enabled = appReducer(base, { type: 'SET_DARK_MODE', payload: true });
    expect(enabled.darkMode).toBe(true);

    const disabled = appReducer(enabled, { type: 'SET_DARK_MODE', payload: false });
    expect(disabled.darkMode).toBe(false);
  });

  it('syncs the documentElement dark class and color-scheme with persisted darkMode', async () => {
    seedStorage(makeState({ darkMode: true, setupDone: true }));
    render(<App />);

    await waitFor(() => {
      expect(document.documentElement.classList.contains('dark')).toBe(true);
    });
    expect(document.documentElement.style.colorScheme).toBe('dark');

    cleanup();
    // NOTE: the 'dark' class is deliberately NOT removed here — the second
    // render must clear it via the real AppProvider effect. If that effect
    // only ever adds the class (never toggles it off), this assertion fails.
    seedStorage(makeState({ darkMode: false, setupDone: true }));
    render(<App />);

    await waitFor(() => {
      expect(document.documentElement.classList.contains('dark')).toBe(false);
    });
    expect(document.documentElement.style.colorScheme).toBe('light');
  });

  it('exposes Light/Dark workspace theme controls in the ProjectSetup Preferences card', async () => {
    seedStorage(makeState({ setupDone: false, darkMode: false }));
    render(
      <AppProvider>
        <ProjectSetup />
      </AppProvider>,
    );

    expect(screen.getByText('Preferences')).toBeTruthy();
    expect(
      screen.getByText(/Configure workspace and editor display settings/i),
    ).toBeTruthy();
    expect(screen.getByText(/Workspace theme/i)).toBeTruthy();

    const lightButton = screen.getByRole('button', { name: 'Light' });
    const darkButton = screen.getByRole('button', { name: 'Dark' });
    expect(lightButton.getAttribute('aria-pressed')).toBe('true');
    expect(darkButton.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(darkButton);

    // Real dispatch -> real reducer -> real AppProvider effect. If the button
    // dispatches nothing, no 'dark' class ever lands on documentElement.
    await waitFor(() => {
      expect(document.documentElement.classList.contains('dark')).toBe(true);
    });
    expect(darkButton.getAttribute('aria-pressed')).toBe('true');
    expect(lightButton.getAttribute('aria-pressed')).toBe('false');
  });

  it('keeps dark-mode controls out of the app header and nav', async () => {
    seedStorage(makeState({ setupDone: true, darkMode: false }));
    render(<App />);

    await waitFor(() => {
      expect(document.querySelector('header')).not.toBeNull();
    });
    const header = document.querySelector('header') as HTMLElement;

    const headerButtonNames = within(header)
      .queryAllByRole('button')
      .map((button) => button.getAttribute('aria-label') ?? button.textContent ?? '');
    expect(headerButtonNames.filter((name) => THEME_TOGGLE_PATTERN.test(name))).toEqual([]);

    const labelledButtons = Array.from(
      document.querySelectorAll('button[aria-label]'),
    ).map((button) => button.getAttribute('aria-label') ?? '');
    expect(labelledButtons.filter((name) => THEME_TOGGLE_PATTERN.test(name))).toEqual([]);
  });

  it('round-trips darkMode through project backups and defaults legacy backups to false', () => {
    const json = serializeProjectBackup(makeState({ darkMode: true }));
    expect(parseProjectBackup(json).darkMode).toBe(true);

    const legacy = JSON.parse(json) as { state: Record<string, unknown> };
    delete legacy.state['darkMode'];
    expect(parseProjectBackup(JSON.stringify(legacy)).darkMode).toBe(false);
  });

  it('leaves the book interior preview colors untouched while the workspace is dark', async () => {
    seedStorage(makeState({ darkMode: true, setupDone: true }));
    render(
      <AppProvider>
        <DesignPreview
          theme={{
            ...(() => {
              const baseTheme = DEFAULT_THEMES[0];
              if (!baseTheme) throw new Error('clean theme missing from DEFAULT_THEMES');
              return baseTheme;
            })(),
            backgroundColor: '#FDFBF7',
            textColor: '#2B2B2B',
          }}
          title="T"
          author="A"
        />
      </AppProvider>,
    );

    const article = await screen.findByRole('article', { name: 'Live design preview' });

    await waitFor(() => {
      expect(document.documentElement.classList.contains('dark')).toBe(true);
    });

    // jsdom normalizes inline hex colors to rgb(). If DesignPreview started
    // reading darkMode (or inherited workspace colors), these would change.
    expect(article.style.backgroundColor).toBe('rgb(253, 251, 247)');
    expect(article.style.color).toBe('rgb(43, 43, 43)');
  });
});