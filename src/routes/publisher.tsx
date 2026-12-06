import { createFileRoute, ClientOnly } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';
import { WebsiteFrame } from '@/website/Website';
import { websiteHead } from '@/website/content';
const DovePressApp = lazy(() => import('../dovepress/App'));
export const Route = createFileRoute('/publisher')({
  head: () => websiteHead('DovePress — Publisher', 'DovePress book formatter. Manuscript in, EPUB 3 and PDF out.'),
  component: Publisher,
});
function Loading() { return <div className="site-column site-loading">Loading DovePress…</div>; }
function Publisher() {
  return <WebsiteFrame publisher><main className="publisher-app"><ClientOnly fallback={<Loading />}><Suspense fallback={<Loading />}><DovePressApp /></Suspense></ClientOnly></main></WebsiteFrame>;
}
