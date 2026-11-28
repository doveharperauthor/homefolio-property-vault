import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { renderSequenceItem } from '../dovepress/panels/PreviewPanel';
import type { AppState, ThemeSettings } from '../dovepress/types';
import type { ReadingItem } from '../dovepress/frontMatter';

// The custom-matter branch only reads these four theme fields.
const theme = {
  bodyFont: 'Space Mono, monospace',
  headingFont: 'Space Mono, monospace',
  bodyFontSize: 16,
  textColor: '#000000',
} as unknown as ThemeSettings;

// A matter page short-circuits before touching state.
const state = {} as AppState;

const customMatterItem = {
  kind: 'matter',
  page: {
    kind: 'custom',
    label: 'About the Author',
    value: 'Some author bio text.\n\nSecond paragraph.',
  },
} as unknown as ReadingItem;

describe('matter page height', () => {
  it('gives a custom matter page the full page height', () => {
    const element = renderSequenceItem(
      customMatterItem,
      theme,
      'scroll',
      state,
      Infinity,
    );

    const { container } = render(element as ReactElement);
    const page = container.firstElementChild as HTMLElement;

    expect(page.style.minHeight).toBe('800px');
  });
});
