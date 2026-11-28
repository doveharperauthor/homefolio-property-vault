import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { DesignPreview } from '../dovepress/components/DesignPreview';
import { DEFAULT_THEMES } from '../dovepress/themes';
import { saveImageRecord } from '../dovepress/imageStorage';
import type { Chapter, ThemeSettings, StoredImageRecord } from '../dovepress/types';

async function resetMediaDatabase(): Promise<void> {
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase('dovepress_media');
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

function makeRecord(overrides: Partial<StoredImageRecord> = {}): StoredImageRecord {
  const bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  return {
    id: 'img-1', fileName: 'photo.jpg', mimeType: 'image/jpeg', width: 800, height: 600,
    byteLength: bytes.byteLength, aspectRatio: 800 / 600, addedAt: Date.now(), data: bytes.buffer, ...overrides,
  };
}

function makeChapter(content: string): Chapter {
  return { id: 'ch1', title: 'Chapter One', content, order: 0 } as Chapter;
}

describe('DesignPreview images', () => {
  beforeEach(async () => {
    if (typeof URL.createObjectURL !== 'function') {
      (URL as any).createObjectURL = () => 'blob:fake';
    }
    await resetMediaDatabase();
    await saveImageRecord(makeRecord({ id: 'img_design1' }));
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('image-token block renders an img, not literal token text', async () => {
    const theme = { ...DEFAULT_THEMES[0]!, sceneBreakType: 'text' } as ThemeSettings;
    const chapter = makeChapter(
      'Opening line.\n\n![A lighthouse](image:img_design1 "The light"){align=center}\n\nClosing line.',
    );

    render(<DesignPreview theme={theme} chapter={chapter} title="Book" author="Author" />);

    await waitFor(() => expect(screen.getByRole('img')).toBeTruthy());
    expect(document.body.textContent ?? '').not.toContain('![A lighthouse](image:');
  });

  it('image scene break renders a figure when sceneBreakType is image', async () => {
    const theme = {
      ...DEFAULT_THEMES[0]!,
      sceneBreakType: 'image',
      sceneBreakImageId: 'img_design1',
    } as ThemeSettings;
    const chapter = makeChapter('First para.\n\n***\n\nSecond para.');

    render(<DesignPreview theme={theme} chapter={chapter} title="Book" author="Author" />);

    // The scene-break figure renders <img alt=""> (presentational), so
    // getByRole('img') does not see it — assert on the DOM img instead.
    // Exactly one figure, and it is the narrow scene-break figure, not a
    // chapter image: the fixture has no other images.
    await waitFor(() => expect(document.querySelector('figure img')).toBeTruthy());
    const figures = document.querySelectorAll('figure img');
    expect(figures).toHaveLength(1);
    expect(figures[0]!.closest('figure')?.className).toContain('max-w-[160px]');
  });

  it('text scene break renders the ornament, not a figure', async () => {
    const theme = {
      ...DEFAULT_THEMES[0]!,
      sceneBreakType: 'text',
      sceneBreakOrnament: '***',
    } as ThemeSettings;
    const chapter = makeChapter('First para.\n\n***\n\nSecond para.');

    render(<DesignPreview theme={theme} chapter={chapter} title="Book" author="Author" />);

    // The ornament renders as a plain div; a leaked '***' line would render
    // as a paragraph instead, so the element type is the discriminator —
    // a bare textContent check would pass on the exact regression this
    // test exists to catch.
    const ornament = screen.getByText('***');
    expect(ornament.tagName).toBe('DIV');
    expect(ornament.className).toContain('opacity-60');
    expect(screen.queryByRole('img')).toBeNull();
    expect(document.querySelector('figure')).toBeNull();
  });
});