import React, { Suspense, useCallback, useEffect, useState } from 'react'
import { hapticTap } from './haptics'
import { Toaster } from 'sonner'
import { AppProvider, useAppState, useAppDispatch } from './store'
import { formatRelativeTime, useHistory } from './historyStore'
import type { ActivePanel } from './types'
import { activeSeries } from './frontMatter'
import DoveErrorBoundary from './components/DoveErrorBoundary'
import { logger } from './logger'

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
  { label: 'Text Editor', panel: 'manuscript' },
  { label: 'Chapters', panel: 'chapters' },
  { label: 'Themes', panel: 'themes' },
  { label: 'Cover', panel: 'cover' },
  { label: 'Preview', panel: 'preview' },
  { label: 'Export', panel: 'export' },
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
      <span className="shrink-0 text-xs text-[rgba(255,255,255,0.6)] dark:text-[rgba(255,255,255,0.6)] text-[rgba(0,0,0,0.6)]">
        Saved {time}
      </span>
    )
  }

  return <></>
}

export function AppContent(): React.ReactElement {
  const state = useAppState()
  const dispatch = useAppDispatch()
  const { past, future, undo, redo } = useHistory()

  const undoTop = past[past.length - 1]
  const redoTop = future[future.length - 1]
  const undoText = undoTop
    ? `Undo: ${undoTop.label} · ${formatRelativeTime(undoTop.timestamp)}`
    : 'Undo'
  const redoText = redoTop
    ? `Redo: ${redoTop.label} · ${formatRelativeTime(redoTop.timestamp)}`
    : 'Redo'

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

  const [previewPosition, setPreviewPosition] = useState<{ title: string; percent: number } | null>(null)

  const handlePreviewPosition = useCallback((title: string, percent: number) => {
    setPreviewPosition((prev) =>
      prev && prev.title === title && prev.percent === percent ? prev : { title, percent },
    )
  }, [])

  const activePanel = state.activePanel
  const series = activeSeries(state)
  const book = state.books.find((b) => b.id === state.activeBookId)

  // Persistent status rail figures (same word-count rule as the panels)
  const chapterCount = state.chapters.length
  const totalWords = state.chapters.reduce((sum, chapter) => {
    const text = chapter.content.trim()
    return sum + (text ? text.split(/\s+/).length : 0)
  }, 0)
  const activeThemeName =
    state.themes.find((t) => t.id === state.activeThemeId)?.name ?? 'Unknown'

  if (!state.setupDone) {
    return (
      <Suspense fallback={<PanelFallback />}>
        <ProjectSetup />
      </Suspense>
    )
  }

  return (
    <div className="app-chrome flex min-h-[100dvh] h-[100dvh] overflow-hidden flex-col bg-white text-black dark:bg-black dark:text-white">
      {/* Phone-first single column, max 480px centered on desktop */}
      <div className="mx-auto flex h-full min-h-0 w-full max-w-[480px] flex-col bg-white dark:bg-black">
        {/* Top navigation bar */}
        <header className="sticky top-0 z-30 border-b border-black bg-white dark:border-white dark:bg-black safe-top">
          <div className="flex items-center justify-between gap-2 px-4 py-3">
            {/* Logo */}
            <button
              onClick={() => dispatch({ type: 'SET_SETUP_DONE', payload: false })}
              className="flex min-w-0 items-center gap-2 rounded-none border border-black bg-white px-3 py-2 text-left font-bold text-black hover:opacity-60 dark:border-white dark:bg-black dark:text-white"
              title="Series, standalone & front matter"
            >
              <span className="min-w-0 truncate text-[15px]">
                <span className="font-normal text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">{series ? series.name + (book?.seriesPosition ? ` · Book ${book.seriesPosition}` : '') : 'Standalone'} › </span>
                <span className="font-bold text-black dark:text-white">{state.frontMatter.title || 'Untitled'}</span>
              </span>
              <span className="shrink-0 text-xs font-bold text-black dark:text-white">Edit details</span>
            </button>

            {/* Save indicator */}
            <SaveIndicator />

            {/* Global undo / redo */}
            <button
              type="button"
              onClick={() => { void hapticTap(); undo(); }}
              disabled={!undoTop}
              aria-label={undoText}
              title={undoText}
              className="shrink-0 rounded-none border border-black bg-white px-2 py-2 text-xs font-bold disabled:opacity-30 dark:border-white dark:bg-black dark:text-white"
            >
              <span className="block max-w-[140px] truncate">
                {undoTop ? `↶ ${undoText}` : '↶ Undo'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => { void hapticTap(); redo(); }}
              disabled={!redoTop}
              aria-label={redoText}
              title={redoText}
              className="shrink-0 rounded-none border border-black bg-white px-2 py-2 text-xs font-bold disabled:opacity-30 dark:border-white dark:bg-black dark:text-white"
            >
              <span className="block max-w-[140px] truncate">
                {redoTop ? `↷ ${redoText}` : '↷ Redo'}
              </span>
            </button>
          </div>

          {/* Nav tabs */}
          <nav className="flex flex-wrap border-t border-black dark:border-white">
            {NAV_TABS.map(({ label, panel }) => (
              <button
                key={panel}
                onClick={() => { void hapticTap(); setPanel(panel); }}
                className={[
                  'grow whitespace-nowrap rounded-none px-4 py-3 text-[15px] font-bold',
                  activePanel === panel
                    ? 'bg-black text-white dark:bg-white dark:text-black'
                    : 'bg-white text-black hover:opacity-60 dark:bg-black dark:text-white',
                ].join(' ')}
                aria-current={activePanel === panel ? 'page' : undefined}
              >
                {label}
              </button>
            ))}
          </nav>

          {/* Persistent panel status rail */}
          <div
            role="status"
            aria-live="off"
            className="border-b border-black dark:border-white bg-[#F4F4F4] dark:bg-[#111111] px-4 py-1.5 flex items-center justify-between text-[12px] font-mono leading-none"
          >
            <span className="min-w-0 truncate">
              {activePanel === 'preview' && previewPosition
                ? `${previewPosition.title} · ${previewPosition.percent}%`
                : `${chapterCount} CHAPTERS · ${totalWords.toLocaleString()} WORDS`}
            </span>
            <span className="flex shrink-0 items-center gap-2">
              <span className="max-w-[140px] truncate">{activeThemeName}</span>
              {chapterCount > 0 ? (
                <span
                  className="inline-block h-2.5 w-2.5 shrink-0 bg-[#008000]"
                  aria-label="Ready"
                  title="Ready"
                />
              ) : (
                <span
                  className="inline-block h-2.5 w-2.5 shrink-0 bg-amber-600"
                  aria-label="No chapters yet"
                  title="No chapters yet"
                />
              )}
            </span>
          </div>
        </header>

        {/* Main content */}
        <main className="flex-1 min-h-0 overflow-y-auto bg-white overscroll-contain dark:bg-black safe-bottom">
          <Suspense fallback={<PanelFallback />}>
            {activePanel === 'manuscript' && <ManuscriptPanel />}
            {activePanel === 'chapters' && <ChaptersPanel />}
            {activePanel === 'themes' && <ThemesPanel />}
            {activePanel === 'cover' && <CoverPanel />}
            {activePanel === 'preview' && <PreviewPanel onPositionChange={handlePreviewPosition} />}
            {activePanel === 'export' && <OutputPanel />}
          </Suspense>
        </main>
      </div>
    </div>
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