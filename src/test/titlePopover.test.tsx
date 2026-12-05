import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { AppContent } from '../dovepress/App'
import { AppProvider } from '../dovepress/store'
import { DEFAULT_THEMES } from '../dovepress/themes'
import { SAMPLE_FRONT_MATTER } from '../dovepress/sample'

// The tests render the REAL provider, so the workspace only appears when the
// persisted state says setupDone. Seed a minimal state (same shape as the
// gutterSlider seed) before every render; without it AppContent renders the
// setup screen and there is no title bar at all.
function seedState() {
  const state = {
    frontMatter: { ...SAMPLE_FRONT_MATTER, title: 'My Novel', author: '' },
    chapters: [],
    cover: null,
    themes: DEFAULT_THEMES,
    activeThemeId: DEFAULT_THEMES[0]!.id,
    series: [],
    books: [{ id: 'b1', title: 'My Novel', rawText: '' }],
    activeBookId: 'b1',
    viewMode: 'scroll',
    deviceMode: 'print',
    activePanel: 'manuscript',
    rawText: '',
    isSaving: false,
    lastSaved: 0,
    setupDone: true,
    titleTooltipSeen: false,
  };
  localStorage.setItem('dovepress-state', JSON.stringify(state));
}

// Minimal mocks for lazy panels — we only need them not to crash
vi.mock('../dovepress/panels/ManuscriptPanel', () => ({
  default: () => <div data-testid="manuscript-panel">Manuscript</div>,
}))
vi.mock('../dovepress/panels/ChaptersPanel', () => ({
  default: ({ onEnterSplitMode: _ }: { onEnterSplitMode: unknown }) => <div data-testid="chapters-panel">Chapters</div>,
}))
vi.mock('../dovepress/panels/ThemesPanel', () => ({
  default: () => <div data-testid="themes-panel">Themes</div>,
}))
vi.mock('../dovepress/panels/CoverPanel', () => ({
  default: () => <div data-testid="cover-panel">Cover</div>,
}))
vi.mock('../dovepress/panels/ProjectSetup', () => ({
  default: () => <div data-testid="project-setup">ProjectSetup</div>,
}))
vi.mock('../dovepress/panels/PreviewPanel', () => ({
  default: () => <div data-testid="preview-panel">Preview</div>,
}))
vi.mock('../dovepress/panels/OutputPanel', () => ({
  default: () => <div data-testid="output-panel">Output</div>,
}))
vi.mock('../dovepress/components/SettingsDrawer', () => ({
  SettingsDrawer: () => <div data-testid="settings-drawer" />,
}))
vi.mock('../dovepress/haptics', () => ({ hapticTap: () => Promise.resolve() }))

// Suppress noisy console output from the store's native plugin
vi.mock('../dovepress/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

function renderApp() {
  return render(
    <AppProvider>
      <AppContent />
    </AppProvider>,
  )
}

describe('TitlePopover — slim title bar', () => {
  beforeEach(() => {
    localStorage.clear()
    seedState()
  })

  it('renders the slim title bar with the book title visible', async () => {
    renderApp()
    // The title bar button should be present
    const btn = await screen.findByTestId('title-bar-button')
    expect(btn).toBeTruthy()
    // Default title from store
    expect(btn.textContent).toContain('My Novel')
  })

  it('title is truncated via CSS (truncate class applied)', async () => {
    renderApp()
    const btn = await screen.findByTestId('title-bar-button')
    // The span inside should carry the truncate class
    const span = btn.querySelector('span.truncate')
    expect(span).toBeTruthy()
  })

  it('tapping the title opens the popover', async () => {
    renderApp()
    const btn = await screen.findByTestId('title-bar-button')
    // Popover should not be visible initially
    expect(screen.queryByTestId('title-popover')).toBeNull()
    fireEvent.click(btn)
    expect(await screen.findByTestId('title-popover')).toBeTruthy()
  })

  it('tapping the title again closes the popover', async () => {
    renderApp()
    const btn = await screen.findByTestId('title-bar-button')
    fireEvent.click(btn)
    await screen.findByTestId('title-popover')
    fireEvent.click(btn)
    expect(screen.queryByTestId('title-popover')).toBeNull()
  })

  it('editing title in the popover updates the slim bar title', async () => {
    renderApp()
    const btn = await screen.findByTestId('title-bar-button')
    fireEvent.click(btn)
    const input = await screen.findByTestId('popover-title-input') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'A New Title' } })
    // The title bar button should now reflect the new title
    expect(btn.textContent).toContain('A New Title')
  })

  it('editing title dispatches to the store (title survives popover close)', async () => {
    renderApp()
    const btn = await screen.findByTestId('title-bar-button')
    fireEvent.click(btn)
    const input = await screen.findByTestId('popover-title-input') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'Persisted Title' } })
    // Close the popover
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('title-popover')).toBeNull()
    // Re-open — input should reflect the stored value
    fireEvent.click(btn)
    const input2 = await screen.findByTestId('popover-title-input') as HTMLInputElement
    expect(input2.value).toBe('Persisted Title')
  })

  it('editing author in the popover updates frontMatter author', async () => {
    renderApp()
    const btn = await screen.findByTestId('title-bar-button')
    fireEvent.click(btn)
    const authorInput = await screen.findByTestId('popover-author-input') as HTMLInputElement
    fireEvent.change(authorInput, { target: { value: 'Jane Doe' } })
    // Re-open to confirm persistence
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.click(btn)
    const authorInput2 = await screen.findByTestId('popover-author-input') as HTMLInputElement
    expect(authorInput2.value).toBe('Jane Doe')
  })

  it('series line is read-only text (no input)', async () => {
    renderApp()
    const btn = await screen.findByTestId('title-bar-button')
    fireEvent.click(btn)
    await screen.findByTestId('title-popover')
    const seriesLine = screen.getByTestId('popover-series-line')
    expect(seriesLine.tagName.toLowerCase()).toBe('p')
    expect(seriesLine.textContent).toBe('Standalone')
  })

  it('"Edit details" dispatches SET_SETUP_DONE false and closes the popover', async () => {
    renderApp()
    const btn = await screen.findByTestId('title-bar-button')
    fireEvent.click(btn)
    await screen.findByTestId('title-popover')
    const editBtn = screen.getByTestId('popover-edit-details-btn')
    fireEvent.click(editBtn)
    // Popover closed
    expect(screen.queryByTestId('title-popover')).toBeNull()
    // Setup screen is showing (setupDone = false)
    expect(await screen.findByTestId('project-setup')).toBeTruthy()
  })

  it('Escape key closes the popover', async () => {
    renderApp()
    const btn = await screen.findByTestId('title-bar-button')
    fireEvent.click(btn)
    await screen.findByTestId('title-popover')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('title-popover')).toBeNull()
  })

  it('tap outside closes the popover', async () => {
    renderApp()
    const btn = await screen.findByTestId('title-bar-button')
    fireEvent.click(btn)
    await screen.findByTestId('title-popover')
    // Fire a pointerdown on the document body (outside the popover)
    fireEvent.pointerDown(document.body)
    expect(screen.queryByTestId('title-popover')).toBeNull()
  })

  it('the manuscript panel is still mounted while the popover is open', async () => {
    renderApp()
    const btn = await screen.findByTestId('title-bar-button')
    // Navigate to manuscript panel (default)
    expect(await screen.findByTestId('manuscript-panel')).toBeTruthy()
    // Open popover
    fireEvent.click(btn)
    await screen.findByTestId('title-popover')
    // Manuscript panel still mounted
    expect(screen.getByTestId('manuscript-panel')).toBeTruthy()
  })
})

