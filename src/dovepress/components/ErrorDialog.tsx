import React, { useCallback } from 'react'
import { toast } from 'sonner'
import type { AppError } from '../errors'
import { logger } from '../logger'

export interface ErrorDialogProps {
  error: AppError
  primaryAction?: { label: string; onClick: () => void }
  onClose: () => void
  onDownloadDiagnostics?: () => void
}

export interface ErrorAlertProps {
  error: AppError
  onDownloadDiagnostics?: () => void
}

const PRIMARY_BUTTON =
  'rounded-none border border-black bg-black px-3 py-2 text-[15px] font-bold text-white hover:opacity-60 dark:border-white dark:bg-white dark:text-black'
const SECONDARY_BUTTON =
  'min-h-[44px] rounded-none border border-black bg-white px-3 py-2 text-[15px] font-bold text-black hover:opacity-60 active:opacity-60 dark:border-white dark:bg-black dark:text-white'

function severityLabel(error: AppError): string {
  return String(error.severity ?? 'recoverable').toUpperCase()
}

function errorDetailsJson(error: AppError): string {
  return JSON.stringify(
    {
      code: error.code,
      title: error.title,
      message: error.message,
      remediation: error.remediation,
      subsystem: error.subsystem,
      severity: error.severity,
      technicalDetails: error.technicalDetails,
    },
    null,
    2,
  )
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fall through to the legacy textarea path below.
  }

  try {
    if (typeof document === 'undefined') return false
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.setAttribute('readonly', '')
    textarea.style.position = 'fixed'
    textarea.style.top = '-1000px'
    textarea.style.left = '-1000px'
    document.body.appendChild(textarea)
    textarea.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(textarea)
    return ok
  } catch {
    return false
  }
}

function SeverityBadge({ error }: { error: AppError }): React.ReactElement {
  return (
    <span className="shrink-0 rounded-none border border-black px-2 py-1 text-[15px] font-bold text-black dark:border-white dark:text-white">
      {severityLabel(error)}
    </span>
  )
}

function CodeTag({ error }: { error: AppError }): React.ReactElement {
  return (
    <span className="min-w-0 break-all text-[15px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
      [CODE: {error.code}]
    </span>
  )
}

function RemediationBox({ error }: { error: AppError }): React.ReactElement {
  return (
    <div className="flex flex-col gap-1 rounded-none border border-black bg-white p-3 dark:border-white dark:bg-black">
      <div className="text-[15px] font-bold text-black dark:text-white">How to fix this:</div>
      <p className="text-[15px] text-black dark:text-white">{error.remediation}</p>
    </div>
  )
}

export function ErrorDialog({
  error,
  primaryAction,
  onClose,
  onDownloadDiagnostics,
}: ErrorDialogProps): React.ReactElement {
  const handleCopy = useCallback((): void => {
    void copyTextToClipboard(errorDetailsJson(error)).then((ok) => {
      if (ok) {
        toast.success('Error details copied.')
      } else {
        toast.error('Could not copy error details.')
      }
    })
  }, [error])

  const handleDownload = useCallback((): void => {
    if (onDownloadDiagnostics) {
      onDownloadDiagnostics()
      return
    }
    logger.downloadDiagnosticReport()
  }, [onDownloadDiagnostics])

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(0,0,0,0.5)] p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={error.title}
        className="flex max-h-full w-full max-w-[480px] flex-col gap-3 overflow-auto rounded-none border border-black bg-white p-4 dark:border-white dark:bg-black"
      >
        <div className="flex flex-wrap items-center gap-2">
          <SeverityBadge error={error} />
          <CodeTag error={error} />
        </div>

        <h2 className="text-[18px] font-bold text-black dark:text-white">{error.title}</h2>

        <p className="text-[15px] text-black dark:text-white">{error.message}</p>

        <RemediationBox error={error} />

        <div className="flex flex-col gap-2">
          {primaryAction && (
            <button
              type="button"
              onClick={primaryAction.onClick}
              className={PRIMARY_BUTTON}
            >
              {primaryAction.label}
            </button>
          )}

          <button type="button" onClick={handleCopy} className={SECONDARY_BUTTON}>
            Copy Error Details
          </button>

          <button type="button" onClick={handleDownload} className={SECONDARY_BUTTON}>
            Download Diagnostic Log
          </button>

          <button type="button" onClick={onClose} className={SECONDARY_BUTTON}>
            {error.severity === 'fatal' ? 'Close' : 'Dismiss'}
          </button>
        </div>
      </div>
    </div>
  )
}

export function ErrorAlert({
  error,
  onDownloadDiagnostics,
}: ErrorAlertProps): React.ReactElement {
  const handleDownload = useCallback((): void => {
    if (onDownloadDiagnostics) {
      onDownloadDiagnostics()
      return
    }
    logger.downloadDiagnosticReport()
  }, [onDownloadDiagnostics])

  return (
    <div className="flex flex-col gap-2 rounded-none border border-black bg-white p-4 dark:border-white dark:bg-black">
      <div className="flex flex-wrap items-center gap-2">
        <SeverityBadge error={error} />
        <CodeTag error={error} />
      </div>

      <h2 className="text-[18px] font-bold text-black dark:text-white">{error.title}</h2>

      <p className="text-[15px] text-black dark:text-white">{error.message}</p>

      <RemediationBox error={error} />

      <button type="button" onClick={handleDownload} className={SECONDARY_BUTTON}>
        Download Diagnostic Log
      </button>
    </div>
  )
}

export default ErrorDialog
