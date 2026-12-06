import { createFileRoute } from '@tanstack/react-router';
import { PricingPage } from '@/website/Website';
import { websiteHead } from '@/website/content';
export const Route = createFileRoute('/pricing')({ head: () => websiteHead('DovePress — Pricing', 'Lorem ipsum dolor sit amet. Consectetur adipiscing elit. Sed do eiusmod tempor.'), component: PricingPage });
