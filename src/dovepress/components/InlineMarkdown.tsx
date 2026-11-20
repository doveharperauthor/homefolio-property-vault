import { Fragment } from 'react';
import type { ReactNode } from 'react';
import { parseInlineFormatting } from '../markdownInline';
import type { FormattedSpan } from '../types';

function renderSpan(span: FormattedSpan, key: number): ReactNode {
  const text = span.text;
  let inner: ReactNode = text;
  if (span.style === 'italic') inner = <em>{text}</em>;
  else if (span.style === 'bold') inner = <strong>{text}</strong>;
  else if (span.style === 'bolditalic') inner = <strong><em>{text}</em></strong>;
  if (span.url !== undefined) {
    return (
      <a key={key} href={span.url} target="_blank" rel="noopener noreferrer">
        {inner}
      </a>
    );
  }
  if (span.style === 'normal') return <Fragment key={key}>{text}</Fragment>;
  return <Fragment key={key}>{inner}</Fragment>;
}

export function InlineText({ text }: { text: string }): ReactNode {
  const spans = parseInlineFormatting(text);
  return <>{spans.map((span, i) => renderSpan(span, i))}</>;
}
