import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useAppState, useAppDispatch } from '../store'
import { activeSeries } from '../frontMatter'
import { hapticTap } from '../haptics'

interface TitlePopoverProps {
  open: boolean
  onClose: () => void
  anchorRef: React.RefObject<HTMLElement | null>
}

export function TitlePopover({ open, onClose, anchorRef }: TitlePopoverProps): React.ReactElement | null {
  const state = useAppState()
  const dispatch = useAppDispatch()
  const panelRef = useRef<HTMLDivElement>(null)

  const book = state.books.find((b) => b.id === state.activeBookId)
  const series = activeSeries(state)

  const [localTitle, setLocalTitle] = useState(state.frontMatter.title)
  const [localAuthor, setLocalAuthor] = useState(state.frontMatter.author)

  // Sync local state when popover opens
  useEffect(() => {
    if (open) {
      setLocalTitle(state.frontMatter.title)
      setLocalAuthor(state.frontMatter.author)
    }
  }, [open, state.frontMatter.title, state.frontMatter.author])

  // Close on Escape
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  // Close on tap outside
  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (panelRef.current && !panelRef.current.contains(target)) {
        // Don't close if the tap is on the anchor (the title button handles toggle)
        if (anchorRef.current && anchorRef.current.contains(target)) return
        onClose()
      }
    }
    // Use capture so we catch taps on the backdrop before the button
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [open, onClose, anchorRef])

  const commitTitle = useCallback(
    (value: string) => {
      if (value === state.frontMatter.title) return
      dispatch({ type: 'SET_FRONT_MATTER', payload: { title: value } })
      if (book) dispatch({ type: 'UPDATE_BOOK', payload: { id: book.id, title: value } })
    },
    [dispatch, book, state.frontMatter.title],
  )

  const commitAuthor = useCallback(
    (value: string) => {
      if (value === state.frontMatter.author) return
      dispatch({ type: 'SET_FRONT_MATTER', payload: { author: value } })
    },
    [dispatch, state.frontMatter.author],
  )

  const seriesLine = series
    ? `${series.name}${book?.seriesPosition ? ` · Book ${book.seriesPosition}` : ''}`
    : 'Standalone'

  if (!open) return null

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Project settings"
      data-testid="title-popover"
      className="select-auto absolute left-4 right-4 z-50 mt-1 border border-black bg-white p-4 shadow-lg dark:border-white dark:bg-black"
      // Prevent pointer events inside the popover from bubbling to the outside-tap handler
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="flex flex-col gap-3">
        {/* Title field */}
        <label className="flex flex-col gap-1">
          <span className="text-xs font-bold text-black dark:text-white">Title</span>
          <input
            type="text"
            value={localTitle}
            onChange={(e) => {
              setLocalTitle(e.target.value)
              commitTitle(e.target.value)
            }}
            data-testid="popover-title-input"
            className="select-text w-full border border-black bg-white px-3 py-2 text-[15px] text-black dark:border-white dark:bg-black dark:text-white"
            placeholder="Untitled"
          />
        </label>

        {/* Author field */}
        <label className="flex flex-col gap-1">
          <span className="text-xs font-bold text-black dark:text-white">Author</span>
          <input
            type="text"
            value={localAuthor}
            onChange={(e) => {
              setLocalAuthor(e.target.value)
              commitAuthor(e.target.value)
            }}
            data-testid="popover-author-input"
            className="select-text w-full border border-black bg-white px-3 py-2 text-[15px] text-black dark:border-white dark:bg-black dark:text-white"
            placeholder="Author name"
          />
        </label>

        {/* Series read-only */}
        <div className="flex flex-col gap-1">
          <span className="text-xs font-bold text-black dark:text-white">Series</span>
          <p
            data-testid="popover-series-line"
            className="px-3 py-2 text-[15px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]"
          >
            {seriesLine}
          </p>
        </div>

        {/* Edit details button */}
        <button
          type="button"
          data-testid="popover-edit-details-btn"
          onClick={() => {
            void hapticTap()
            dispatch({ type: 'SET_SETUP_DONE', payload: false })
            onClose()
          }}
          className="w-full min-h-[44px] border border-black bg-white px-4 py-2 text-[15px] font-bold text-black hover:opacity-60 transition-transform active:scale-[0.99] active:bg-neutral-200 dark:border-white dark:bg-black dark:text-white dark:active:bg-neutral-800"
        >
          Edit details
        </button>
      </div>
    </div>
  )
}
