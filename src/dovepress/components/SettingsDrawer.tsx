import React, { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { useAppState, useAppDispatch } from '../store'
import { exportProjectBackup } from '../backup'
import { FontManager } from './FontManager'
import { hapticTap } from '../haptics'
import { toAppError } from '../errors'
import { useSaveStatus } from '../saveStatus'

interface SettingsDrawerProps {
  open: boolean
  onClose: () => void
  triggerRef: React.RefObject<HTMLButtonElement | null>
}

export function SettingsDrawer({ open, onClose, triggerRef }: SettingsDrawerProps): React.ReactElement {
  const state = useAppState()
  const dispatch = useAppDispatch()
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const drawerRef = useRef<HTMLDivElement>(null)
  const wasOpenRef = useRef(false)

  // Focus close button when drawer opens
  useEffect(() => {
    if (!open) return undefined
    // Small delay so the CSS transition is visible before focus shifts
    const id = setTimeout(() => {
      closeButtonRef.current?.focus()
    }, 50)
    return () => clearTimeout(id)
  }, [open])

  // Return focus to gear button when drawer closes (skip initial mount)
  useEffect(() => {
    if (open) {
      wasOpenRef.current = true
    } else if (wasOpenRef.current) {
      wasOpenRef.current = false
      triggerRef.current?.focus()
    }
  }, [open, triggerRef])

  // Escape key closes
  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [open, onClose])

  // Trap focus inside the drawer when open
  useEffect(() => {
    if (!open) return
    const drawer = drawerRef.current
    if (!drawer) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== 'Tab') return
      const focusable = drawer.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (!first || !last) return
      if (e.shiftKey) {
        if (document.activeElement === first) {
          e.preventDefault()
          last.focus()
        }
      } else {
        if (document.activeElement === last) {
          e.preventDefault()
          first.focus()
        }
      }
    }
    drawer.addEventListener('keydown', onKeyDown)
    return () => drawer.removeEventListener('keydown', onKeyDown)
  }, [open])

  const [backupBusy, setBackupBusy] = React.useState(false)
  const [backupError, setBackupError] = React.useState<string | null>(null)

  const handleDownloadBackup = async (): Promise<void> => {
    setBackupBusy(true)
    setBackupError(null)
    try {
      void hapticTap()
      const result = await exportProjectBackup(state)
      if (result.warnings.length > 0) {
        toast.warning('Backup downloaded, but some images were left out', {
          description: result.warnings.join(' '),
        })
      }
    } catch (err) {
      const appErr = toAppError(err instanceof Error ? err : new Error(String(err)), 'APP')
      setBackupError(appErr.message)
    } finally {
      setBackupBusy(false)
    }
  }

  const { status: saveStatus, sizeWarning, lastSavedAt } = useSaveStatus()
  const lastSavedText = lastSavedAt !== null
    ? new Date(lastSavedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : null

  // Shared button class matching the app-chrome style
  const buttonBase =
    'min-h-[44px] rounded-none border border-black dark:border-white bg-white dark:bg-black px-4 py-2 text-[15px] font-bold text-black dark:text-white hover:opacity-70 transition-none active:opacity-60'

  return (
    <>
      {/* Dimmed overlay — tap to close */}
      {open && (
        <div
          className="fixed inset-0 z-40 bg-black/40"
          aria-hidden="true"
          onClick={onClose}
          data-testid="settings-drawer-overlay"
        />
      )}

      {/* Slide-over drawer */}
      <div
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-hidden={!open}
        aria-label="Settings"
        data-testid="settings-drawer"
        className={[
          'fixed inset-y-0 right-0 z-50 flex w-[min(360px,100vw)] flex-col bg-white dark:bg-black border-l border-black dark:border-white overflow-y-auto transition-transform duration-300 safe-area-content',
          open ? 'translate-x-0' : 'translate-x-full',
        ].join(' ')}
      >
        {/* Drawer header */}
        <div className="flex items-center justify-between border-b border-black dark:border-white px-4 py-3 select-none">
          <span className="text-[17px] font-bold text-black dark:text-white">Settings</span>
          <button
            ref={closeButtonRef}
            type="button"
            aria-label="Close settings"
            onClick={onClose}
            data-testid="settings-drawer-close"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-none border border-black dark:border-white bg-white dark:bg-black text-black dark:text-white hover:opacity-70 active:opacity-60 transition-none"
          >
            ✕
          </button>
        </div>

        {/* Drawer body — select-none for chrome, but FontManager inputs stay editable */}
        <div className="flex flex-col gap-6 p-4 select-none">

          {/* Dark mode */}
          <section className="flex flex-col gap-3 border border-black dark:border-white bg-white dark:bg-black p-4">
            <div className="flex flex-col gap-1">
              <span className="text-[15px] font-bold text-black dark:text-white">Workspace theme</span>
              <span className="text-[14px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
                Switch the editor between high-contrast light and dark workspace modes.
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => dispatch({ type: 'SET_DARK_MODE', payload: false })}
                data-testid="settings-dark-mode-light"
                className={[
                  'border p-3 text-[15px] font-bold min-h-[44px]',
                  !state.darkMode
                    ? 'border-black bg-black text-white dark:border-white dark:bg-white dark:text-black'
                    : 'border-black bg-white text-black dark:border-white dark:bg-black dark:text-white hover:opacity-70',
                ].join(' ')}
                aria-pressed={!state.darkMode}
              >
                Light
              </button>
              <button
                type="button"
                onClick={() => dispatch({ type: 'SET_DARK_MODE', payload: true })}
                data-testid="settings-dark-mode-dark"
                className={[
                  'border p-3 text-[15px] font-bold min-h-[44px]',
                  state.darkMode
                    ? 'border-black bg-black text-white dark:border-white dark:bg-white dark:text-black'
                    : 'border-black bg-white text-black dark:border-white dark:bg-black dark:text-white hover:opacity-70',
                ].join(' ')}
                aria-pressed={state.darkMode}
              >
                Dark
              </button>
            </div>
          </section>

          {/* FontManager — inputs inside must stay editable; remove select-none for this subtree */}
          <div className="select-text">
            <FontManager />
          </div>

          {/* Backup */}
          <section className="flex flex-col gap-3 border border-black dark:border-white bg-white dark:bg-black p-4">
            <div className="flex flex-col gap-1">
              <span className="text-[15px] font-bold text-black dark:text-white">Backup</span>
              <span className="text-[14px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
                Download a full backup of your library including fonts. To restore a backup,
                use the Restore button in the Export panel.
              </span>
            </div>
            <button
              type="button"
              disabled={backupBusy}
              onClick={() => { void handleDownloadBackup() }}
              data-testid="settings-download-backup"
              className={`${buttonBase} disabled:opacity-30`}
            >
              {backupBusy ? 'Preparing backup…' : 'Download backup (.dovepress)'}
            </button>
            {backupError && (
              <p className="text-[13px] text-red-600 dark:text-red-400">{backupError}</p>
            )}
            <p className="text-[13px] text-[rgba(0,0,0,0.5)] dark:text-[rgba(255,255,255,0.5)]">
              To restore a backup, go to the Export panel and use "Restore from backup".
            </p>
          </section>

          {/* Storage */}
          <section className="flex flex-col gap-2 border border-black dark:border-white bg-white dark:bg-black p-4">
            <span className="text-[15px] font-bold text-black dark:text-white">Storage</span>
            {lastSavedText ? (
              <p className="text-[14px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
                Last saved: {lastSavedText}
              </p>
            ) : (
              <p className="text-[14px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
                Not yet saved this session.
              </p>
            )}
            {saveStatus.kind === 'failed' && (
              <p data-testid="settings-save-error" className="text-[13px] font-bold text-red-600 dark:text-red-400">
                Not saved: {saveStatus.error.message}
              </p>
            )}
            {sizeWarning && (
              <p data-testid="settings-size-warning" className="text-[13px] font-bold text-black dark:text-white">
                Storage in this browser is nearly full. Download a backup from the Backup section above so you have a copy of your work.
              </p>
            )}
            {state.storageError && (
              <p className="text-[13px] text-red-600 dark:text-red-400">
                Storage error: {state.storageError.message}
              </p>
            )}
          </section>

          {/* About */}
          <section className="flex flex-col gap-2 border border-black dark:border-white bg-white dark:bg-black p-4">
            <span className="text-[15px] font-bold text-black dark:text-white">About DovePress</span>
            <p className="text-[14px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
              App-level settings live here — workspace theme, fonts, and backups.
              Book-level settings (trim size, margins, theme, metadata) are in the
              project setup and Design panels.
            </p>
          </section>

        </div>
      </div>
    </>
  )
}
