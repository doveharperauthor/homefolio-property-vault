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
import { render, screen } from '@testing-library/react'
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
