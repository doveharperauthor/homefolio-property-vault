
<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## DovePress
- Legacy DOC import uses the lazy in-memory Word OLE reader; production Buffer/stream aliases and injection are client-only, while development uses optimizer aliases. Never import the filesystem/ZIP-based word-extractor entry point into the app or apply browser shims to production server builds, because browsers lack filesystem APIs and server dependencies require native Node exports.
- The app lives in src/dovepress/ and renders client-only from src/routes/publisher.tsx (ClientOnly + lazy): it relies on localStorage, file parsing and in-browser PDF/EPUB export, with no server or accounts by design; the separate mobile entry stays unchanged.
- Some imported files carry @ts-nocheck because they predate the template's strict index-access flags; remove it when touching a file and fixing its guards.
- PDF export fetches /fonts/*.ttf at runtime, so those fonts stay as real files in public/fonts.
- Font selectors, previews, PDF and EPUB exports share fontCatalog.ts and bundled TTF files; keep font choices consistent and exports independent of remote font services.
- The Themes tab uses DesignPreview for immediate feedback, and custom-theme creation/deletion is atomic in the app reducer so saved selections remain valid.
- DovePress opens on a Standalone/Series setup screen (state.setupDone) before the workspace; series, front matter and custom pages are edited there, not in a workspace tab, so book type is decided first.
- Series front matter lives on SeriesSettings.frontMatter; exports call withEffectiveFrontMatter so empty book fields fall back to the series value.
- The website and the app are two separate sides of one project. The website is src/website/ (Website.tsx, browser-safe content.ts, head.ts) plus the routes index.tsx, features.tsx and pricing.tsx. / is the website and /app redirects to /publisher, preserving the formatter's existing origin storage (localStorage key dovepress-state). If a file is needed on both sides, keep one copy per side instead of sharing it.
- Each side has its own stylesheet. Website pages load only src/website/website.css through websiteHead() in src/website/head.ts: plain CSS with its own small reset, no Tailwind, no Google Fonts, always light colours, and plain links with .site-button / .site-button-outline instead of the app's Button. The app uses src/styles.css (Tailwind), loaded with the Google Fonts links from the head() of src/routes/publisher.tsx; src/mobile-entry.tsx imports styles.css directly. src/routes/__root.tsx loads neither stylesheet nor Google Fonts, so its 404 and error pages use inline styles.
- /publisher shows only the formatter, full-screen inside main.publisher-app, with no website header or footer around it.
- src/test/boundaries.test.ts fails the test run if website code (src/website/** and the index, features and pricing routes) imports src/dovepress, src/components, src/hooks, src/lib/utils or styles.css, or if src/dovepress/** or publisher.tsx imports src/website. Fix the import rather than loosening the test.
- The iOS workflow skips pushes that only touch website files (paths-ignore in .github/workflows/build-ios.yml). If you add a website route or file outside src/website/, add it to that list too.
- The react-query wrapper was removed from the router and root route, but @tanstack/react-query stays in package.json: removing it without regenerating bun.lock breaks `bun install --frozen-lockfile` in the iOS job.
