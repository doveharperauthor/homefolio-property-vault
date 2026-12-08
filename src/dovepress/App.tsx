import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { hapticTap } from './haptics'
import { Toaster } from 'sonner'
import { AppProvider, useAppState, useAppDispatch } from './store'
import { formatRelativeTime, useHistory } from './historyStore'
import type { ActivePanel } from './types'
import type { SplitMode } from './splitMode'
import { activeSeries } from './frontMatter'
import DoveErrorBoundary from './components/DoveErrorBoundary'
import { logger } from './logger'
import { SettingsDrawer } from './components/SettingsDrawer'
import { TitlePopover } from './components/TitlePopover'
import { HistoryPopover } from './components/HistoryPopover'
import gearUrl from './assets/settings-gear.png'

let handlersInstalled = false

// Lazy-loaded panels
const ManuscriptPanel = React.lazy(() => import('./panels/ManuscriptPanel'))
const ChaptersPanel = React.lazy(() => import('./panels/ChaptersPanel'))
const ThemesPanel = React.lazy(() => import('./panels/ThemesPanel'))
const CoverPanel = React.lazy(() => import('./panels/CoverPanel'))
const ProjectSetup = React.lazy(() => import('./panels/ProjectSetup'))
const PreviewPanel = React.lazy(() => import('./panels/PreviewPanel'))
const OutputPanel = React.lazy(() => import('./panels/OutputPanel'))

const NAV_TABS: { label: string; panel: ActivePanel }[] = [
  { label: 'Write', panel: 'manuscript' },
  { label: 'Chapters', panel: 'chapters' },
  { label: 'Design', panel: 'themes' },
  { label: 'Read', panel: 'preview' },
]

function PanelFallback(): React.ReactElement {
  return (
    <div className="flex h-full items-center justify-center text-[15px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
      Loading...
    </div>
  )
}

function SaveIndicator(): React.ReactElement {
  const state = useAppState()

  if (state.isSaving) {
    return <span className="shrink-0 text-xs text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">Saving...</span>
  }

  if (state.lastSaved) {
    const time = new Date(state.lastSaved).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    })
    return (
      <span className="shrink-0 text-xs text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
        Saved ✓ {time}
      </span>
    )
  }

  return <></>
}