describe('TitlePopover — first-run tooltip', () => {
  beforeEach(() => {
    localStorage.clear()
    seedState()
  })

  it('tooltip is NOT visible before the popover is ever opened', async () => {
    renderApp()
    await screen.findByTestId('title-bar-button')
    expect(screen.queryByTestId('title-tooltip')).toBeNull()
  })

  it('tooltip becomes visible the first time the popover opens', async () => {
    renderApp()
    const btn = await screen.findByTestId('title-bar-button')
    fireEvent.click(btn)
    await screen.findByTestId('title-popover')
    const tooltip = await screen.findByTestId('title-tooltip')
    expect(tooltip.textContent).toContain('Tap the title to edit project settings')
  })

  it('tooltip is gone after the popover is closed and reopened (one-shot)', async () => {
    renderApp()
    const btn = await screen.findByTestId('title-bar-button')
    fireEvent.click(btn)
    await screen.findByTestId('title-popover')
    await screen.findByTestId('title-tooltip')
    // Close (title button toggles closed; this marks the tooltip seen)
    fireEvent.click(btn)
    expect(screen.queryByTestId('title-popover')).toBeNull()
    // Reopen — tooltip must not reappear
    fireEvent.click(btn)
    await screen.findByTestId('title-popover')
    expect(screen.queryByTestId('title-tooltip')).toBeNull()
  })

  it('closing via Escape also marks the tooltip seen', async () => {
    renderApp()
    const btn = await screen.findByTestId('title-bar-button')
    fireEvent.click(btn)
    await screen.findByTestId('title-tooltip')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('title-popover')).toBeNull()
    fireEvent.click(btn)
    await screen.findByTestId('title-popover')
    expect(screen.queryByTestId('title-tooltip')).toBeNull()
  })

  it('closing via tap-outside also marks the tooltip seen', async () => {
    renderApp()
    const btn = await screen.findByTestId('title-bar-button')
    fireEvent.click(btn)
    await screen.findByTestId('title-tooltip')
    fireEvent.pointerDown(document.body)
    expect(screen.queryByTestId('title-popover')).toBeNull()
    fireEvent.click(btn)
    await screen.findByTestId('title-popover')
    expect(screen.queryByTestId('title-tooltip')).toBeNull()
  })

  it('Edit details closes the popover (close path marks the tooltip seen)', async () => {
    renderApp()
    const btn = await screen.findByTestId('title-bar-button')
    fireEvent.click(btn)
    await screen.findByTestId('title-tooltip')
    // Edit details routes through the same close path (onClose) as every
    // other close, so the tooltip-seen flag flips here too; it also leaves
    // the workspace for project setup.
    fireEvent.click(await screen.findByTestId('popover-edit-details-btn'))
    expect(screen.queryByTestId('title-popover')).toBeNull()
    expect(await screen.findByTestId('project-setup')).toBeTruthy()
  })

  it('tooltip does not block interaction with the popover title input', async () => {
    renderApp()
    const btn = await screen.findByTestId('title-bar-button')
    fireEvent.click(btn)
    await screen.findByTestId('title-tooltip')
    // jsdom does not enforce pointer-events, so assert the class that does.
    expect(screen.getByTestId('title-tooltip').classList.contains('pointer-events-none')).toBe(true)
    const input = (await screen.findByTestId('popover-title-input')) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'Tooltip did not block me' } })
    expect(input.value).toBe('Tooltip did not block me')
  })
})
