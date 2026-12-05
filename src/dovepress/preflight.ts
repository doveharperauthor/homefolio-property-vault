import type { AppState } from './types';
import { effectiveFrontMatter } from './frontMatter';
import { getCustomFontDetails, isCustomFont } from './customFontCatalog';

export type PreflightStatus = 'pass' | 'warning' | 'error';

export interface PreflightIssue {
  id: string;
  severity: PreflightStatus;
  title: string;
  description: string;
  /** Numbered action steps the author should follow to resolve this issue. */
  steps: string[];
  /** Steps flattened to one string, for consumers that want a single summary. */
  recommendation: string;
}

export interface PreflightReport {
  status: PreflightStatus;
  pageCount: number;
  issues: PreflightIssue[];
}

export function runPreflightInspection(
  state: AppState,
  calculatedPageCount: number,
): PreflightReport {
  const issues: PreflightIssue[] = [];

  // Rule 1 — IngramSpark parity.
  if (calculatedPageCount % 2 !== 0) {
    const oddPageSteps = [
      'Go to the Design tab.',
      'Open the "Advanced Print & Geometry · Heading Image" drawer.',
      'Tick or untick the "Chapters start on right-hand pages" checkbox (Recto Chapter Starts), or use the Gutter margin stepper in that same drawer, to shift the page count by one.',
    ];
    issues.push({
      id: 'odd-page-count',
      severity: 'warning',
      title: 'Odd Page Count (IngramSpark Parity)',
      description:
        'Total page count is ' +
        calculatedPageCount +
        '. IngramSpark requires an even page count.',
      steps: oddPageSteps,
      recommendation: oddPageSteps.join(' '),
    });
  }

  // Rule 2 — spine gutter clearance for the active theme.
  const theme = state.themes.find((t) => t.id === state.activeThemeId) ?? state.themes[0];
  if (theme) {
    const requiredThreshold =
      calculatedPageCount <= 150
        ? 27
        : calculatedPageCount <= 300
          ? 36
          : calculatedPageCount <= 500
            ? 45
            : 54;
    const activeGutter = theme.gutterMargin ?? 0;
    if (activeGutter < requiredThreshold) {
      const gutterSteps = [
        'Go to the Design tab.',
        'Open the "Advanced Print & Geometry · Heading Image" drawer in the Design panel under Custom Theme Settings.',
        'Move the Gutter margin stepper to at least ' + requiredThreshold + ' pt.',
      ];
      issues.push({
        id: 'gutter-margin',
        severity: 'error',
        title: 'Insufficient Spine Gutter Margin',
        description:
          'Current gutter is ' +
          activeGutter +
          ' pt. A ' +
          calculatedPageCount +
          '-page book requires at least ' +
          requiredThreshold +
          ' pt for binding clearance.',
        steps: gutterSteps,
        recommendation: gutterSteps.join(' '),
      });
    }
  }

  // Rule 3 — copyright / rights reservation text.
  if (!effectiveFrontMatter(state).copyrightText.trim()) {
    const copyrightSteps = [
      'Tap the book-title button at the top left of the workspace ("Edit details").',
      'Fill in the "Copyright page" field.',
    ];
    issues.push({
      id: 'missing-copyright',
      severity: 'warning',
      title: 'Missing Copyright Page',
      description: 'Your manuscript does not include copyright or rights reservation text.',
      steps: copyrightSteps,
      recommendation: copyrightSteps.join(' '),
    });
  }

  // Rule 4 — literal markdown headings left in chapter titles.
  if (state.chapters.some((ch) => ch.title.trimStart().startsWith('#'))) {
    const markdownHeadingSteps = [
      'Go to the Chapters tab.',
      "Open each chapter whose title starts with '#'.",
      'Remove the leading hash characters from the chapter title field.',
    ];
    issues.push({
      id: 'markdown-headings',
      severity: 'warning',
      title: 'Unprocessed Markdown Headings',
      description: 'One or more chapter titles contain literal hash symbols.',
      steps: markdownHeadingSteps,
      recommendation: markdownHeadingSteps.join(' '),
    });
  }

  // Rule 5 — imported WOFF/WOFF2 faces cannot be embedded in the print PDF.
  if (theme) {
    const offending = [...new Set([theme.bodyFont, theme.headingFont])].filter((font) => {
      if (!isCustomFont(font)) return false;
      const format = getCustomFontDetails(font)?.format;
      return format === 'woff' || format === 'woff2';
    });
    for (const font of offending) {
      const fontSteps = [
        'Go to the Design tab and find the Fonts section (FontManager).',
        `Import the .ttf or .otf version of ${font} there.`,
        'Use the theme font pickers (body font / heading font) to select it.',
      ];
      issues.push({
        id: offending.length > 1 ? 'custom-font-woff-pdf-' + font : 'custom-font-woff-pdf',
        severity: 'warning',
        title: 'Custom Font Not Print-Ready',
        description: `Print PDF requires TTF or OTF font. Please import the .ttf version of ${font} for print readiness.`,
        steps: fontSteps,
        recommendation: fontSteps.join(' '),
      });
    }
  }

  const status: PreflightStatus = issues.some((issue) => issue.severity === 'error')
    ? 'error'
    : issues.some((issue) => issue.severity === 'warning')
      ? 'warning'
      : 'pass';

  return { status, pageCount: calculatedPageCount, issues };
}