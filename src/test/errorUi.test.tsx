import { describe, it, expect, vi, afterEach } from 'vitest';
import type { ComponentProps } from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

import { ErrorDialog, ErrorAlert } from '../dovepress/components/ErrorDialog';
import DoveErrorBoundary from '../dovepress/components/DoveErrorBoundary';
import { AppError, ERR_BACKUP_CORRUPT, toAppError } from '../dovepress/errors';

// The boundary only forwards `state` to exportProjectBackup /
// logger.downloadDiagnosticReport when those buttons are clicked, so the
// tests below can use an empty structural stand-in. Deriving the type from
// the component's own props keeps this file honest without depending on the
// internal state module path.
type AppState = ComponentProps<typeof DoveErrorBoundary>['state'];

afterEach(() => {
  cleanup();
});

describe('error UI', () => {
  it('ErrorDialog shows severity, code, title, message, remediation and all four buttons', () => {
    const error = ERR_BACKUP_CORRUPT('File is not valid JSON');

    render(
      <ErrorDialog
        error={error}
        primaryAction={{ label: 'Retry Restore', onClick: () => {} }}
        onClose={() => {}}
      />,
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('RECOVERABLE')).toBeInTheDocument();
    expect(screen.getByText('Backup file is corrupted')).toBeInTheDocument();
    expect(screen.getByText('[CODE: ERR_BACKUP_CORRUPT]')).toBeInTheDocument();
    expect(
      screen.getByText(/could not be read: File is not valid JSON/),
    ).toBeInTheDocument();
    expect(screen.getByText('How to fix this:')).toBeInTheDocument();
    expect(
      screen.getByText(/Restore from a different backup file/),
    ).toBeInTheDocument();

    expect(screen.getByText('Retry Restore')).toBeInTheDocument();
    expect(screen.getByText('Copy Error Details')).toBeInTheDocument();
    expect(screen.getByText('Download Diagnostic Log')).toBeInTheDocument();
    // severity is 'recoverable', so the close affordance is labelled Dismiss.
    expect(screen.getByText('Dismiss')).toBeInTheDocument();
    expect(screen.queryByText('Close')).toBeNull();
  });

  it('ErrorAlert renders the same details inline, with no dialog and no copy/dismiss actions', () => {
    const error = ERR_BACKUP_CORRUPT('File is not valid JSON');

    render(<ErrorAlert error={error} />);

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Backup file is corrupted')).toBeInTheDocument();
    expect(screen.getByText('[CODE: ERR_BACKUP_CORRUPT]')).toBeInTheDocument();
    expect(
      screen.getByText(/could not be read: File is not valid JSON/),
    ).toBeInTheDocument();
    expect(screen.getByText('How to fix this:')).toBeInTheDocument();
    expect(
      screen.getByText(/Restore from a different backup file/),
    ).toBeInTheDocument();
    expect(screen.getByText('Download Diagnostic Log')).toBeInTheDocument();

    expect(screen.queryByText('Copy Error Details')).toBeNull();
    expect(screen.queryByText('Dismiss')).toBeNull();
  });

  it('DoveErrorBoundary derives error state and renders the fallback card for a throwing child', () => {
    const boom = new Error('boom');
    const derived = DoveErrorBoundary.getDerivedStateFromError(boom);
    expect(derived.hasError).toBe(true);
    expect(derived.error).toBe(boom);

    function Boom(): never {
      throw new Error('kaboom');
    }

    const minimalState = {} as AppState;

    // React logs the caught render error to console.error; silence it for
    // this intentionally-throwing render only.
    const consoleSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});

    try {
      render(
        <DoveErrorBoundary state={minimalState}>
          <Boom />
        </DoveErrorBoundary>,
      );

      expect(
        screen.getByText('DovePress encountered a display error'),
      ).toBeInTheDocument();
      expect(
        screen.getByText('Your manuscript data is preserved in local memory.'),
      ).toBeInTheDocument();
      expect(screen.getByText(/kaboom/)).toBeInTheDocument();

      expect(
        screen.getByRole('button', { name: 'Reload Workspace' }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', {
          name: 'Download Emergency Backup (.dovepress)',
        }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Download Diagnostic Report' }),
      ).toBeInTheDocument();
    } finally {
      consoleSpy.mockRestore();
    }
  });

  it('toAppError wraps a plain storage quota Error into an AppError', () => {
    const q = new Error('Quota exceeded');
    q.name = 'QuotaExceededError';

    const app = toAppError(q, 'STORAGE');

    expect(app instanceof AppError).toBe(true);
    expect(app.subsystem).toBe('STORAGE');
    expect(app.message).toContain('Quota exceeded');
    // Plain Errors are wrapped generically; catalog factories are separate.
    expect(app.code).toBe('ERR_UNKNOWN');
  });

  it('ERR_BACKUP_CORRUPT keeps the reason in the message and uses its catalog code', () => {
    const error = ERR_BACKUP_CORRUPT('File is not valid JSON');

    expect(error.message).toContain('File is not valid JSON');
    expect(error.code).toBe('ERR_BACKUP_CORRUPT');
  });
});
