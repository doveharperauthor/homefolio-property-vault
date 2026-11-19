import { useEffect } from 'react';
import type { ThemeSettings, Chapter } from '../types';
import { loadFont } from '../fontCatalog';

export function DesignPreview({ theme, chapter, title, author }: { theme: ThemeSettings; chapter?: Chapter | undefined; title: string; author: string }) {
  useEffect(() => { loadFont(theme.bodyFont); loadFont(theme.headingFont); }, [theme.bodyFont, theme.headingFont]);
  const content = chapter?.content || 'The sea does not forget. It carries its stories beneath green water, toward a light that never quite reaches them. They built the lighthouse anyway.\n\nThe keeper arrived in October, when the storms were beginning to find their voice. He climbed the iron stair and lit the light before unpacking a single book.\n\n***\n\nThat night, watching the beam sweep the water, he felt he was exactly where he belonged.';
  let first = true;
  return <article aria-label="Live design preview" className="design-page overflow-auto rounded-none border border-black shadow-none" style={{ backgroundColor: theme.backgroundColor, color: theme.textColor, fontFamily: theme.bodyFont, fontSize: theme.bodyFontSize, lineHeight: theme.lineSpacing, padding: `${theme.marginTop}px ${theme.marginRight}px ${theme.marginBottom}px ${theme.marginLeft}px` }}>
    {theme.runningHeader && <header className="text-center text-xs opacity-60 mb-8" style={{ fontFamily: theme.headingFont }}>{title}</header>}
    <h3 className="mb-6 break-words" style={{ fontFamily: theme.headingFont, fontSize: theme.headingFontSize, lineHeight: 1.2, textAlign: theme.chapterHeadingStyle === 'left' ? 'left' : 'center', fontStyle: theme.chapterHeadingStyle === 'ornate' ? 'italic' : 'normal' }}>{chapter?.title || 'Chapter One'}</h3>
    {content.split(/\n\s*\n/).filter(Boolean).map((paragraph, i) => {
      if (/^(\*\*\*|---|\* \* \*|—|❧|✦|§)$/.test(paragraph.trim())) return <div key={i} className="text-center my-6 opacity-60">{theme.sceneBreakOrnament || paragraph}</div>;
      const isFirst = first; first = false;
      return <p key={i} className={`${isFirst && theme.dropCaps ? 'drop-cap' : ''} ${isFirst && theme.firstLineSmallCaps ? 'small-caps-first-line' : ''}`} style={{ textIndent: theme.paragraphIndent && !isFirst ? '1.5em' : 0, marginBottom: theme.paragraphIndent ? 0 : '0.75em' }}>{paragraph}</p>;
    })}
    {(theme.runningFooter || theme.pageNumbers) && <footer className="flex justify-between text-xs opacity-60 mt-8"><span>{theme.runningFooter ? author : ''}</span><span>{theme.pageNumbers ? '1' : ''}</span></footer>}
  </article>;
}