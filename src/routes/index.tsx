import { createFileRoute } from '@tanstack/react-router';
import { HomePage } from '@/website/Website';
import { websiteHead } from '@/website/content';

export const Route = createFileRoute('/')({
  head: () => websiteHead('DovePress — Home', 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt.'),
  component: HomePage,
});
