import chapters from '@/assets/dovepress-chapters.asset.json';
import design from '@/assets/dovepress-design.asset.json';
import read from '@/assets/dovepress-read.asset.json';
import exports from '@/assets/dovepress-export.asset.json';
import series from '@/assets/dovepress-series.asset.json';
import proof from '@/assets/dovepress-proof.asset.json';

export const paragraph = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.';
export const steps = [
  { title: 'Paste your manuscript.', text: 'It stays in your browser. Nothing is uploaded.' },
  { title: 'Pick a look.', text: 'Choose a theme and the whole book changes with it.' },
  { title: 'Export your book.', text: 'Get an EPUB 3 and a PDF. Re-export free, any time.' },
];
export const features = [
  { id: 'chapters', image: chapters.url, alt: 'Chapters that move: DovePress chapter editor', title: 'Chapters in the wrong place? Move them.', description: 'See every chapter in one list and put them in the order your book needs.', detail: 'The order you set is the order in your exported book.' },
  { id: 'themes', image: design.url, alt: 'Change the whole look in one tap: DovePress design settings', title: 'Change the whole look in one tap.', description: 'Pick a theme — the fonts and spacing change on every page.', detail: 'Free includes Basic, fiction and romance. Book Pass unlocks every theme and custom theming for that book.' },
  { id: 'reader', image: read.url, alt: 'See it like a reader will: DovePress reader device options', title: 'This is what your reader actually sees.', description: 'Preview your book on different reader devices before you export.', detail: 'Switch devices and check the pages, then export when it reads right.' },
  { id: 'export', image: exports.url, alt: 'Export it and it is yours: DovePress EPUB and PDF export', title: 'From manuscript to finished book in one export.', description: 'One export gives you an ebook file (EPUB) and a PDF, ready to upload.', detail: 'The files are yours. Change something later and export again for free.' },
  { id: 'series', image: series.url, alt: 'A series that stays consistent: DovePress series settings', title: 'Book 2 should look like Book 1. Automatically.', description: 'Keep the same look across every book in a series.', detail: 'One Series Pass covers every book in the series, forever.' },
  { id: 'proof', image: proof.url, alt: 'Proof it like a real book: DovePress fullscreen proofing', title: 'Read it like a reader would, before anyone else does.', description: 'Read the whole book page by page, full screen, like a printed book.', detail: 'Fix what you find with Find and Replace. Auto-save keeps every change.' },
];
export const comparison = [
  { name: 'Reedsy Studio', line: "Free, but only 3 themes, and you can't change the fonts." },
  { name: 'Vellum', line: 'Starts at $199.99, and only runs on a Mac.' },
  { name: 'Scrivener', line: '$59.99, paid again for each computer type, and its export step (called Compile) takes real learning.' },
  { name: 'DovePress', line: 'Simple, and free. Every feature included.' },
];
export const plans = [
  { id: 'free', name: 'Free', cents: 0, basis: '$0', facts: ['Export: EPUB 3 and PDF', 'Themes: 3 free themes', 'Theme choices: Basic, fiction, romance', 'Cover upload: Included', 'Proofing: Included', 'Find and Replace: Included', 'Auto-save: Included', 'Re-exports: Free, forever', 'DovePress page: At the back, visible in preview'] },
  { id: 'book', name: 'Book Pass', cents: 499, basis: 'Once per book', facts: ['Themes: All themes', 'Custom theming: Included for this book, forever', 'Re-exports: Free, forever', 'DovePress page: Removed'] },
  { id: 'series', name: 'Series Pass', cents: 1499, basis: 'Once per series', facts: ['Book Pass: Every book in this series, forever', 'Re-exports: Free, forever'] },
  { id: 'removal', name: 'Remove the DovePress page', cents: 499, basis: 'Once per book', facts: ['DovePress page: Removed', 'With Book Pass: Included free'] },
] as const;
export const priceLabel = (cents: number): string => cents === 0 ? '$0' : `$${(cents / 100).toFixed(2)}`;
