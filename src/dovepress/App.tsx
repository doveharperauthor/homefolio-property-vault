import React, { Suspense, useCallback } from 'react'
import { AppProvider, useAppState, useAppDispatch } from './store'
import type { ActivePanel } from './types'
import { activeSeries } from './frontMatter'

// Lazy-loaded panels
const ManuscriptPanel = React.lazy(() => import('./panels/ManuscriptPanel'))
const ChaptersPanel = React.lazy(() => import('./panels/ChaptersPanel'))
const ThemesPanel = React.lazy(() => import('./panels/ThemesPanel'))
const CoverPanel = React.lazy(() => import('./panels/CoverPanel'))
const ProjectSetup = React.lazy(() => import('./panels/ProjectSetup'))
const PreviewPanel = React.lazy(() => import('./panels/PreviewPanel'))
const OutputPanel = React.lazy(() => import('./panels/OutputPanel'))

const NAV_TABS: { label: string; panel: ActivePanel }[] = [
  { label: 'Manuscript', panel: 'manuscript' },
  { label: 'Chapters', panel: 'chapters' },
  { label: 'Themes', panel: 'themes' },
  { label: 'Cover', panel: 'cover' },
  { label: 'Preview', panel: 'preview' },
  { label: 'Export', panel: 'export' },
]

function PanelFallback(): React.ReactElement {
  return (
    <div className="flex items-center justify-center h-full text-gray-400 text-sm">
      Loading...
    </div>
  )
}

function SaveIndicator(): React.ReactElement {
  const state = useAppState()

  if (state.isSaving) {
    return <span className="text-xs text-gray-400">Saving...</span>
  }

  if (state.lastSaved) {
    const time = new Date(state.lastSaved).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    })
    return (
      <span className="text-xs text-gray-400">
        Saved {time}
      </span>
    )
  }

  return <></>
}

function AppContent(): React.ReactElement {
  const state = useAppState()
  const dispatch = useAppDispatch()

  const setPanel = useCallback(
    (panel: ActivePanel) => {
      dispatch({ type: 'SET_ACTIVE_PANEL', payload: { panel } })
    },
    [dispatch],
  )

  const activePanel = state.activePanel
  const series = activeSeries(state)
  const book = state.books.find((b) => b.id === state.activeBookId)

  if (!state.setupDone) {
    return (
      <Suspense fallback={<PanelFallback />}>
        <ProjectSetup />
      </Suspense>
    )
  }

  return (
    <div className="flex flex-col h-screen bg-gray-50">
      {/* Top navigation bar */}
      <header className="sticky top-0 z-30 bg-white border-b border-gray-200 shadow-sm">
        <div className="flex items-center justify-between px-4 h-12">
          {/* Logo */}
          <button
            onClick={() => dispatch({ type: 'SET_SETUP_DONE', payload: false })}
            className="min-w-0 flex items-center gap-2 rounded-md border border-gray-300 px-2.5 py-1 text-left hover:border-gray-800 transition-colors"
            title="Series, standalone & front matter"
          >
            <span className="min-w-0 truncate text-sm">
              <span className="text-gray-500">{series ? series.name + (book?.seriesPosition ? ` · Book ${book.seriesPosition}` : '') : 'Standalone'} › </span>
              <span className="font-semibold text-gray-900">{state.frontMatter.title || 'Untitled'}</span>
            </span>
            <span className="shrink-0 text-xs text-gray-500">Edit details</span>
          </button>

          {/* Save indicator */}
          <SaveIndicator />
        </div>

        {/* Nav tabs */}
        <nav className="flex overflow-x-auto scrollbar-none border-t border-gray-100">
          {NAV_TABS.map(({ label, panel }) => (
            <button
              key={panel}
              onClick={() => setPanel(panel)}
              className={[
                'flex-shrink-0 px-4 py-2 text-sm font-medium transition-colors whitespace-nowrap',
                activePanel === panel
                  ? 'text-gray-900 border-b-2 border-gray-900'
                  : 'text-gray-500 hover:text-gray-700 border-b-2 border-transparent',
              ].join(' ')}
              aria-current={activePanel === panel ? 'page' : undefined}
            >
              {label}
            </button>
          ))}
        </nav>
      </header>

      {/* Main content */}
      <main className="flex-1 overflow-hidden">
        <Suspense fallback={<PanelFallback />}>
          {activePanel === 'manuscript' && <ManuscriptPanel />}
          {activePanel === 'chapters' && <ChaptersPanel />}
          {activePanel === 'themes' && <ThemesPanel />}
          {activePanel === 'cover' && <CoverPanel />}
          {activePanel === 'preview' && <PreviewPanel />}
          {activePanel === 'export' && <OutputPanel />}
        </Suspense>
      </main>

    </div>
  )
}

export default function App(): React.ReactElement {
  return (
    <AppProvider>
      <AppContent />
    </AppProvider>
  )
}
