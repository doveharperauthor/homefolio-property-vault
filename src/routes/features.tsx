import { createFileRoute } from '@tanstack/react-router';
import { FeaturesPage } from '@/website/Website';
import { websiteHead } from '@/website/content';
export const Route = createFileRoute('/features')({ head: () => websiteHead('DovePress — Features', 'Lorem ipsum dolor sit amet, consectetur adipiscing elit.'), component: FeaturesPage });
