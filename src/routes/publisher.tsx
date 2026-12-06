
import { createFileRoute, ClientOnly } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';
import appCss from '../styles.css?url';

// App side only: no website imports. The formatter renders full-screen with the
// app stylesheet and the Google Fonts it has always loaded.
const DovePressApp = lazy(() => import('../dovepress/App'));

const title = 'DovePress — Publisher';
const description = 'DovePress book formatter. Manuscript in, EPUB 3 and PDF out.';

export const Route = createFileRoute('/publisher')({
  head: () => ({
    meta: [
      { title },
      { name: 'description', content: description },
      { property: 'og:title', content: title },
      { property: 'og:description', content: description },
      { property: 'og:type', content: 'website' },
      { name: 'twitter:card', content: 'summary_large_image' },
    ],
    links: [
      { rel: 'stylesheet', href: appCss },
      { rel: 'preconnect', href: 'https://fonts.googleapis.com' },
      { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossOrigin: 'anonymous' },
      { rel: 'stylesheet', href: 'https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&family=Playfair+Display:ital,wght@0,400;0,600;0,700;1,400;1,600&family=Libre+Baskerville:ital,wght@0,400;0,700;1,400&family=Lato:ital,wght@0,300;0,400;0,700;1,300;1,400&family=Merriweather:ital,wght@0,300;0,400;0,700;1,300;1,400&family=EB+Garamond:ital,wght@0,400;0,500;0,600;1,400;1,500&family=Cormorant+Garamond:ital,wght@0,300;0,400;0,600;1,300;1,400&family=Crimson+Text:ital,wght@0,400;0,600;1,400;1,600&family=Lora:ital,wght@0,400;0,500;0,600;1,400;1,500&family=Source+Serif+4:ital,wght@0,300;0,400;0,600;1,300;1,400&display=swap' },
    ],
  }),
  component: Publisher,
});

function Loading() {
  return <div className="publisher-loading">Loading DovePress…</div>;
}

function Publisher() {
  return (
    <main className="publisher-app">
      <ClientOnly fallback={<Loading />}>
        <Suspense fallback={<Loading />}>
          <DovePressApp />
        </Suspense>
      </ClientOnly>
    </main>
  );
}
