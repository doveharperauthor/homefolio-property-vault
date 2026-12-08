/**
 * Pure formatting helper for the preflight error banner's count clause.
 * Extracted so 0/1/N × errors/warnings combinations are unit-testable
 * without a full app render, and so the banner can never regress into
 * leaking a stray terminator string again.
 */
export function formatPreflightErrorBannerText(
  errorCount: number,
  warningCount: number,
): string {
  const errorWord = errorCount === 1 ? 'error' : 'errors';
  const warningWord = warningCount === 1 ? 'warning' : 'warnings';
  return `✕ Preflight Errors (${errorCount} ${errorWord}, ${warningCount} ${warningWord}) — Print Rejection Likely`;
}
