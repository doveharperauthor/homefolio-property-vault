export type FlourishId =
  | 'flourish-fleur'
  | 'flourish-ivy'
  | 'flourish-diamond'
  | 'flourish-scroll'
  | 'flourish-laurel'
  | 'flourish-deco'
  | 'flourish-star'
  | 'flourish-swirl';

export interface FlourishEntry {
  id: FlourishId;
  label: string;
  body: string;
}

const S = (inner: string) =>
  `<g fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">${inner}</g>`;
const F = (inner: string) => `<g fill="currentColor">${inner}</g>`;

export const FLOURISH_CATALOG: ReadonlyArray<FlourishEntry> = [
  {
    id: 'flourish-fleur',
    label: 'Fleuron',
    body:
      S('<path d="M8 12H62"/><path d="M98 12H152"/>') +
      F(
        '<path d="M80 3C74 8 74 16 80 21C86 16 86 8 80 3Z"/>' +
          '<path d="M80 12C72 6 66 8 64 12C66 16 72 18 80 12Z"/>' +
          '<path d="M80 12C88 6 94 8 96 12C94 16 88 18 80 12Z"/>',
      ),
  },
  {
    id: 'flourish-ivy',
    label: 'Ivy',
    body:
      S('<path d="M6 12C26 4 46 20 66 12S106 4 126 12S146 20 154 12"/>') +
      F(
        '<ellipse cx="36" cy="8" rx="5" ry="2.5" transform="rotate(-30 36 8)"/>' +
          '<ellipse cx="80" cy="12" rx="5" ry="2.5" transform="rotate(0 80 12)"/>' +
          '<ellipse cx="124" cy="16" rx="5" ry="2.5" transform="rotate(-30 124 16)"/>',
      ),
  },
  {
    id: 'flourish-diamond',
    label: 'Diamond',
    body:
      S('<path d="M10 12H66"/><path d="M94 12H150"/>') +
      F(
        '<path d="M80 4L88 12L80 20L72 12Z"/>' +
          '<path d="M66 12L69 9L72 12L69 15Z"/>' +
          '<path d="M88 12L91 9L94 12L91 15Z"/>',
      ),
  },
  {
    id: 'flourish-scroll',
    label: 'Scroll',
    body:
      S(
        '<path d="M10 12H60C66 12 68 6 64 5C60 4 58 10 64 12"/>' +
          '<path d="M150 12H100C94 12 92 6 96 5C100 4 102 10 96 12"/>',
      ) + F('<circle cx="80" cy="12" r="3"/>'),
  },
  {
    id: 'flourish-laurel',
    label: 'Laurel',
    body:
      S('<path d="M30 12H130"/>') +
      F(
        '<ellipse cx="40" cy="8" rx="4" ry="2" transform="rotate(-25 40 8)"/>' +
          '<ellipse cx="52" cy="8" rx="4" ry="2" transform="rotate(-25 52 8)"/>' +
          '<ellipse cx="64" cy="8" rx="4" ry="2" transform="rotate(-25 64 8)"/>' +
          '<ellipse cx="40" cy="16" rx="4" ry="2" transform="rotate(25 40 16)"/>' +
          '<ellipse cx="52" cy="16" rx="4" ry="2" transform="rotate(25 52 16)"/>' +
          '<ellipse cx="64" cy="16" rx="4" ry="2" transform="rotate(25 64 16)"/>' +
          '<ellipse cx="96" cy="8" rx="4" ry="2" transform="rotate(25 96 8)"/>' +
          '<ellipse cx="108" cy="8" rx="4" ry="2" transform="rotate(25 108 8)"/>' +
          '<ellipse cx="120" cy="8" rx="4" ry="2" transform="rotate(25 120 8)"/>' +
          '<ellipse cx="96" cy="16" rx="4" ry="2" transform="rotate(-25 96 16)"/>' +
          '<ellipse cx="108" cy="16" rx="4" ry="2" transform="rotate(-25 108 16)"/>' +
          '<ellipse cx="120" cy="16" rx="4" ry="2" transform="rotate(-25 120 16)"/>' +
          '<circle cx="80" cy="12" r="2.5"/>',
      ),
  },
  {
    id: 'flourish-deco',
    label: 'Art Deco',
    body:
      S(
        '<path d="M8 12H64"/><path d="M96 12H152"/>' +
          '<path d="M8 8H48"/><path d="M8 16H48"/>' +
          '<path d="M112 8H152"/><path d="M112 16H152"/>' +
          '<path d="M72 12L80 4L88 12L80 20Z"/>',
      ) + F('<path d="M76 12L80 8L84 12L80 16Z"/>'),
  },
  {
    id: 'flourish-star',
    label: 'Star',
    body:
      S('<path d="M10 12H62"/><path d="M98 12H150"/>') +
      F(
        '<polygon points="80,2 83.5,8.5 91,12 83.5,15.5 80,22 76.5,15.5 69,12 76.5,8.5"/>' +
          '<circle cx="66" cy="12" r="1.5"/>' +
          '<circle cx="94" cy="12" r="1.5"/>',
      ),
  },
  {
    id: 'flourish-swirl',
    label: 'Swirl',
    body:
      S(
        '<path d="M8 12C30 12 40 4 56 6C68 8 66 18 58 16C52 14 56 8 62 10"/>' +
          '<path d="M152 12C130 12 120 4 104 6C92 8 94 18 102 16C108 14 104 8 98 10"/>',
      ) + F('<circle cx="80" cy="12" r="2.5"/>'),
  },
];

const RASTER_WIDTH = 640;
const RASTER_HEIGHT = 96;

export function getFlourishSvg(
  id: string,
  size?: { width: number; height: number },
): string | null {
  const entry = FLOURISH_CATALOG.find((f) => f.id === id);
  if (!entry) return null;
  const w = size?.width ?? 160;
  const h = size?.height ?? 24;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 24" width="${w}" height="${h}">${entry.body}</svg>`;
}

/**
 * Rasterize a flourish to a PNG data URL for jsPDF. Never throws: returns
 * null when there is no document, no 2d context, a load failure, a timeout,
 * or a tainted-canvas error. The caller falls back to the text ornament.
 */
export function renderFlourishToDataUrl(id: string, color: string): Promise<string | null> {
  if (typeof document === 'undefined') return Promise.resolve(null);
  const svg = getFlourishSvg(id, { width: RASTER_WIDTH, height: RASTER_HEIGHT });
  if (!svg) return Promise.resolve(null);
  const colored = svg.split('currentColor').join(color);
  const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(colored);
  return new Promise((resolve) => {
    let settled = false;
    const done = (value: string | null): void => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const timeoutId = setTimeout(() => done(null), 3000);
    const canvas = document.createElement('canvas');
    canvas.width = RASTER_WIDTH;
    canvas.height = RASTER_HEIGHT;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      clearTimeout(timeoutId);
      done(null);
      return;
    }
    const img = new Image();
    img.onload = () => {
      clearTimeout(timeoutId);
      try {
        ctx.drawImage(img, 0, 0, RASTER_WIDTH, RASTER_HEIGHT);
        done(canvas.toDataURL('image/png'));
      } catch {
        done(null);
      }
    };
    img.onerror = () => {
      clearTimeout(timeoutId);
      done(null);
    };
    img.src = url;
  });
}
