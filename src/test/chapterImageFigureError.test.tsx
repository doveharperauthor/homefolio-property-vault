import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import * as figureModule from '../dovepress/components/ChapterImageFigure';
import { getImageUrl } from '../dovepress/imageStorage';
import { logger } from '../dovepress/logger';

vi.mock('../dovepress/imageStorage', () => ({ getImageUrl: vi.fn() }));

const ChapterImageFigure: React.ComponentType<any> =
  (figureModule as any).default ?? (figureModule as any).ChapterImageFigure;

function makeToken(imageId: string) {
  return { imageId, altText: 'A figure', alignment: 'center' as const };
}

describe('ChapterImageFigure states', () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;
  let infoSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.mocked(getImageUrl).mockReset();
    warnSpy = vi.spyOn(logger, 'warn');
    infoSpy = vi.spyOn(logger, 'info');
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('undefined url shows Loading image…', async () => {
    vi.mocked(getImageUrl).mockResolvedValue('blob:fake-url');

    render(<ChapterImageFigure token={makeToken('img_fig_loading')} />);

    expect(screen.getByText('Loading image…')).toBeTruthy();

    await waitFor(() => expect(screen.getByRole('img')).toBeTruthy());
    expect(screen.queryByText('Image missing')).toBeNull();
    expect(infoSpy).toHaveBeenCalledWith('MEDIA', 'Chapter image resolved', {
      imageId: 'img_fig_loading',
      resolved: true,
    });
  });

  it('null url shows Image missing and logs one MEDIA warn', async () => {
    vi.mocked(getImageUrl).mockResolvedValue(null);

    render(<ChapterImageFigure token={makeToken('img_fig_null')} />);

    await waitFor(() => expect(screen.getByText('Image missing')).toBeTruthy());
    expect(screen.getByText('A figure')).toBeTruthy();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      'MEDIA',
      'Chapter image missing; rendering placeholder',
      { imageId: 'img_fig_null' },
    );
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('rejected promise shows Image missing and logs one MEDIA warn', async () => {
    vi.mocked(getImageUrl).mockRejectedValue(new Error('storage boom'));

    render(<ChapterImageFigure token={makeToken('img_fig_boom')} />);

    await waitFor(() => expect(screen.getByText('Image missing')).toBeTruthy());
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('re-render does not refetch or re-warn when the record stays absent', async () => {
    // The warn guard cannot be proven by re-rendering alone: the effect only
    // re-runs when imageId changes, so a same-props rerender refetches
    // nothing either way. What this locks is the real behaviour — one
    // resolution (and one warn) across re-renders of the same token.
    vi.mocked(getImageUrl).mockResolvedValue(null);
    const element = <ChapterImageFigure token={makeToken('img_fig_once')} />;

    const { rerender } = render(element);

    await waitFor(() => expect(screen.getByText('Image missing')).toBeTruthy());

    rerender(element);
    await new Promise((r) => setTimeout(r, 0));

    expect(vi.mocked(getImageUrl)).toHaveBeenCalledTimes(1);
    const callsForImage = warnSpy.mock.calls.filter(
      (args: unknown[]) => (args[2] as { imageId?: string } | undefined)?.imageId === 'img_fig_once',
    );
    expect(callsForImage).toHaveLength(1);
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });
});