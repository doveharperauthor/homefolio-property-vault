import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useState, type ComponentProps } from 'react';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { Toaster, toast } from 'sonner';
import '@testing-library/jest-dom/vitest';

import { ErrorDialog, ErrorAlert } from '../dovepress/components/ErrorDialog';
import DoveErrorBoundary from '../dovepress/components/DoveErrorBoundary';
import { AppError, ERR_BACKUP_CORRUPT, toAppError } from '../dovepress/errors';
import { parseProjectBackup } from '../dovepress/backup';
import type { DiagnosticReport } from '../dovepress/logger';

type AppState = ComponentProps<typeof DoveErrorBoundary>['state'];

async function blobText(blob: Blob): Promise<string> {
  if (typeof blob.text === 'function') return blob.text();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('could not read blob'));
    reader.readAsText(blob);
  });
}

/** Real, populated project state: the boundary serializes this for real. */
function makeState(): AppState {
  return {
    frontMatter: {
      title: 'The Dove Library',
      author: 'A. Writer',
      customFields: [{ id: 'cf-1', label: 'ISBN', value: '978-0-000000-00-0' }],
    },
    chapters: [
      { id: 'ch-1', title: 'Chapter One', content: 'First chapter words here' },
      { id: 'ch-2', title: 'Chapter Two', content: 'Second chapter has five words' },
    ],
    themes: [{ id: 'clean', name: 'Clean' }],
    activeThemeId: 'modern-minimal',
  } as AppState;
}

/**
 * Real host for the dialog: the primary action and the close affordance drive
 * actual rendered output, so the tests can observe their effects as a user does.
 */
function DialogHarness({ error }: { error: AppError }) {
  const [open, setOpen] = useState(true);
  const [retried, setRetried] = useState(false);

  if (!open) return <p>Dialog closed</p>;

  return (
    <>
      {retried ? <p>Restore retried</p> : null}
      <ErrorDialog
        error={error}
        primaryAction={{ label: 'Retry Restore', onClick: () => setRetried(true) }}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

// Browser-boundary capture only: object URLs, anchor downloads and the
// clipboard are non-deterministic host APIs. No application code is stubbed.
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;
const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

let downloadedBlobs: Blob[] = [];
let downloadNames: string[] = [];
let clipboardWrites: string[] = [];

beforeEach(() => {
  downloadedBlobs = [];
  downloadNames = [];
  clipboardWrites = [];

  URL.createObjectURL = ((blob: Blob) => {
    downloadedBlobs.push(blob);
    return `blob:dovepress/${downloadedBlobs.length}`;
  }) as typeof URL.createObjectURL;
  URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL;

  vi.spyOn(HTMLElement.prototype, 'click').mockImplementation(function (
    this: HTMLElement,
  ) {
    downloadNames.push(this.getAttribute('download') ?? '');
  });

  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (text: string) => {
        clipboardWrites.push(text);
      },
    },
  });
});

afterEach(() => {
  cleanup();
  toast.dismiss();
  vi.restoreAllMocks();
  URL.createObjectURL = originalCreateObjectURL;
  URL.revokeObjectURL = originalRevokeObjectURL;
  if (originalClipboard) {
    Object.defineProperty(navigator, 'clipboard', originalClipboard);
  } else {
    Reflect.deleteProperty(navigator, 'clipboard');
  }
});

