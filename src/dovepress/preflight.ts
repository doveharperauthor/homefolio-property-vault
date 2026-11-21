import type { AppState } from './types';
import { effectiveFrontMatter } from './frontMatter';
import { getCustomFontDetails, isCustomFont } from './customFontCatalog';

export type PreflightStatus = 'pass' | 'warning' | 'error';

export interface PreflightIssue {
  id: string;
  severity: PreflightStatus;
  title: string;
  description: string;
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
    issues.push({
      id: 'odd-page-count',
      severity: 'warning',
      title: 'Odd Page Count (IngramSpark Parity)',
      description:
        'Total page count is ' +
        calculatedPageCount +
        '. IngramSpark requires an even page count.',
      recommendation:
        'Enable Recto Chapter Starts or adjust margins to reach an even page count.',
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
        recommendation: 'Increase gutter margin in the Themes panel.',
      });
    }
  }

  // Rule 3 — copyright / rights reservation text.
  if (!effectiveFrontMatter(state).copyrightText.trim()) {
    issues.push({
      id: 'missing-copyright',
      severity: 'warning',
      title: 'Missing Copyright Page',
      description: 'Your manuscript does not include copyright or rights reservation text.',
      recommendation: 'Add copyright details in Book Setup.',
    });
  }

  // Rule 4 — literal markdown headings left in chapter titles.
  if (state.chapters.some((ch) => ch.title.trimStart().startsWith('#'))) {
    issues.push({
      id: 'markdown-headings',
      severity: 'warning',
      title: 'Unprocessed Markdown Headings',
      description: 'One or more chapter titles contain literal hash symbols.',
      recommendation: "Remove leading '#' characters from chapter titles.",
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
      issues.push({
        id: offending.length > 1 ? 'custom-font-woff-pdf-' + font : 'custom-font-woff-pdf',
        severity: 'warning',
        title: 'Custom Font Not Print-Ready',
        description: `Print PDF requires TTF or OTF font. Please import the .ttf version of ${font} for print readiness.`,
        recommendation: `Import the .ttf or .otf version of ${font} in the Fonts panel, then select it in the theme.`,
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