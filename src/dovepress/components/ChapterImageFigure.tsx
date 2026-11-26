import React, { useEffect, useState } from 'react';
import type { InlineImageToken } from '../types';
import { getImageUrl } from '../imageStorage';
import { logger } from '../logger';

interface ChapterImageFigureProps {
  token: InlineImageToken;
  sceneBreak?: boolean;
}

const ALIGNMENT_FIGURE_CLASS: Record<string, string> = {
  center: 'block mx-auto text-center my-4 max-w-[85%]',
  left: 'float-left mr-4 mb-2 max-w-[45%]',
  right: 'float-right ml-4 mb-2 max-w-[45%]',
  full: 'block w-full my-6',
};

function Placeholder({ altText, sceneBreak }: { altText: string; sceneBreak?: boolean }): React.ReactElement {
  return (
    <div
      className={
        sceneBreak
          ? 'border border-black/20 dark:border-white/20 p-2 text-center text-xs italic mx-auto my-4 max-w-[160px]'
          : 'border border-black/20 dark:border-white/20 p-3 text-center text-xs italic my-4'
      }
    >
      {altText}
    </div>
  );
}

export function ChapterImageFigure({ token, sceneBreak }: ChapterImageFigureProps): React.ReactElement {
  const [url, setUrl] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    setUrl(undefined);
    getImageUrl(token.imageId)
      .then((resolved) => {
        if (!cancelled) setUrl(resolved);
      })
      .catch((err) => {
        logger.warn('MEDIA', 'Chapter image could not be resolved from storage', {
          error: err instanceof Error ? err.message : String(err),
        });
        if (!cancelled) setUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [token.imageId]);

  const altText = token.altText || '';

  if (sceneBreak) {
    if (!url) return <Placeholder altText={altText} sceneBreak />;
    return (
      <figure className="block mx-auto text-center my-4 max-w-[160px]">
        <img src={url} alt="" className="max-w-full h-auto mx-auto border border-black/10 dark:border-white/10" />
      </figure>
    );
  }

  if (!url) return <Placeholder altText={altText} />;

  const figureClass = ALIGNMENT_FIGURE_CLASS[token.alignment] ?? ALIGNMENT_FIGURE_CLASS['center'];

  return (
    <figure className={figureClass}>
      <img src={url} alt={altText} className="max-w-full h-auto mx-auto border border-black/10 dark:border-white/10" />
      {token.caption ? (
        <figcaption className="text-center text-xs italic mt-1.5 opacity-70 font-serif">{token.caption}</figcaption>
      ) : null}
    </figure>
  );
}