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
    <div className="flex h-full items-center justify-center p-4 text-[15px] font-bold text-[rgba(0,0,0,0.6)]">
      Loading...
    </div>
  )
}

function SaveIndicator(): React.ReactElement {
  const state = useAppState()

  if (state.isSaving) {
    return <span className="shrink-0 text-[13px] text-[rgba(0,0,0,0.6)]">Saving...</span>
  }

  if (state.lastSaved) {
    const time = new Date(state.lastSaved).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    })
    return (
      <span className="shrink-0 text-[13px] text-[rgba(0,0,0,0.6)]">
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
      <div className="flex min-h-screen w-full justify-center bg-[#FFFFFF] text-[#000000]">
        <div className="flex h-screen w-full max-w-[480px] flex-col bg-[#FFFFFF]">
          <Suspense fallback={<PanelFallback />}>
            <ProjectSetup />
          </Suspense>
        </div>
      </div>
    )
  }

  return (
    <div className="flex min-h-screen w-full justify-center bg-[#FFFFFF] text-[#000000]">
      <div className="flex h-screen w-full max-w-[480px] flex-col bg-[#FFFFFF]">
        {/* Top navigation bar */}
        <header className="sticky top-0 z-30 border-b border-[#000000] bg-[#FFFFFF]">
          <div className="flex flex-col gap-2 p-4">
            {/* Logo */}
            <button
              onClick={() => dispatch({ type: 'SET_SETUP_DONE', payload: false })}
              className="flex w-full items-center justify-between gap-3 border border-[#000000] bg-[#FFFFFF] px-4 py-3 text-left text-[#000000]"
              title="Series, standalone & front matter"
            >
              <span className="min-w-0 truncate text-[15px]">
                <span className="font-normal text-[rgba(0,0,0,0.6)]">{series ? series.name + (book?.seriesPosition ? ` · Book ${book.seriesPosition}` : '') : 'Standalone'} › </span>
                <span className="font-bold text-[#000000]">{state.frontMatter.title || 'Untitled'}</span>
              </span>
              <span className="shrink-0 text-[13px] font-bold text-[#000000]">Edit details</span>
            </button>

            {/* Save indicator */}
            <SaveIndicator />
          </div>

          {/* Nav tabs */}
          <nav className="flex flex-wrap border-t border-[#000000]">
            {NAV_TABS.map(({ label, panel }) => (
              <button
                key={panel}
                onClick={() => setPanel(panel)}
                className={[
                  'px-3 py-3 text-[15px] font-bold',
                  activePanel === panel
                    ? 'border-b-2 border-[#000000] text-[#000000]'
                    : 'border-b-2 border-transparent text-[rgba(0,0,0,0.6)]',
                ].join(' ')}
                aria-current={activePanel === panel ? 'page' : undefined}
              >
                {label}
              </button>
            ))}
          </nav>
        </header>

        {/* Main content */}
        <main className="flex-1 overflow-hidden bg-[#FFFFFF]">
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