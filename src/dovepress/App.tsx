import React, { Suspense, useState, useCallback } from 'react'
import { AppProvider, useAppState, useAppDispatch } from './store'
import type { ActivePanel } from './types'

// Lazy-loaded panels
const ManuscriptPanel = React.lazy(() => import('./panels/ManuscriptPanel'))
const ChaptersPanel = React.lazy(() => import('./panels/ChaptersPanel'))
const ThemesPanel = React.lazy(() => import('./panels/ThemesPanel'))
const CoverPanel = React.lazy(() => import('./panels/CoverPanel'))
const SeriesPanel = React.lazy(() => import('./panels/SeriesPanel'))
const PreviewPanel = React.lazy(() => import('./panels/PreviewPanel'))
const OutputPanel = React.lazy(() => import('./panels/OutputPanel'))

const NAV_TABS: { label: string; panel: ActivePanel }[] = [
  { label: 'Manuscript', panel: 'manuscript' },
  { label: 'Chapters', panel: 'chapters' },
  { label: 'Themes', panel: 'themes' },
  { label: 'Cover', panel: 'cover' },
  { label: 'Series', panel: 'series' },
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

interface FrontMatterModalProps {
  onClose: () => void
}

function FrontMatterModal({ onClose }: FrontMatterModalProps): React.ReactElement {
  const state = useAppState()
  const dispatch = useAppDispatch()

  const fm = state.frontMatter

  function handleChange(field: keyof typeof fm, value: string): void {
    dispatch({ type: 'SET_FRONT_MATTER', payload: { ...fm, [field]: value } })
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
      <div
        className="absolute inset-0 bg-black/40"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative z-10 bg-white w-full sm:max-w-lg sm:rounded-lg shadow-xl flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200">
          <h2 className="text-base font-semibold text-gray-800">Front Matter</h2>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-gray-600 text-xl leading-none"
            aria-label="Close"
          >
            &times;
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-4 space-y-4 flex-1">
          {(
            [
              { field: 'title', label: 'Title' },
              { field: 'author', label: 'Author Name' },
              { field: 'penName', label: 'Pen Name' },
              { field: 'dedication', label: 'Dedication' },
              { field: 'copyrightText', label: 'Copyright Text' },
              { field: 'aboutAuthor', label: 'About the Author' },
            ] as { field: keyof typeof fm; label: string }[]
          ).map(({ field, label }) => (
            <div key={field}>
              <label className="block text-xs font-medium text-gray-600 mb-1">
                {label}
              </label>
              {field === 'dedication' || field === 'copyrightText' || field === 'aboutAuthor' ? (
                <textarea
                  className="w-full border border-gray-300 rounded px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-1 focus:ring-gray-400 resize-none"
                  rows={3}
                  value={fm[field]}
                  onChange={(e) => handleChange(field, e.target.value)}
                />
              ) : (
                <input
                  type="text"
                  className="w-full border border-gray-300 rounded px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-1 focus:ring-gray-400"
                  value={fm[field]}
                  onChange={(e) => handleChange(field, e.target.value)}
                />
              )}
            </div>
          ))}
        </div>
        <div className="px-5 py-3 border-t border-gray-200 flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-2 bg-gray-800 text-white text-sm rounded hover:bg-gray-700 transition-colors"
          >
            Done
          </button>
        </div>
      </div>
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
  const [frontMatterOpen, setFrontMatterOpen] = useState(false)

  const setPanel = useCallback(
    (panel: ActivePanel) => {
      dispatch({ type: 'SET_ACTIVE_PANEL', payload: { panel } })
    },
    [dispatch],
  )

  const activePanel = state.activePanel

  return (
    <div className="flex flex-col h-screen bg-gray-50">
      {/* Top navigation bar */}
      <header className="sticky top-0 z-30 bg-white border-b border-gray-200 shadow-sm">
        <div className="flex items-center justify-between px-4 h-12">
          {/* Logo */}
          <span className="text-base font-semibold text-gray-900 tracking-tight select-none">
            DovePress
          </span>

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
          {activePanel === 'series' && <SeriesPanel />}
          {activePanel === 'preview' && <PreviewPanel />}
          {activePanel === 'export' && <OutputPanel />}
        </Suspense>
      </main>

      {/* Bottom strip — Front Matter */}
      <footer className="sticky bottom-0 z-20 bg-white border-t border-gray-200">
        <div className="flex items-center justify-between px-4 h-9">
          <button
            onClick={() => setFrontMatterOpen(true)}
            className="text-xs text-gray-500 hover:text-gray-800 transition-colors"
          >
            Front Matter
          </button>
        </div>
      </footer>

      {/* Front Matter modal */}
      {frontMatterOpen && (
        <FrontMatterModal onClose={() => setFrontMatterOpen(false)} />
      )}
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
