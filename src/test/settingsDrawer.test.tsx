/**
 * Settings Drawer tests (D2 — Round 24 Phase 2)
 *
 * Strategy: render the full AppContent (same approach as appContent.test.tsx)
 * so the gear button, header, and drawer are all real React tree nodes backed
 * by the real store. We stub out heavyweight async panels (ManuscriptPanel,
 * OutputPanel, etc.) and the backup helper the same way the existing tests do.
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { AppProvider } from '../dovepress/store'
import { AppContent } from '../dovepress/App'

// ── Panel stubs ──────────────────────────────────────────────────────────────
vi.mock('../dovepress/panels/ManuscriptPanel', () => ({
  default: () => <div data-testid="manuscript-panel"><textarea data-testid="manuscript-textarea" /></div>,
}))
vi.mock('../dovepress/panels/ChaptersPanel', () => ({
  default: () => <div data-testid="chapters-panel" />,
}))
vi.mock('../dovepress/panels/ThemesPanel', () => ({
  default: () => <div data-testid="themes-panel" />,
}))
vi.mock('../dovepress/panels/CoverPanel', () => ({
  default: () => <div data-testid="cover-panel" />,
}))
vi.mock('../dovepress/panels/PreviewPanel', () => ({
  default: () => <div data-testid="preview-panel" />,
}))
vi.mock('../dovepress/panels/OutputPanel', () => ({
  default: () => <div data-testid="output-panel" />,
}))
vi.mock('../dovepress/panels/ProjectSetup', () => ({
  default: () => <div data-testid="project-setup" />,
}))

// ── Backup stub ──────────────────────────────────────────────────────────────
vi.mock('../dovepress/backup', () => ({
  exportProjectBackup: vi.fn().mockResolvedValue({ warnings: [] }),
}))

// ── FontManager stub — renders a recognisable marker ────────────────────────
vi.mock('../dovepress/components/FontManager', () => ({
  FontManager: () => <div data-testid="font-manager">FontManager</div>,
}))

// ── Haptics stub ─────────────────────────────────────────────────────────────
vi.mock('../dovepress/haptics', () => ({
  hapticTap: vi.fn().mockResolvedValue(undefined),
  hapticSuccess: vi.fn().mockResolvedValue(undefined),
  hapticError: vi.fn().mockResolvedValue(undefined),
}))

// ── customFontCatalog stubs (used in App.tsx useEffect) ──────────────────────
vi.mock('../dovepress/customFontCatalog', () => ({
  loadAllCustomFontsIntoBrowser: vi.fn().mockResolvedValue(undefined),
  getCustomFontFamilies: vi.fn().mockReturnValue([]),
  getCustomFontDetails: vi.fn().mockReturnValue(null),
  registerCustomFontInBrowser: vi.fn().mockResolvedValue(undefined),
  unregisterCustomFontFamily: vi.fn(),
}))

// ── Helper: render AppContent inside the store provider, with setupDone=true ─
function renderApp() {
  // Inject a minimal state override so we skip the ProjectSetup screen
  return render(
    <AppProvider>
      <SetupWrapper />
    </AppProvider>,
  )
}

// Wrapper that sets setupDone so AppContent renders the main UI
import { useAppDispatch } from '../dovepress/store'
function SetupWrapper() {
  const dispatch = useAppDispatch()
  React.useEffect(() => {
    dispatch({ type: 'SET_SETUP_DONE', payload: true })
  }, [dispatch])
  return <AppContent />
}

// ── Tests ────────────────────────────────────────────────────────────────────
describe('SettingsDrawer', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('gear button is present in the header', async () => {
    renderApp()
    await waitFor(() => {
      expect(screen.getByTestId('settings-gear-button')).toBeTruthy()
    })
  })

  it('drawer is closed by default', async () => {
    renderApp()
    await waitFor(() => screen.getByTestId('settings-gear-button'))
    // Overlay must not be in the document when closed
    expect(screen.queryByTestId('settings-drawer-overlay')).toBeNull()
  })

  it('gear button opens the drawer', async () => {
    renderApp()
    const gear = await screen.findByTestId('settings-gear-button')
    fireEvent.click(gear)
    await waitFor(() => {
      expect(screen.getByTestId('settings-drawer-overlay')).toBeTruthy()
      expect(screen.getByTestId('settings-drawer')).toBeTruthy()
    })
  })

  it('overlay tap closes the drawer', async () => {
    renderApp()
    const gear = await screen.findByTestId('settings-gear-button')
    fireEvent.click(gear)
    const overlay = await screen.findByTestId('settings-drawer-overlay')
    fireEvent.click(overlay)
    await waitFor(() => {
      expect(screen.queryByTestId('settings-drawer-overlay')).toBeNull()
    })
  })

  it('close (✕) button closes the drawer', async () => {
    renderApp()
    fireEvent.click(await screen.findByTestId('settings-gear-button'))
    const closeBtn = await screen.findByTestId('settings-drawer-close')
    fireEvent.click(closeBtn)
    await waitFor(() => {
      expect(screen.queryByTestId('settings-drawer-overlay')).toBeNull()
    })
  })

  it('Escape key closes the drawer', async () => {
    renderApp()
    fireEvent.click(await screen.findByTestId('settings-gear-button'))
    await screen.findByTestId('settings-drawer-overlay')
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await waitFor(() => {
      expect(screen.queryByTestId('settings-drawer-overlay')).toBeNull()
    })
  })

  it('dark-mode Light button dispatches SET_DARK_MODE false', async () => {
    renderApp()
    fireEvent.click(await screen.findByTestId('settings-gear-button'))
    // Switch to dark first so the Light button is in the "unpressed" state and clickable
    const darkBtn = await screen.findByTestId('settings-dark-mode-dark')
    fireEvent.click(darkBtn)
    const lightBtn = await screen.findByTestId('settings-dark-mode-light')
    fireEvent.click(lightBtn)
    // After clicking Light, aria-pressed on Light button should be true
    await waitFor(() => {
      expect(screen.getByTestId('settings-dark-mode-light').getAttribute('aria-pressed')).toBe('true')
    })
  })

  it('dark-mode Dark button dispatches SET_DARK_MODE true and mode changes', async () => {
    renderApp()
    fireEvent.click(await screen.findByTestId('settings-gear-button'))
    const darkBtn = await screen.findByTestId('settings-dark-mode-dark')
    fireEvent.click(darkBtn)
    await waitFor(() => {
      expect(screen.getByTestId('settings-dark-mode-dark').getAttribute('aria-pressed')).toBe('true')
    })
  })

  it('FontManager renders inside the drawer', async () => {
    renderApp()
    fireEvent.click(await screen.findByTestId('settings-gear-button'))
    await waitFor(() => {
      expect(screen.getByTestId('font-manager')).toBeTruthy()
    })
  })

  it('Download backup button is present', async () => {
    renderApp()
    fireEvent.click(await screen.findByTestId('settings-gear-button'))
    await waitFor(() => {
      expect(screen.getByTestId('settings-download-backup')).toBeTruthy()
    })
  })

  it('manuscript textarea is still mounted while the drawer is open (F-6)', async () => {
    renderApp()
    // The Write panel is active by default
    await waitFor(() => screen.getByTestId('manuscript-textarea'))
    // Open the drawer
    fireEvent.click(await screen.findByTestId('settings-gear-button'))
    await screen.findByTestId('settings-drawer-overlay')
    // Textarea must still be in the document
    expect(screen.getByTestId('manuscript-textarea')).toBeTruthy()
  })

  it('focus returns to gear button after closing', async () => {
    renderApp()
    const gear = await screen.findByTestId('settings-gear-button')
    fireEvent.click(gear)
    await screen.findByTestId('settings-drawer-overlay')
    fireEvent.click(await screen.findByTestId('settings-drawer-close'))
    await waitFor(() => {
      expect(document.activeElement).toBe(gear)
    })
  })
})

describe('settings gear icon (Round 28)', () => {
  // jsdom's CSSStyleDeclaration may not serialise mask properties into the
  // style attribute, so read the property and the attribute.
  function maskSource(el: HTMLElement): string {
    const s = el.style as unknown as Record<string, string | undefined>
    return [s['maskImage'], s['webkitMaskImage'], el.getAttribute('style')].join('|')
  }

  it("renders David's PNG as a currentColor mask with no emoji", async () => {
    renderApp()
    const button = await screen.findByTestId('settings-gear-button')
    const icon = screen.getByTestId('settings-gear-icon')

    expect(button.contains(icon)).toBe(true)
    expect(icon.getAttribute('aria-hidden')).toBe('true')
    expect(maskSource(icon)).toContain('settings-gear')
    expect(icon.style.backgroundColor.toLowerCase()).toBe('currentcolor')
    expect(button.textContent).not.toContain('⚙')
    expect(button.textContent).toBe('')
  })

  it('keeps the accessible name and 44px hit target classes', async () => {
    renderApp()
    const button = await screen.findByRole('button', { name: 'Settings' })
    expect(button.className).toContain('min-h-[44px]')
    expect(button.className).toContain('min-w-[44px]')
  })
})
