import React, { useEffect, useRef, useState } from 'react';
import type { InlineImageToken } from '../types';
import { getImageUrl } from '../imageStorage';
import { logger } from '../logger';

interface ChapterImageFigureProps {
  token: InlineImageToken;
  sceneBreak?: boolean;
  onEdit?: (() => void) | undefined;
}

const ALIGNMENT_FIGURE_CLASS: Record<string, string> = {
  center: 'block mx-auto text-center my-4 max-w-[85%]',
  left: 'float-left mr-4 mb-2 max-w-[45%]',
  right: 'float-right ml-4 mb-2 max-w-[45%]',
  full: 'block w-full my-6',
};

function LoadingPlaceholder({ sceneBreak }: { sceneBreak?: boolean }): React.ReactElement {
  return (
    <div
      className={
        sceneBreak
          ? 'border border-black/20 dark:border-white/20 p-2 text-center text-xs italic mx-auto my-4 max-w-[160px]'
          : 'border border-black/20 dark:border-white/20 p-3 text-center text-xs italic my-4'
      }
    >
      Loading image…
    </div>
  );
}

function MissingPlaceholder({ altText, sceneBreak }: { altText: string; sceneBreak?: boolean }): React.ReactElement {
  return (
    <div
      className={
        sceneBreak
          ? 'border border-amber-500 dark:border-amber-400 p-2 text-center text-xs italic mx-auto my-4 max-w-[160px]'
          : 'border border-amber-500 dark:border-amber-400 p-3 text-center text-xs italic my-4'
      }
    >
      <div>Image missing</div>
      {altText ? <div className="mt-1 opacity-80">{altText}</div> : null}
    </div>
  );
}

export function ChapterImageFigure({ token, sceneBreak, onEdit }: ChapterImageFigureProps): React.ReactElement {
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  const missingLoggedRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setUrl(undefined);
    missingLoggedRef.current = null;
    getImageUrl(token.imageId)
      .then((resolved) => {
        if (!cancelled) {
          logger.info('MEDIA', 'Chapter image resolved', {
            imageId: token.imageId,
            resolved: resolved !== null,
          });
          if (resolved === null && missingLoggedRef.current !== token.imageId) {
            missingLoggedRef.current = token.imageId;
            logger.warn('MEDIA', 'Chapter image missing; rendering placeholder', {
              imageId: token.imageId,
            });
          }
          setUrl(resolved);
        }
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
    if (url === undefined) return <LoadingPlaceholder sceneBreak />;
    if (url === null) return <MissingPlaceholder altText={altText} sceneBreak />;
    return (
      <figure className="block mx-auto text-center my-4 max-w-[160px]">
        <img src={url} alt="" className="max-w-full h-auto mx-auto border border-black/10 dark:border-white/10" />
      </figure>
    );
  }

  if (url === undefined) return <LoadingPlaceholder />;
  if (url === null) return <MissingPlaceholder altText={altText} />;

  const figureClass = ALIGNMENT_FIGURE_CLASS[token.alignment] ?? ALIGNMENT_FIGURE_CLASS['center'];

  if (onEdit && !sceneBreak) {
    return (
      <div
        role="button"
        tabIndex={0}
        aria-label={`Edit image: ${altText}`}
        onClick={onEdit}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onEdit(); } }}
        className="cursor-pointer"
      >
        <figure className={figureClass}>
          <img src={url} alt={altText} className="max-w-full h-auto mx-auto border border-black/10 dark:border-white/10" />
          {token.caption ? (
            <figcaption className="text-center text-xs italic mt-1.5 opacity-70 font-serif">{token.caption}</figcaption>
          ) : null}
        </figure>
      </div>
    );
  }

  return (
    <figure className={figureClass}>
      <img src={url} alt={altText} className="max-w-full h-auto mx-auto border border-black/10 dark:border-white/10" />
      {token.caption ? (
        <figcaption className="text-center text-xs italic mt-1.5 opacity-70 font-serif">{token.caption}</figcaption>
      ) : null}
    </figure>
  );
}