export function AppContent(): React.ReactElement {
  const state = useAppState()
  const dispatch = useAppDispatch()
  const { past, future, undo, redo, jumpToEntry, jumpToFutureEntry, flushHistory } = useHistory()
  const [historyPopover, setHistoryPopover] = useState<'undo' | 'redo' | null>(null)
  const [crossTabNote, setCrossTabNote] = useState<string | null>(null)

  useEffect(() => {
    if (!crossTabNote) return
    const timer = window.setTimeout(() => setCrossTabNote(null), 4000)
    return () => window.clearTimeout(timer)
  }, [crossTabNote])

  const undoTop = past[past.length - 1]
  const redoTop = future[future.length - 1]
  const undoText = undoTop
    ? `Undo: ${undoTop.label} · ${formatRelativeTime(undoTop.timestamp)}`
    : 'Undo — Nothing to undo yet'
  const redoText = redoTop
    ? `Redo: ${redoTop.label} · ${formatRelativeTime(redoTop.timestamp)}`
    : 'Redo — Nothing to redo yet'

  // Global undo/redo shortcuts. Inside fields the browser's native text undo
  // owns the keystroke — global undo must not double-fire there.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!event.ctrlKey && !event.metaKey) return
      const key = event.key.toLowerCase()
      if (key !== 'z' && key !== 'y') return
      const target = event.target
      if (target instanceof HTMLElement) {
        const tag = target.tagName.toLowerCase()
        if (tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable) {
          return
        }
      }
      event.preventDefault()
      if (key === 'y' || event.shiftKey) redo()
      else undo()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [undo, redo])

  const setPanel = useCallback(
    (panel: ActivePanel) => {
      dispatch({ type: 'SET_ACTIVE_PANEL', payload: { panel } })
    },
    [dispatch],
  )

  const activePanel = state.activePanel
  const series = activeSeries(state)

  // Split mode (Step 8): App component state, never in the store, never in
  // history. The lock is derived only from splitMode != null. Leaving Write
  // clears it; entering from the sheet sets it in the same tick as the
  // panel switch, so only a move AWAY from Write clears.
  const [settingsOpen, setSettingsOpen] = useState(false)
  const gearButtonRef = useRef<HTMLButtonElement>(null)
  const [popoverOpen, setPopoverOpen] = useState(false)
  const titleButtonRef = useRef<HTMLButtonElement>(null)
  // Fix D (Round 25): the tooltip must be visibly shown at least once before
  // titleTooltipSeen flips. Setting it on the open click (old behaviour)
  // flips it in the same render the popover opens in, so the tooltip never
  // paints. This is the single close path — toggle-close, Escape, tap
  // outside, and Edit details all route through TitlePopover's onClose — so
  // the flag is only ever set after a render with the tooltip visible.
  const closePopoverAndMarkTooltipSeen = useCallback(() => {
    setPopoverOpen(false)
    if (!state.titleTooltipSeen) {
      dispatch({ type: 'SET_TITLE_TOOLTIP_SEEN' })
    }
  }, [state.titleTooltipSeen, dispatch])
  const [splitMode, setSplitMode] = useState<SplitMode | null>(null)
  useEffect(() => {
    if (activePanel !== 'manuscript') setSplitMode(null)
  }, [activePanel])

  const handleEnterSplitMode = useCallback(
    (chapterId: string) => {
      const chapter = state.chapters.find((c) => c.id === chapterId);
      if (!chapter) return;
      const title = chapter.title.trim();
      let occurrence = 0;
      for (const c of state.chapters) {
        if (c.id === chapterId) break;
        if ((c.title.trim() ?? '') === title) occurrence++;
      }
      setSplitMode({
        chapterId,
        title,
        occurrence,
        origin: 'sheet',
        snapshot: state.rawText,
        point: null,
      });
      dispatch({ type: 'SET_ACTIVE_PANEL', payload: { panel: 'manuscript' } })
    },
    [state.chapters, state.rawText, dispatch],
  )
  const book = state.books.find((b) => b.id === state.activeBookId)
  const isDesignPanel = activePanel === 'themes' || activePanel === 'cover'

  if (!state.setupDone) {
    return (
      <Suspense fallback={<PanelFallback />}>
        <ProjectSetup />
      </Suspense>
    )
  }

  return (
    <>
    <SettingsDrawer open={settingsOpen} onClose={() => setSettingsOpen(false)} triggerRef={gearButtonRef} />
    <div className="app-chrome select-none flex min-h-[100dvh] h-[100dvh] overflow-hidden flex-col bg-white text-black dark:bg-black dark:text-white">
      {/* Phone-first single column, max 480px centered on desktop */}
      <div className="mx-auto flex h-full min-h-0 w-full max-w-[480px] flex-col bg-white dark:bg-black">
        {/* Top navigation bar */}
        {/*
          Option B: .safe-area-content pushes header content below the notch.
          The .safe-area-bleed div is position:fixed and extends the bar
          background behind the Dynamic Island / status strip.
        */}
        <header className="sticky top-0 z-30 border-b border-black bg-white dark:border-white dark:bg-black safe-area-content" data-testid="app-header">
          <div className="safe-area-bleed bg-white dark:bg-black" data-testid="safe-area-bleed" aria-hidden="true" />
          <div className="flex items-center justify-between gap-2 px-4 py-3" data-testid="header-content">
            {/* Slim title button */}
            <div className="relative min-w-0 flex-1">
              <button
                ref={titleButtonRef}
                type="button"
                data-testid="title-bar-button"
                aria-expanded={popoverOpen}
                aria-haspopup="dialog"
                onClick={() => {
                  void hapticTap()
                  if (popoverOpen) {
                    closePopoverAndMarkTooltipSeen()
                  } else {
                    setPopoverOpen(true)
                  }
                }}
                className="flex min-w-0 w-full min-h-[44px] items-center rounded-none px-0 py-1 text-left hover:opacity-60 transition-transform active:scale-[0.99]"
                title="Tap to edit project settings"
              >
                <span className="min-w-0 flex-1 truncate text-[15px] leading-tight">
                  <span className="font-normal text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
                    {series ? series.name + (book?.seriesPosition ? ` · Book ${book.seriesPosition}` : '') : 'Standalone'} ›{' '}
                  </span>
                  <span className="font-medium text-black dark:text-white">{state.frontMatter.title || 'Untitled'}</span>
                </span>
              </button>
              {/* First-run tooltip — anchored to the title button, shown only
                  while the popover is open, and only before it has been
                  seen. titleTooltipSeen is set on close (see
                  closePopoverAndMarkTooltipSeen above), never on the open
                  click, so this always gets at least one visible paint. */}
              {popoverOpen && !state.titleTooltipSeen && (
                <p
                  data-testid="title-tooltip"
                  className="mt-0.5 text-[11px] text-[rgba(0,0,0,0.5)] dark:text-[rgba(255,255,255,0.5)] pointer-events-none select-none"
                >
                  Tap the title to edit project settings
                </p>
              )}
            </div>

            {/* Save indicator + gear */}
            <div className="flex shrink-0 items-center gap-2">
              <SaveIndicator />
              <button
                ref={gearButtonRef}
                type="button"
                aria-label="Settings"
                aria-expanded={settingsOpen}
                aria-controls="settings-drawer"
                onClick={() => { void hapticTap(); setSettingsOpen((v) => !v); }}
                data-testid="settings-gear-button"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-none border border-black bg-white px-2 py-2 font-bold text-black hover:opacity-60 transition-transform active:scale-[0.99] active:bg-neutral-200 dark:border-white dark:bg-black dark:text-white dark:active:bg-neutral-800"
              >
                <span
                  aria-hidden="true"
                  data-testid="settings-gear-icon"
                  style={{
                    display: 'block',
                    flexShrink: 0,
                    // 27px matches the old 18px glyph's line box (18 x 1.5),
                    // so the button keeps its exact previous height.
                    width: 27,
                    height: 27,
                    backgroundColor: 'currentColor',
                    WebkitMaskImage: `url("${gearUrl}")`,
                    maskImage: `url("${gearUrl}")`,
                    WebkitMaskSize: 'contain',
                    maskSize: 'contain',
                    WebkitMaskRepeat: 'no-repeat',
                    maskRepeat: 'no-repeat',
                    WebkitMaskPosition: 'center',
                    maskPosition: 'center',
                    maskMode: 'alpha',
                  }}
                />
              </button>
            </div>
          </div>{/* end header-content */}
          {/* Title popover — rendered inside the sticky header so it scrolls with it */}
          <div className="relative px-4">
            <TitlePopover
              open={popoverOpen}
              onClose={closePopoverAndMarkTooltipSeen}
              anchorRef={titleButtonRef}
            />
          </div>

          {/* Global undo / redo — every tab */}
          <div className="flex gap-2 px-4 pb-3">
            <button
              type="button"
              onClick={() => { void hapticTap(); flushHistory(); setHistoryPopover('undo'); }}
              disabled={!undoTop}
              aria-label={undoText}
              title={undoText}
              className="min-w-0 flex-1 min-h-[44px] rounded-none border border-black bg-white px-2 py-2 text-xs font-bold disabled:opacity-30 transition-transform active:scale-[0.99] active:bg-neutral-200 dark:border-white dark:bg-black dark:text-white dark:active:bg-neutral-800"
            >
              <span className="block truncate">
                {undoTop ? `↶ ${undoText} ▾` : '↶ Nothing to undo yet'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => { void hapticTap(); flushHistory(); setHistoryPopover('redo'); }}
              disabled={!redoTop}
              aria-label={redoText}
              title={redoText}
              className="min-w-0 flex-1 min-h-[44px] rounded-none border border-black bg-white px-2 py-2 text-xs font-bold disabled:opacity-30 transition-transform active:scale-[0.99] active:bg-neutral-200 dark:border-white dark:bg-black dark:text-white dark:active:bg-neutral-800"
            >
              <span className="block truncate">
                {redoTop ? `↷ ${redoText} ▾` : '↷ Nothing to redo yet'}
              </span>
            </button>
          </div>

          {crossTabNote && (
            <div className="px-4 pb-2 text-xs text-neutral-600 dark:text-neutral-400">{crossTabNote}</div>
          )}

          {historyPopover === 'undo' && (
            <HistoryPopover
              entries={past}
              side="undo"
              liveState={state}
              onClose={() => setHistoryPopover(null)}
              onSelect={(entryId) => {
                const entry = past.find((e) => e.id === entryId)
                jumpToEntry(entryId)
                setHistoryPopover(null)
                if (entry && (entry.originPanel ?? entry.state.activePanel) !== activePanel) {
                  setCrossTabNote(`Undid: ${entry.label}`)
                }
              }}
            />
          )}

          {historyPopover === 'redo' && (
            <HistoryPopover
              entries={future}
              side="redo"
              liveState={state}
              onClose={() => setHistoryPopover(null)}
              onSelect={(entryId) => {
                const entry = future.find((e) => e.id === entryId)
                jumpToFutureEntry(entryId)
                setHistoryPopover(null)
                if (entry && (entry.originPanel ?? entry.state.activePanel) !== activePanel) {
                  setCrossTabNote(`Redid: ${entry.label}`)
                }
              }}
            />
          )}

          {/* Nav tabs */}
          <nav className="grid grid-cols-5 border-t border-black dark:border-white">
            {NAV_TABS.map(({ label, panel }) => {
              const isActive = panel === 'themes' ? isDesignPanel : activePanel === panel
              return (
                <button
                  key={panel}
                  onClick={() => { void hapticTap(); setPanel(panel); }}
                  className={[
                    'min-h-[44px] min-w-0 truncate rounded-none px-1 py-3 text-center text-[13px] sm:text-[14px] font-bold transition-transform active:scale-[0.99]',
                    isActive
                      ? 'bg-black text-white active:bg-neutral-800 dark:bg-white dark:text-black dark:active:bg-neutral-200'
                      : 'bg-white text-black hover:opacity-60 active:bg-neutral-200 dark:bg-black dark:text-white dark:active:bg-neutral-800',
                  ].join(' ')}
                  aria-current={isActive ? 'page' : undefined}
                >
                  {label}
                </button>
              )
            })}
            <button
              onClick={() => { void hapticTap(); setPanel('export'); }}
              className={[
                'min-h-[44px] min-w-0 truncate rounded-none px-1 py-3 text-center text-[13px] sm:text-[14px] font-bold transition-transform active:scale-[0.99]',
                activePanel === 'export'
                  ? 'bg-black text-white active:bg-neutral-800 dark:bg-white dark:text-black dark:active:bg-neutral-200'
                  : 'bg-white text-black hover:opacity-60 active:bg-neutral-200 dark:bg-black dark:text-white dark:active:bg-neutral-800',
              ].join(' ')}
              aria-current={activePanel === 'export' ? 'page' : undefined}
            >
              Export
            </button>
          </nav>
        </header>

        {/* Main content */}
        <main className="flex-1 min-h-0 overflow-y-auto bg-white overscroll-contain dark:bg-black safe-bottom">
          {isDesignPanel && (
            <div className="flex border-b border-black dark:border-white">
              <button
                onClick={() => { void hapticTap(); setPanel('themes'); }}
                className={[
                  'grow whitespace-nowrap rounded-none px-4 py-2 text-[13px] font-bold',
                  activePanel === 'themes'
                    ? 'bg-black text-white dark:bg-white dark:text-black'
                    : 'bg-white text-black hover:opacity-60 dark:bg-black dark:text-white',
                ].join(' ')}
                aria-current={activePanel === 'themes' ? 'page' : undefined}
              >
                Theme
              </button>
              <button
                onClick={() => { void hapticTap(); setPanel('cover'); }}
                className={[
                  'grow whitespace-nowrap rounded-none px-4 py-2 text-[13px] font-bold',
                  activePanel === 'cover'
                    ? 'bg-black text-white dark:bg-white dark:text-black'
                    : 'bg-white text-black hover:opacity-60 dark:bg-black dark:text-white',
                ].join(' ')}
                aria-current={activePanel === 'cover' ? 'page' : undefined}
              >
                Cover
              </button>
            </div>
          )}
          <Suspense fallback={<PanelFallback />}>
            {activePanel === 'manuscript' && (
              <ManuscriptPanel splitMode={splitMode} onSplitModeChange={setSplitMode} />
            )}
            {activePanel === 'chapters' && <ChaptersPanel onEnterSplitMode={handleEnterSplitMode} />}
            {activePanel === 'themes' && <ThemesPanel />}
            {activePanel === 'cover' && <CoverPanel />}
            {activePanel === 'preview' && <PreviewPanel />}
            {activePanel === 'export' && <OutputPanel />}
          </Suspense>
        </main>
      </div>
    </div>
    </>
  )
}

