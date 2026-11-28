import { useEffect } from 'react';
import type { ThemeSettings, Chapter } from '../types';
import { loadFont } from '../fontCatalog';
import { chapterHeadingLines, plainTitle } from '../chapterFormat';
import { isSceneBreakLine } from '../chapterDetector';
import { splitContentBlocks, parseInlineImageToken } from '../markdownInline';
import { InlineText } from './InlineMarkdown';
import { ChapterImageFigure } from './ChapterImageFigure';

export function DesignPreview({ theme, chapter, title, author }: { theme: ThemeSettings; chapter?: Chapter | undefined; title: string; author: string }) {
  useEffect(() => { void loadFont(theme.bodyFont); void loadFont(theme.headingFont); }, [theme.bodyFont, theme.headingFont]);
  const content = chapter?.content || 'The sea does not forget. It carries its stories beneath green water, toward a light that never quite reaches them. They built the lighthouse anyway.\n\nThe keeper arrived in October, when the storms were beginning to find their voice. He climbed the iron stair and lit the light before unpacking a single book.\n\n***\n\nThat night, watching the beam sweep the water, he felt he was exactly where he belonged.';
  let first = true;
  const headingLines = chapterHeadingLines(chapter?.title || 'Chapter One', 1, theme.chapterNumberFormat ?? 'words-title');
  const headingText = headingLines.length === 2 ? (headingLines[1] ?? '') : (headingLines[0] ?? chapter?.title ?? 'Chapter One');
  return <article aria-label="Live design preview" className="design-page overflow-auto rounded-none border border-black shadow-none" style={{ backgroundColor: theme.backgroundColor, color: theme.textColor, fontFamily: theme.bodyFont, fontSize: theme.bodyFontSize, lineHeight: theme.lineSpacing, padding: `${theme.marginTop}px ${theme.marginRight}px ${theme.marginBottom}px ${theme.marginLeft}px` }}>
    {theme.runningHeader && (theme.headerStyle ?? 'mirrored') !== 'none' && <header className="text-center text-xs opacity-60 mb-8" style={{ fontFamily: theme.headingFont }}>{(theme.headerStyle ?? 'mirrored') === 'mirrored' ? plainTitle(chapter?.title || title) : title}</header>}
    {headingLines.length === 2 && <p className="break-words" style={{ fontFamily: theme.headingFont, fontSize: theme.headingFontSize * 0.55, lineHeight: 1.2, textAlign: theme.chapterHeadingStyle === 'left' ? 'left' : 'center', letterSpacing: '0.15em', marginBottom: '0.5em' }}>{headingLines[0] ?? ''}</p>}
    <h3 className="mb-6 break-words" style={{ fontFamily: theme.headingFont, fontSize: theme.headingFontSize, lineHeight: 1.2, textAlign: theme.chapterHeadingStyle === 'left' ? 'left' : 'center', fontStyle: theme.chapterHeadingStyle === 'ornate' ? 'italic' : 'normal' }}><InlineText text={headingText} /></h3>
    {chapter?.epigraph ? <p className="break-words" style={{ fontStyle: 'italic', textAlign: 'center', marginBottom: '1em' }}><InlineText text={chapter.epigraph} /></p> : null}
    {chapter?.subtitle ? <p className="break-words" style={{ fontStyle: 'italic', textAlign: 'center', marginBottom: '1.5em' }}><InlineText text={chapter.subtitle} /></p> : null}
    {splitContentBlocks(content).map((block, i) => {
      const imageToken = parseInlineImageToken(block.trim());
      if (imageToken) return <ChapterImageFigure key={i} token={imageToken} />;
      if (isSceneBreakLine(block.trim())) {
        if (theme.sceneBreakType === 'image' && theme.sceneBreakImageId) return <ChapterImageFigure key={i} token={{ imageId: theme.sceneBreakImageId, altText: 'Scene break ornament', alignment: 'center' }} sceneBreak />;
        return <div key={i} className="text-center my-6 opacity-60">{theme.sceneBreakOrnament || block}</div>;
      }
      const isFirst = first; first = false;
      return <p key={i} className={`${isFirst && theme.dropCaps ? 'drop-cap' : ''} ${isFirst && theme.firstLineSmallCaps ? 'small-caps-first-line' : ''}`} style={{ textIndent: theme.paragraphIndent && !isFirst ? '1.5em' : 0, marginBottom: theme.paragraphIndent ? 0 : '0.75em' }}><InlineText text={block} /></p>;
    })}
    {(theme.runningFooter || theme.pageNumbers) && <footer className="relative flex justify-between text-xs opacity-60 mt-8"><span>{theme.runningFooter ? author : ''}</span><span className={theme.pageNumberPosition === 'centered' ? 'absolute left-1/2 -translate-x-1/2' : ''}>{theme.pageNumbers ? '1' : ''}</span></footer>}
  </article>;
}