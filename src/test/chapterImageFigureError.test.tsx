// Fix 5 (Push 2 fix round): ChapterImageFigure must handle a getImageUrl
// rejection with the placeholder, not an unhandled rejection. imageStorage
// is the storage boundary, so it is the only thing mocked here.
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { ChapterImageFigure } from '../dovepress/components/ChapterImageFigure';

vi.mock('../dovepress/imageStorage', () => ({
  getImageUrl: vi.fn(async () => {
    throw new Error('storage boom');
  }),
}));

describe('ChapterImageFigure error handling (fix 5)', () => {
  it('shows the placeholder when getImageUrl rejects, and no rejection escapes', async () => {
    render(
      <ChapterImageFigure
        token={{ imageId: 'img_fig_boom', altText: 'A figure', alignment: 'center' }}
      />,
    );
    await waitFor(() => expect(screen.getByText('A figure')).toBeTruthy());
    expect(screen.queryByRole('img')).toBeNull();
    cleanup();
  });
});
