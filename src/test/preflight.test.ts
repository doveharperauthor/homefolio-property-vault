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

  // Recommendation copy assertions — verify every rule names real UI destinations.

  it('odd-page-count recommendation names the real controls', () => {
    const report = runPreflightInspection(makeState(), 101);
    const issue = report.issues.find((i) => i.id === 'odd-page-count');
    expect(issue).toBeDefined();
    expect(issue!.recommendation).toContain('Design tab');
    expect(issue!.recommendation).toContain('Advanced Print & Geometry');
    expect(issue!.recommendation).toContain('Chapters start on right-hand pages');
    expect(issue!.recommendation).toContain('Gutter margin');
  });

  it('gutter-margin recommendation uses prescribed wording and not "Themes panel"', () => {
    const report = runPreflightInspection(makeState({ gutterMargin: 18 }), 250);
    const issue = report.issues.find((i) => i.id === 'gutter-margin');
    expect(issue).toBeDefined();
    expect(issue!.recommendation).not.toContain('Themes panel');
    expect(issue!.recommendation).toContain('in the Design panel under Custom Theme Settings');
    expect(issue!.recommendation).toContain('Design tab');
    expect(issue!.recommendation).toContain('Advanced Print & Geometry');
    expect(issue!.recommendation).toContain('Gutter margin');
  });

  it('gutter-margin recommendation is numbered steps naming the stepper, not a slider', () => {
    const report = runPreflightInspection(makeState({ gutterMargin: 18 }), 250);
    const issue = report.issues.find((i) => i.id === 'gutter-margin');
    expect(issue).toBeDefined();
    expect(issue!.steps).toEqual([
      'Go to the Design tab.',
      'Open the "Advanced Print & Geometry · Heading Image" drawer in the Design panel under Custom Theme Settings.',
      'Move the Gutter margin stepper to at least 36 pt.',
    ]);
    expect(issue!.steps.join(' ')).not.toContain('slider');
    expect(issue!.recommendation).toBe(issue!.steps.join(' '));
  });

  it('missing-copyright recommendation names Edit details and Copyright page field', () => {
    const report = runPreflightInspection(makeState({ copyrightText: '' }), 100);
    const issue = report.issues.find((i) => i.id === 'missing-copyright');
    expect(issue).toBeDefined();
    expect(issue!.recommendation).toContain('Edit details');
    expect(issue!.recommendation).toContain('Copyright page');
    expect(issue!.steps).toEqual([
      'Tap the book-title button at the top left of the workspace ("Edit details").',
      'Fill in the "Copyright page" field.',
    ]);
  });

  it('every multi-step issue exposes a `steps` array whose joined text equals `recommendation` (no prose-wall regressions)', () => {
    const report = runPreflightInspection(makeState({ gutterMargin: 18, copyrightText: '' }), 251);
    expect(report.issues.length).toBeGreaterThan(0);
    for (const issue of report.issues) {
      expect(Array.isArray(issue.steps)).toBe(true);
      expect(issue.steps.length).toBeGreaterThan(1);
      for (const step of issue.steps) {
        expect(typeof step).toBe('string');
        expect(step.length).toBeGreaterThan(0);
      }
      expect(issue.recommendation).toBe(issue.steps.join(' '));
    }
  });

  it('odd-page-count exposes numbered steps', () => {
    const report = runPreflightInspection(makeState(), 101);
    const issue = report.issues.find((i) => i.id === 'odd-page-count');
    expect(issue).toBeDefined();
    expect(issue!.steps).toEqual([
      'Go to the Design tab.',
      'Open the "Advanced Print & Geometry · Heading Image" drawer.',
      'Tick or untick the "Chapters start on right-hand pages" checkbox (Recto Chapter Starts), or use the Gutter margin stepper in that same drawer, to shift the page count by one.',
    ]);
  });

  it('markdown-headings exposes numbered steps', () => {
    const state: AppState = {
      ...makeState(),
      chapters: [{ id: 'ch-1', title: '# Bad Title', content: 'Words.', order: 0 }],
    };
    const report = runPreflightInspection(state, 100);
    const issue = report.issues.find((i) => i.id === 'markdown-headings');
    expect(issue).toBeDefined();
    expect(issue!.steps).toEqual([
      'Go to the Chapters tab.',
      "Open each chapter whose title starts with '#'.",
      'Remove the leading hash characters from the chapter title field.',
    ]);
  });

  it('markdown-headings recommendation names the Chapters tab', () => {
    const state: AppState = {
      ...makeState(),
      chapters: [{ id: 'ch-1', title: '# Bad Title', content: 'Words.', order: 0 }],
    };
    const report = runPreflightInspection(state, 100);
    const issue = report.issues.find((i) => i.id === 'markdown-headings');
    expect(issue).toBeDefined();
    expect(issue!.recommendation).toContain('Chapters tab');
  });

  it('a report with 1 error and 1 warning has matching issues array for banner display', () => {
    // 1 error (gutter) + 1 warning (odd page count) on a 251-page book with gutterMargin=18
    const report = runPreflightInspection(makeState({ gutterMargin: 18 }), 251);
    const errors = report.issues.filter((i) => i.severity === 'error');
    const warnings = report.issues.filter((i) => i.severity === 'warning');
    expect(errors).toHaveLength(1);
    expect(warnings).toHaveLength(1);
    // The banner must show both counts — verify the data the banner reads from
    expect(report.issues).toHaveLength(2);
    expect(report.status).toBe('error');
    // Confirm issue ids so the banner and list draw from the same source
    expect(errors[0]!.id).toBe('gutter-margin');
    expect(warnings[0]!.id).toBe('odd-page-count');
  });

  it('warns when active theme uses a WOFF custom font', async () => {
    const { registerCustomFontInBrowser, unregisterCustomFontFamily } = await import('../dovepress/customFontCatalog');

    const family = 'FancyWoff';
    const data = new Uint8Array([0, 1, 0, 0, 10, 12]).buffer;
    const record = {
      id: `${family}-normal`,
      family,
      style: 'normal' as const,
      format: 'woff' as const,
      fileName: 'FancyWoff.woff',
      byteLength: data.byteLength,
      data,
    };

    await registerCustomFontInBrowser(record as any);
    try {
      const base = makeState();
      const state: AppState = {
        ...base,
        themes: [
          {
            ...DEFAULT_THEMES[0]!,
            id: 'preflight-theme',
            name: 'Preflight',
            gutterMargin: 36,
            bodyFont: family,
          },
        ],
      };
      const report = runPreflightInspection(state, 10);
      const issue = report.issues.find((i) => i.id === 'custom-font-woff-pdf');
      expect(issue).toBeDefined();
      expect(issue!.severity).toBe('warning');
      expect(issue!.recommendation).toContain('Design tab');
      expect(issue!.recommendation).toContain('Fonts section');
      expect(issue!.recommendation).toContain('.ttf or .otf');
      expect(issue!.recommendation).not.toContain('Fonts panel');
      expect(issue!.steps).toEqual([
        'Go to the Design tab and find the Fonts section (FontManager).',
        `Import the .ttf or .otf version of ${family} there.`,
        'Use the theme font pickers (body font / heading font) to select it.',
      ]);
    } finally {
      unregisterCustomFontFamily(family);
    }
  });
});