import { loadAllCustomFontsIntoBrowser } from './customFontCatalog'

function BoundaryWithState({ children }: { children: React.ReactNode }): React.ReactElement {
  const state = useAppState()
  return <DoveErrorBoundary state={state}>{children}</DoveErrorBoundary>
}

export default function App(): React.ReactElement {
  useEffect(() => {
    loadAllCustomFontsIntoBrowser().catch((err) => logger.warn('FONTS', 'Custom fonts could not be loaded on startup', { error: err instanceof Error ? err.message : String(err) }))
  }, [])

  useEffect(() => {
    if (handlersInstalled) return
    handlersInstalled = true

    const handler = (event: PromiseRejectionEvent): void => {
      try {
        const reason: unknown = event.reason
        const text =
          reason instanceof Error
            ? `${reason.name}: ${reason.message}`
            : String(reason)
        logger.error('APP', 'Unhandled Promise Rejection', { reason: text })
      } catch {
        // The global handler must never throw and never renders UI.
      }
    }

    window.addEventListener('unhandledrejection', handler)
    return () => {
      window.removeEventListener('unhandledrejection', handler)
      handlersInstalled = false
    }
  }, [])

  return (
    <AppProvider>
      <BoundaryWithState>
        <AppContent />
        <Toaster />
      </BoundaryWithState>
    </AppProvider>
  )
}