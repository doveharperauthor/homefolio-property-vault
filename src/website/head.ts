
import websiteCss from './website.css?url';

// Website pages only. No Google Fonts and no app stylesheet here:
// /publisher sets its own head with styles.css and the font links.
export function websiteHead(title: string, description: string) {
  return {
    meta: [
      { title },
      { name: 'description', content: description },
      { property: 'og:title', content: title },
      { property: 'og:description', content: description },
      { property: 'og:type', content: 'website' },
      { name: 'twitter:card', content: 'summary_large_image' },
    ],
    links: [{ rel: 'stylesheet', href: websiteCss }],
  };
}