describe('error UI', () => {
  it('ErrorDialog shows the error details and every button performs its real action', async () => {
    const error = ERR_BACKUP_CORRUPT('File is not valid JSON');

    render(
      <>
        <Toaster theme="light" />
        <DialogHarness error={error} />
      </>,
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

    fireEvent.click(screen.getByRole('button', { name: 'Retry Restore' }));
    expect(await screen.findByText('Restore retried')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Copy Error Details' }));
    expect(await screen.findByText('Error details copied.')).toBeInTheDocument();
    expect(clipboardWrites).toHaveLength(1);
    expect(clipboardWrites[0]).toBeDefined();
    const copied = JSON.parse(clipboardWrites[0]!) as {
      code: string;
      message: string;
      remediation: string;
    };
    expect(copied.code).toBe('ERR_BACKUP_CORRUPT');
    expect(copied.message).toContain('File is not valid JSON');
    expect(copied.remediation).toContain('Restore from a different backup file');

    fireEvent.click(
      screen.getByRole('button', { name: 'Download Diagnostic Log' }),
    );
    await waitFor(() => expect(downloadedBlobs).toHaveLength(1));
    expect(downloadNames[0]).toMatch(/^dovepress-diagnostic-.+\.json$/);
    expect(downloadedBlobs[0]).toBeDefined();
    const report = JSON.parse(await blobText(downloadedBlobs[0]!)) as DiagnosticReport;
    expect(report.app.name).toBe('DovePress');
    expect(Array.isArray(report.recentLogs)).toBe(true);
    expect(report.manuscriptSummary).toBeUndefined();

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Dialog closed')).toBeInTheDocument();

    cleanup();

    const fatal = Object.assign(ERR_BACKUP_CORRUPT('Backup device disconnected'), {
      severity: 'fatal' as const,
    });
    render(<DialogHarness error={fatal} />);
    expect(screen.getByText('FATAL')).toBeInTheDocument();
    expect(screen.queryByText('Dismiss')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Dialog closed')).toBeInTheDocument();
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

  it('DoveErrorBoundary catches a real child throw and exports real backup/diagnostic payloads', async () => {

    function Boom(): never {
      throw new Error('kaboom');
    }

    const state = makeState();

    // React logs the caught render error to console.error; silence it for
    // this intentionally-throwing render only.
    const consoleSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});

    try {
      render(
        <DoveErrorBoundary state={state}>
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

      fireEvent.click(
        screen.getByRole('button', {
          name: 'Download Emergency Backup (.dovepress)',
        }),
      );
      await waitFor(() => expect(downloadedBlobs).toHaveLength(1));
      expect(downloadNames[0]).toMatch(/\.dovepress$/);

      expect(downloadedBlobs[0]).toBeDefined();
      const backupText = await blobText(downloadedBlobs[0]!);
      const backup = JSON.parse(backupText) as {
        formatVersion: number;
        appName: string;
        state: AppState;
      };
      expect(backup.formatVersion).toBe(1);
      expect(backup.appName).toBe('DovePress');
      expect(backup.state.activeThemeId).toBe('modern-minimal');
      expect(backup.state.chapters).toHaveLength(2);

      // The emitted file must survive the real backup parser round-trip.
      const restored = parseProjectBackup(backupText);
      expect(restored.frontMatter.title).toBe('The Dove Library');
      expect(restored.chapters.map((chapter) => chapter.title)).toEqual([
        'Chapter One',
        'Chapter Two',
      ]);

      fireEvent.click(
        screen.getByRole('button', { name: 'Download Diagnostic Report' }),
      );
      await waitFor(() => expect(downloadedBlobs).toHaveLength(2));
      expect(downloadNames[1]).toMatch(/^dovepress-diagnostic-.+\.json$/);

      expect(downloadedBlobs[1]).toBeDefined();
      const report = JSON.parse(
        await blobText(downloadedBlobs[1]!),
      ) as DiagnosticReport;
      expect(report.app.name).toBe('DovePress');
      expect(report.manuscriptSummary?.chapterCount).toBe(2);
      expect(report.manuscriptSummary?.wordCount).toBe(9);
      expect(report.manuscriptSummary?.title).toBe('The Dove Library');
      expect(report.manuscriptSummary?.themeId).toBe('modern-minimal');
      expect(report.manuscriptSummary?.frontMatterCustomFieldCount).toBe(1);
      expect(
        report.recentLogs.some(
          (entry) =>
            entry.level === 'ERROR' &&
            entry.subsystem === 'APP' &&
            entry.message.includes('React render error'),
        ),
      ).toBe(true);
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
