import chapters from '@/assets/dovepress-chapters.asset.json';
import design from '@/assets/dovepress-design.asset.json';
import read from '@/assets/dovepress-read.asset.json';
import exports from '@/assets/dovepress-export.asset.json';
import series from '@/assets/dovepress-series.asset.json';
import proof from '@/assets/dovepress-proof.asset.json';

export const paragraph = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.';
export const features = [
  { id: 'chapters', image: chapters.url, alt: 'Chapters that move: DovePress chapter editor', title: 'Lorem ipsum dolor sit amet.' },
  { id: 'themes', image: design.url, alt: 'Change the whole look in one tap: DovePress design settings', title: 'Consectetur adipiscing elit.' },
  { id: 'reader', image: read.url, alt: 'See it like a reader will: DovePress reader device options', title: 'Sed do eiusmod tempor.' },
  { id: 'export', image: exports.url, alt: 'Export it and it is yours: DovePress EPUB and PDF export', title: 'Ut labore et dolore magna.' },
  { id: 'series', image: series.url, alt: 'A series that stays consistent: DovePress series settings', title: 'Ut enim ad minim veniam.' },
  { id: 'proof', image: proof.url, alt: 'Proof it like a real book: DovePress fullscreen proofing', title: 'Quis nostrud exercitation.' },
];
export const plans = [
  { id: 'free', name: 'Free', cents: 0, basis: '$0', facts: ['Export: EPUB 3 and PDF', 'Themes: 3 free themes', 'Theme choices: Basic, fiction, romance', 'Cover upload: Included', 'Proofing: Included', 'Find and Replace: Included', 'Auto-save: Included', 'Re-exports: Free, forever', 'DovePress page: At the back, visible in preview'] },
  { id: 'book', name: 'Book Pass', cents: 499, basis: 'Once per book', facts: ['Themes: All themes', 'Custom theming: Included for this book, forever', 'Re-exports: Free, forever', 'DovePress page: Removed'] },
  { id: 'series', name: 'Series Pass', cents: 1499, basis: 'Once per series', facts: ['Book Pass: Every book in this series, forever', 'Re-exports: Free, forever'] },
  { id: 'removal', name: 'Remove the DovePress page', cents: 499, basis: 'Once per book', facts: ['DovePress page: Removed', 'With Book Pass: Included free'] },
] as const;
export const priceLabel = (cents: number): string => cents === 0 ? '$0' : `$${(cents / 100).toFixed(2)}`;
export function websiteHead(title: string, description: string) {
  return { meta: [{ title }, { name: 'description', content: description }, { property: 'og:title', content: title }, { property: 'og:description', content: description }, { property: 'og:type', content: 'website' }, { name: 'twitter:card', content: 'summary_large_image' }] };
}
