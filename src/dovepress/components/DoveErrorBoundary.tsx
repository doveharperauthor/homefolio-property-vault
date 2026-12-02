import React from 'react'
import type { AppState } from '../types'
import { logger } from '../logger'
import { exportProjectBackup } from '../backup'

interface Props {
  children: React.ReactNode
  state: AppState
}

interface State {
  hasError: boolean
  error: Error | null
}

const PRIMARY_BUTTON =
  'rounded-none border border-black dark:border-white bg-black dark:bg-white px-3 py-2 text-[15px] font-bold text-white dark:text-black hover:opacity-60'
const SECONDARY_BUTTON =
  'rounded-none border border-black dark:border-white bg-white dark:bg-black px-3 py-2 text-[15px] font-bold text-black dark:text-white hover:opacity-60'

export class DoveErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props)
    this.state = { hasError: false, error: null }
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error }
  }

  override componentDidCatch(error: Error, info: React.ErrorInfo): void {
    try {
      logger.error('APP', 'React render error caught by error boundary', {
        error: error.message,
        componentStack: info.componentStack ?? '',
      })
    } catch {
      // Logging must never break the fallback render.
    }
    this.setState({ hasError: true, error })
  }

  private handleReload = (): void => {
    window.location.reload()
  }

  private handleBackup = (): void => {
    try {
      void exportProjectBackup(this.props.state)
    } catch (err) {
      logger.error('APP', 'Emergency backup export failed in error boundary', {
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  private handleNativeDiagnostics = (): void => {
    try {
      void import('../mobileLogger')
        .then((module) => module.exportNativeDiagnosticReport())
        .catch((err: unknown) => {
          logger.error('APP', 'Native diagnostic export failed in error boundary', {
            error: err instanceof Error ? err.message : String(err),
          })
        })
    } catch (err) {
      logger.error('APP', 'Native diagnostic export failed in error boundary', {
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  private handleDiagnostics = (): void => {
    try {
      logger.downloadDiagnosticReport(this.props.state)
    } catch (err) {
      logger.error('APP', 'Diagnostic report download failed in error boundary', {
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  override render(): React.ReactNode {
    if (!this.state.hasError) return this.props.children

    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-white dark:bg-black p-4 text-black dark:text-white">
        <div className="flex w-full max-w-[480px] flex-col gap-3 rounded-none border border-black dark:border-white bg-white dark:bg-black p-4">
          <h2 className="text-[18px] font-bold text-black dark:text-white">
            DovePress encountered a display error
          </h2>

          <p className="text-[15px] text-black dark:text-white">
            Your manuscript data is preserved in local memory.
          </p>

          {this.state.error && (
            <p className="break-all text-[15px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
              {this.state.error.message}
            </p>
          )}

          <div className="flex flex-col gap-2">
            <button type="button" onClick={this.handleReload} className={PRIMARY_BUTTON}>
              Reload Workspace
            </button>

            <button type="button" onClick={this.handleBackup} className={SECONDARY_BUTTON}>
              Download Emergency Backup (.dovepress)
            </button>

            <button
              type="button"
              onClick={this.handleDiagnostics}
              className={SECONDARY_BUTTON}
            >
              Download Diagnostic Report
            </button>

            <button
              type="button"
              onClick={this.handleNativeDiagnostics}
              className={SECONDARY_BUTTON}
            >
              [EXPORT DIAGNOSTIC LOGS]
            </button>
          </div>
        </div>
      </div>
    )
  }
}

export default DoveErrorBoundary
