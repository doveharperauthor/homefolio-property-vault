import type { CSSProperties, ReactElement } from 'react';
import type { ThemeSettings } from '../types';
import { resolveSubheadStyle } from '../themes';
import { InlineText } from './InlineMarkdown';
import { getFlourishSvg } from '../flourishes';

export function SubheadBlock({
  level,
  text,
  theme,
}: {
  level: 2 | 3;
  text: string;
  theme: ThemeSettings;
}): ReactElement {
  const style = resolveSubheadStyle(theme, level);
  const sharedStyle: CSSProperties = {
    fontFamily: style.fontFamily,
    fontSize: `${style.sizePx}px`,
    textAlign: style.align,
    fontVariant: style.smallCaps ? 'small-caps' : 'normal',
    letterSpacing: style.smallCaps ? '0.05em' : undefined,
    marginTop: '1.8em',
    marginBottom: '0.6em',
    lineHeight: 1.25,
    color: theme.textColor,
    fontWeight: 700,
  };
  return level === 2 ? (
    <h2 style={sharedStyle}>
      <InlineText text={text} />
    </h2>
  ) : (
    <h3 style={sharedStyle}>
      <InlineText text={text} />
    </h3>
  );
}

export function FlourishSceneBreak({
  id,
  color,
  width = 140,
  height = 20,
  style,
}: {
  id: string;
  color: string;
  width?: number;
  height?: number;
  style?: CSSProperties | undefined;
}): ReactElement | null {
  const svg = getFlourishSvg(id, { width, height });
  if (svg === null) return null;
  return (
    <div
      aria-hidden="true"
      style={{ display: 'flex', justifyContent: 'center', margin: '1.5em 0', color, ...style }}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
