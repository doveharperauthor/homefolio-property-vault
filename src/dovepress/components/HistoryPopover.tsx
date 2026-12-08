import React, { useEffect } from 'react'
import type { HistoryEntry } from '../historyStore'
import { formatRelativeTime } from '../historyStore'
import { diffEntryDetail, formatHistoryDetail } from '../historyDetail'
import type { AppState } from '../types'

export type HistorySide = 'undo' | 'redo'

interface HistoryPopoverProps {
  /** Past or future stack, stored oldest-first — this component reverses it for display. */
  entries: HistoryEntry[]
  side: HistorySide
  /** Current live app state — the neighbour for the newest/nearest row. */
  liveState: AppState
  onSelect: (entryId: string) => void
  onClose: () => void
}

export function HistoryPopover({ entries, side, liveState, onSelect, onClose }: HistoryPopoverProps): React.ReactElement {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const ordered = [...entries].reverse()
  const title = side === 'undo' ? 'Undo' : 'Redo'

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 px-4 pt-24" onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[70vh] w-full max-w-sm flex-col border-2 border-black bg-white dark:border-white dark:bg-black"
      >
        <div className="flex items-center justify-between border-b border-black px-4 py-3 dark:border-white">
          <span className="text-sm font-bold text-black dark:text-white">{title} history</span>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[32px] px-2 text-xs font-bold text-black underline dark:text-white"
          >
            Close
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">
          {ordered.map((entry, index) => {
            const prev = index === 0 ? undefined : ordered[index - 1]
            const neighbourState = prev ? prev.state : liveState
            // Undo rows: entry.state is pre-action, neighbour is post-action.
            // Redo rows: entry.state is the redo target (post-action), so the
            // states swap — otherwise the word delta would show the wrong sign.
            const detailText = formatHistoryDetail(
              side === 'undo'
                ? diffEntryDetail(entry.state, neighbourState)
                : diffEntryDetail(neighbourState, entry.state),
            )
            return (
              <button
                key={entry.id}
                type="button"
                onClick={() => onSelect(entry.id)}
                className="block w-full min-h-[44px] border-b border-black px-4 py-2 text-left text-xs text-black hover:bg-neutral-100 active:bg-neutral-200 dark:border-white dark:text-white dark:hover:bg-neutral-900 dark:active:bg-neutral-800"
              >
                {entry.label}
                {detailText}
                {' · '}
                {formatRelativeTime(entry.timestamp)}
              </button>
            )
          })}
        </div>

        <div className="border-t border-black px-4 py-2 text-[11px] text-neutral-600 dark:border-white dark:text-neutral-400">
          Only the last 50 changes are kept. History clears when the app reloads.
        </div>
      </div>
    </div>
  )
}