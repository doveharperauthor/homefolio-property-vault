import websiteCss from './website.css?url';

// Website pages only. No Google Fonts and no app stylesheet here. The only web font is the
// local Fraunces file (/fonts/fraunces-bold.woff2), preloaded below. /publisher sets its own
// head with styles.css and the font links.
export function websiteHead(title: string, description: string) {
  return {
    meta: [
      { title },
      { name: 'description', content: description },
      { property: 'og:title', content: title },
      { property: 'og:description', content: description },
      { property: 'og:type', content: 'website' },
      { name: 'twitter:card', content: 'summary' },
    ],
    links: [
      { rel: 'stylesheet', href: websiteCss },
      { rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' },
      { rel: 'icon', href: '/favicon.ico', sizes: '16x16 32x32' },
      { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
      // Latin subset of Fraunces Bold, generated from fraunces-bold.ttf (which the app still uses).
      { rel: 'preload', href: '/fonts/fraunces-bold.woff2', as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' as const },
    ],
  };
}
