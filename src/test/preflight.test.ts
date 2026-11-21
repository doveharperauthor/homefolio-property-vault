import { describe, expect, it } from 'vitest';
import { runPreflightInspection } from '../dovepress/preflight';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { SAMPLE_FRONT_MATTER } from '../dovepress/sample';
import type { AppState } from '../dovepress/types';

function makeState(overrides: { gutterMargin?: number; copyrightText?: string } = {}): AppState {
  return {
    frontMatter: {
      ...SAMPLE_FRONT_MATTER,
      copyrightText: overrides.copyrightText ?? '© 2026 Jane Doe. All rights reserved.',
    },
    chapters: [{ id: 'ch-1', title: 'Chapter One', content: 'Words.', order: 0 }],
    cover: null,
    themes: [
      {
        ...DEFAULT_THEMES[0]!,
        id: 'preflight-theme',
        name: 'Preflight',
        gutterMargin: overrides.gutterMargin ?? 36,
      },
    ],
    activeThemeId: 'preflight-theme',
    series: [],
    books: [],
    activeBookId: 'default-book',
    viewMode: 'scroll',
    deviceMode: 'print',
    activePanel: 'export',
    rawText: '',
    isSaving: false,
    lastSaved: 0,
  };
}

describe('runPreflightInspection', () => {
  it('flags an odd page count as an IngramSpark parity warning', () => {
    const report = runPreflightInspection(makeState(), 101);
    expect(report.pageCount).toBe(101);
    const issue = report.issues.find(
      (i) => i.title === 'Odd Page Count (IngramSpark Parity)',
    );
    expect(issue).toBeDefined();
    expect(issue!.severity).toBe('warning');
    expect(report.status).toBe('warning');
  });

  it('errors when the gutter is below 36 pt on a 250-page book', () => {
    const report = runPreflightInspection(makeState({ gutterMargin: 18 }), 250);
    const issue = report.issues.find((i) => i.title === 'Insufficient Spine Gutter Margin');
    expect(issue).toBeDefined();
    expect(issue!.severity).toBe('error');
    expect(report.status).toBe('error');
  });

  it('passes cleanly when the gutter meets the threshold', () => {
    const report = runPreflightInspection(makeState({ gutterMargin: 36 }), 250);
    expect(report.issues).toHaveLength(0);
    expect(report.status).toBe('pass');
  });

  it('warns when copyright text is missing', () => {
    const report = runPreflightInspection(makeState({ copyrightText: '' }), 100);
    const issue = report.issues.find((i) => i.title === 'Missing Copyright Page');
    expect(issue).toBeDefined();
    expect(issue!.severity).toBe('warning');
  });

  it('applies the 54 pt gutter threshold above 500 pages', () => {
    const short = runPreflightInspection(makeState({ gutterMargin: 45 }), 502);
    expect(short.issues.find((i) => i.title === 'Insufficient Spine Gutter Margin')).toBeDefined();
    expect(short.status).toBe('error');

    const enough = runPreflightInspection(makeState({ gutterMargin: 54 }), 502);
    expect(enough.issues).toHaveLength(0);
    expect(enough.status).toBe('pass');
  });

  it('resolves overall status as error > warning > pass', () => {
    const both = runPreflightInspection(makeState({ gutterMargin: 18 }), 251);
    expect(both.issues.some((i) => i.severity === 'error')).toBe(true);
    expect(both.issues.some((i) => i.title === 'Odd Page Count (IngramSpark Parity)')).toBe(
      true,
    );
    expect(both.status).toBe('error');

    const warningOnly = runPreflightInspection(makeState(), 101);
    expect(warningOnly.status).toBe('warning');

    const clean = runPreflightInspection(makeState(), 100);
    expect(clean.status).toBe('pass');
  });
});