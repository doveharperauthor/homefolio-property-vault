import { createFileRoute } from '@tanstack/react-router';
import { HomePage } from '@/website/Website';
import { websiteHead } from '@/website/head';

export const Route = createFileRoute('/')({
  head: () => websiteHead('DovePress — Home', 'Paste your manuscript in and get a ready-to-publish book that looks like a real book.'),
  component: HomePage,
});
