/**
 * Safe-area bleed tests (Round 24 Phase 2 — D1 Option B).
 *
 * jsdom does not compute env() values, so we assert markup structure and CSS
 * class presence rather than computed pixel values. We verify:
 *   1. The <header> carries safe-area-content (not safe-top).
 *   2. The bleed div is present, aria-hidden, and carries safe-area-bleed.
 *   3. All tappable header content is inside header-content (below the bleed).
 *   4. The viewport meta in mobile/index.html contains viewport-fit=cover.
 *   5. The viewport meta in __root.tsx contains viewport-fit=cover.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import React from 'react'

// ── Minimal mocks so AppContent renders without Capacitor / TanStack ─────────

vi.mock('../dovepress/haptics', () => ({ hapticTap: vi.fn().mockResolvedValue(undefined) }))
vi.mock('../dovepress/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))
vi.mock('../dovepress/customFontCatalog', () => ({
  loadAllCustomFontsIntoBrowser: vi.fn().mockResolvedValue(undefined),
  // SettingsDrawer renders FontManager, which needs these four.
  getCustomFontFamilies: vi.fn(() => []),
  getCustomFontDetails: vi.fn(() => undefined),
  registerCustomFontInBrowser: vi.fn(),
  unregisterCustomFontFamily: vi.fn(),
}))

// Stub every lazy panel so Suspense resolves immediately in jsdom.
vi.mock('../dovepress/panels/ManuscriptPanel', () => ({
  default: () => React.createElement('div', { 'data-testid': 'panel-manuscript' }, 'Manuscript'),
}))
vi.mock('../dovepress/panels/ChaptersPanel', () => ({
  default: ({ onEnterSplitMode: _ }: { onEnterSplitMode: unknown }) =>
    React.createElement('div', { 'data-testid': 'panel-chapters' }, 'Chapters'),
}))
vi.mock('../dovepress/panels/ThemesPanel', () => ({
  default: () => React.createElement('div', { 'data-testid': 'panel-themes' }, 'Themes'),
}))
vi.mock('../dovepress/panels/CoverPanel', () => ({
  default: () => React.createElement('div', { 'data-testid': 'panel-cover' }, 'Cover'),
}))
vi.mock('../dovepress/panels/PreviewPanel', () => ({
  default: () => React.createElement('div', { 'data-testid': 'panel-preview' }, 'Preview'),
}))
vi.mock('../dovepress/panels/OutputPanel', () => ({
  default: () => React.createElement('div', { 'data-testid': 'panel-output' }, 'Output'),
}))
vi.mock('../dovepress/panels/ProjectSetup', () => ({
  default: () => React.createElement('div', { 'data-testid': 'panel-setup' }, 'Setup'),
}))

// ── Store mock: setupDone=true so the main chrome renders ─────────────────────

const dispatchMock = vi.fn()

vi.mock('../dovepress/store', () => {
  const state = {
    setupDone: true,
    activePanel: 'manuscript' as const,
    rawText: '',
    chapters: [],
    frontMatter: { title: 'Test Book' },
    books: [],
    activeBookId: null,
    isSaving: false,
    lastSaved: null,
    series: [],
  }
  return {
    AppProvider: ({ children }: { children: React.ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    useAppState: () => state,
    useAppDispatch: () => dispatchMock,
  }
})

// SettingsDrawer and App's SaveIndicator call useSaveStatus, which throws
// without the real provider (the store mock above renders children bare).
// Stub the hook with a saved status; this file tests header markup only.
vi.mock('../dovepress/saveStatus', () => ({
  useSaveStatus: () => ({
    status: { kind: 'saved', savedAt: 0 },
    hasUnsavedChanges: false,
    sizeWarning: null,
    lastSavedAt: 0,
  }),
}))

vi.mock('../dovepress/historyStore', () => ({
  useHistory: () => ({ past: [], future: [], undo: vi.fn(), redo: vi.fn() }),
  formatRelativeTime: () => 'just now',
}))

vi.mock('../dovepress/frontMatter', () => ({ activeSeries: () => null }))

// ── Helpers ───────────────────────────────────────────────────────────────────

import { AppContent } from '../dovepress/App'

function renderApp() {
  return render(React.createElement(AppContent))
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('Safe-area bleed (Option B)', () => {
  beforeEach(() => {
    dispatchMock.mockClear()
  })

  it('header carries safe-area-content class (not safe-top)', () => {
    renderApp()
    const header = screen.getByTestId('app-header')
    expect(header.classList.contains('safe-area-content')).toBe(true)
    expect(header.classList.contains('safe-top')).toBe(false)
  })

  it('bleed div is present, aria-hidden, and carries safe-area-bleed class', () => {
    renderApp()
    const bleed = screen.getByTestId('safe-area-bleed')
    expect(bleed).toBeTruthy()
    expect(bleed.getAttribute('aria-hidden')).toBe('true')
    expect(bleed.classList.contains('safe-area-bleed')).toBe(true)
  })

  it('bleed div has the bar background classes (white light / black dark)', () => {
    renderApp()
    const bleed = screen.getByTestId('safe-area-bleed')
    // Both bg-white and dark:bg-black must be present so the bleed matches
    // the bar in both colour modes.
    expect(bleed.className).toMatch(/bg-white/)
    expect(bleed.className).toMatch(/dark:bg-black/)
  })

  it('bleed div is a direct child of the header (first child)', () => {
    renderApp()
    const header = screen.getByTestId('app-header')
    const firstChild = header.firstElementChild
    expect(firstChild?.getAttribute('data-testid')).toBe('safe-area-bleed')
  })

  it('header-content div exists and is after the bleed div', () => {
    renderApp()
    const header = screen.getByTestId('app-header')
    const children = Array.from(header.children)
    const bleedIdx = children.findIndex((c) => c.getAttribute('data-testid') === 'safe-area-bleed')
    const contentIdx = children.findIndex((c) => c.getAttribute('data-testid') === 'header-content')
    expect(bleedIdx).toBe(0)
    expect(contentIdx).toBeGreaterThan(bleedIdx)
  })

  it('title button is inside header-content (below the safe line)', () => {
    renderApp()
    const headerContent = screen.getByTestId('header-content')
    // The slim title button (Round 24 D3 replaced the big 'Edit details' button;
    // 'Edit details' now lives inside the title popover, not the bar).
    const titleBtn = screen.getByTestId('title-bar-button')
    expect(headerContent.contains(titleBtn)).toBe(true)
  })

  it('nav tabs are inside the header but NOT inside header-content', () => {
    // Tabs are siblings of header-content, still within header — that is
    // correct: they are below the safe-area padding wrapper.
    renderApp()
    const header = screen.getByTestId('app-header')
    const nav = header.querySelector('nav')
    expect(nav).toBeTruthy()
    // nav must NOT be a descendant of header-content
    const headerContent = screen.getByTestId('header-content')
    expect(headerContent.contains(nav)).toBe(false)
  })
})

describe('Safe-area bleed survives Find -> Go to match -> exit Find -> tab switch (Fix C)', () => {
  beforeEach(() => {
    dispatchMock.mockClear()
  })

  it('bleed strip and header markup are untouched by a focus-then-blur sequence followed by a tab switch', () => {
    // jsdom cannot compute env()/dvh geometry, so this cannot reproduce the
    // visual bug pixel-for-pixel. It reproduces the DOM-level sequence the
    // real bug depends on: a textarea receiving focus (iOS keyboard open, as
    // "Go to match" does), losing focus before any unmount (Fix C: blur on
    // Find & Replace close), and then a tab switch that would unmount the
    // panel owning that textarea in the real app — and asserts the bleed
    // strip and header structure the Option B bleed depends on survive it.
    renderApp()

    const ta = document.createElement('textarea')
    document.body.appendChild(ta)
    ta.focus()
    expect(document.activeElement).toBe(ta)

    // Fix C: the textarea is blurred when Find & Replace closes, before the
    // panel that owns it can ever unmount.
    ta.blur()
    expect(document.activeElement).not.toBe(ta)
    document.body.removeChild(ta)

    // Switch tabs — the step that unmounts ManuscriptPanel in the real app
    // and exposed the stuck-viewport bug when focus survived past it.
    fireEvent.click(screen.getByRole('button', { name: 'Design' }))

    const bleed = screen.getByTestId('safe-area-bleed')
    expect(bleed).toBeTruthy()
    expect(bleed.classList.contains('safe-area-bleed')).toBe(true)
    expect(bleed.getAttribute('aria-hidden')).toBe('true')

    const header = screen.getByTestId('app-header')
    expect(header.classList.contains('safe-area-content')).toBe(true)
    expect(header.firstElementChild?.getAttribute('data-testid')).toBe('safe-area-bleed')

    const headerContent = screen.getByTestId('header-content')
    const children = Array.from(header.children)
    const bleedIdx = children.findIndex((c) => c.getAttribute('data-testid') === 'safe-area-bleed')
    const contentIdx = children.findIndex((c) => c.getAttribute('data-testid') === 'header-content')
    expect(bleedIdx).toBe(0)
    expect(contentIdx).toBeGreaterThan(bleedIdx)
    expect(headerContent).toBeTruthy()

    // No leftover modal/focus state mutating the header: nothing holds
    // focus, and no find-replace dialog node is left in the document.
    expect(document.activeElement === document.body || document.activeElement === null).toBe(true)
    expect(document.querySelector('[aria-label="Find & Replace"]')).toBeNull()
  })

  it('bleed strip survives switching tabs repeatedly after the sequence (Write -> Design -> Write)', () => {
    renderApp()

    const ta = document.createElement('textarea')
    document.body.appendChild(ta)
    ta.focus()
    ta.blur()
    document.body.removeChild(ta)

    fireEvent.click(screen.getByRole('button', { name: 'Design' }))
    fireEvent.click(screen.getByRole('button', { name: 'Write' }))

    const bleed = screen.getByTestId('safe-area-bleed')
    expect(bleed.classList.contains('safe-area-bleed')).toBe(true)
    const header = screen.getByTestId('app-header')
    expect(header.classList.contains('safe-area-content')).toBe(true)
  })
})

describe('Viewport meta contains viewport-fit=cover', () => {
  it('mobile/index.html viewport meta includes viewport-fit=cover', async () => {
    // Read the raw file text via a dynamic import of the raw string.
    // Vite's ?raw suffix makes this available in tests.
    const { default: html } = await import('../../mobile/index.html?raw')
    expect(html).toMatch(/viewport-fit=cover/)
  })

  it('__root.tsx viewport meta includes viewport-fit=cover', async () => {
    const { default: tsx } = await import('../routes/__root.tsx?raw')
    expect(tsx).toMatch(/viewport-fit=cover/)
  })
})
