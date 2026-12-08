import { useEffect } from 'react';
import type { ThemeSettings, Chapter } from '../types';
import { loadFont } from '../fontCatalog';
import { chapterHeadingLines, plainTitle } from '../chapterFormat';
import { parseContentBlocks } from '../narrativeBlocks';
import { InlineText } from './InlineMarkdown';
import { ChapterImageFigure } from './ChapterImageFigure';
import { VerseBlock, LetterBlock, ChatBlock, BlockquoteBlock, CodeBlock } from './NarrativeElements';
import { FlourishSceneBreak } from './ThemeBlocks';
import { getFlourishSvg } from '../flourishes';
import { SubheadBlock } from './ThemeBlocks';

export function DesignPreview({ theme, chapter, title, author }: { theme: ThemeSettings; chapter?: Chapter | undefined; title: string; author: string }) {
  useEffect(() => { void loadFont(theme.bodyFont); void loadFont(theme.headingFont); }, [theme.bodyFont, theme.headingFont]);
  const content = chapter?.content || 'The sea does not forget. It carries its stories beneath green water, toward a light that never quite reaches them. They built the lighthouse anyway.\n\nThe keeper arrived in October, when the storms were beginning to find their voice. He climbed the iron stair and lit the light before unpacking a single book.\n\n***\n\nThat night, watching the beam sweep the water, he felt he was exactly where he belonged.';
  let first = true;
  const headingLines = chapterHeadingLines(chapter?.title || 'Chapter One', 1, theme.chapterNumberFormat ?? 'words-title');
  const headingText = headingLines.length === 2 ? (headingLines[1] ?? '') : (headingLines[0] ?? chapter?.title ?? 'Chapter One');
  return <article aria-label="Live design preview" className="design-page overflow-auto rounded-none border border-black shadow-none select-text" style={{ backgroundColor: theme.backgroundColor, color: theme.textColor, fontFamily: theme.bodyFont, fontSize: theme.bodyFontSize, lineHeight: theme.lineSpacing, padding: `${theme.marginTop}px ${theme.marginRight}px ${theme.marginBottom}px ${theme.marginLeft}px` }}>
    {theme.runningHeader && (theme.headerStyle ?? 'mirrored') !== 'none' && <header className="text-center text-xs opacity-60 mb-8" style={{ fontFamily: theme.headingFont }}>{(theme.headerStyle ?? 'mirrored') === 'mirrored' ? plainTitle(chapter?.title || title) : title}</header>}
    {headingLines.length === 2 && <p className="break-words" style={{ fontFamily: theme.headingFont, fontSize: theme.headingFontSize * 0.55, lineHeight: 1.2, textAlign: theme.chapterHeadingStyle === 'left' ? 'left' : 'center', letterSpacing: '0.15em', marginBottom: '0.5em' }}>{headingLines[0] ?? ''}</p>}
    <h3 className="mb-6 break-words" style={{ fontFamily: theme.headingFont, fontSize: theme.headingFontSize, lineHeight: 1.2, textAlign: theme.chapterHeadingStyle === 'left' ? 'left' : 'center', fontStyle: theme.chapterHeadingStyle === 'ornate' ? 'italic' : 'normal' }}><InlineText text={headingText} /></h3>
    {chapter?.epigraph ? <p className="break-words" style={{ fontStyle: 'italic', textAlign: 'center', marginBottom: '1em' }}><InlineText text={chapter.epigraph} /></p> : null}
    {chapter?.subtitle ? <p className="break-words" style={{ fontStyle: 'italic', textAlign: 'center', marginBottom: '1.5em' }}><InlineText text={chapter.subtitle} /></p> : null}
    {parseContentBlocks(content).map((block, i) => {
      if (block.kind === 'image') return <ChapterImageFigure key={i} token={block.token} />;
      if (block.kind === 'scene-break') {
        if (theme.sceneBreakType === 'flourish' && getFlourishSvg(theme.sceneBreakFlourishId ?? '')) {
          return <FlourishSceneBreak key={i} id={theme.sceneBreakFlourishId ?? ''} color={theme.textColor} />;
        }
        if (theme.sceneBreakType === 'image' && theme.sceneBreakImageId) return <ChapterImageFigure key={i} token={{ imageId: theme.sceneBreakImageId, altText: 'Scene break ornament', alignment: 'center' }} sceneBreak />;
        return <div key={i} className="text-center my-6 opacity-60">{theme.sceneBreakOrnament || block.text}</div>;
      }
      if (block.kind === 'verse') return <VerseBlock key={i} block={block} theme={theme} />;
      if (block.kind === 'letter') return <LetterBlock key={i} block={block} theme={theme} />;
      if (block.kind === 'chat') return <ChatBlock key={i} block={block} theme={theme} />;
      if (block.kind === 'blockquote') return <BlockquoteBlock key={i} block={block} theme={theme} />;
      if (block.kind === 'code') return <CodeBlock key={i} block={block} theme={theme} />;
      if (block.subhead) return <SubheadBlock key={i} level={block.subhead.level} text={block.subhead.text} theme={theme} />;
      const isFirst = first; first = false;
      return <p key={i} className={`${isFirst && theme.dropCaps ? 'drop-cap' : ''} ${isFirst && theme.firstLineSmallCaps ? 'small-caps-first-line' : ''}`} style={{ textIndent: theme.paragraphIndent && !isFirst ? '1.5em' : 0, marginBottom: theme.paragraphIndent ? 0 : '0.75em', ...(theme.justifyText === false ? { textAlign: 'left' } : {}) }}><InlineText text={block.text} /></p>;
    })}
    {(theme.runningFooter || theme.pageNumbers) && <footer className="relative flex justify-between text-xs opacity-60 mt-8"><span>{theme.runningFooter ? author : ''}</span><span className={theme.pageNumberPosition === 'centered' ? 'absolute left-1/2 -translate-x-1/2' : ''}>{theme.pageNumbers ? '1' : ''}</span></footer>}
  </article>;
}