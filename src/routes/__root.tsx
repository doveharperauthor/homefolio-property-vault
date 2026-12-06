
import {
  Outlet,
  Link,
  createRootRoute,
  useRouter,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, type CSSProperties, type ReactNode } from "react";

import { reportLovableError } from "../lib/lovable-error-reporting";

// The root shell loads no stylesheet and no web fonts. Each side brings its own:
// the website routes load src/website/website.css through websiteHead(), and
// /publisher loads src/styles.css plus Google Fonts in its own head(). The 404 and
// error screens below therefore style themselves inline, so they render correctly
// on any route without depending on either stylesheet.

const pageStyle: CSSProperties = {
  display: "flex",
  minHeight: "100dvh",
  alignItems: "center",
  justifyContent: "center",
  padding: "0 16px",
  margin: 0,
  background: "#FFFFFF",
  color: "#000000",
  fontFamily:
    'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  fontSize: "15px",
  lineHeight: 1.5,
};

const cardStyle: CSSProperties = {
  maxWidth: "28rem",
  width: "100%",
  textAlign: "center",
};

const codeStyle: CSSProperties = {
  margin: 0,
  fontSize: "72px",
  fontWeight: 700,
  lineHeight: 1,
};

const titleStyle: CSSProperties = {
  margin: "16px 0 0",
  fontSize: "20px",
  fontWeight: 700,
  lineHeight: 1.2,
};

const errorTitleStyle: CSSProperties = {
  margin: 0,
  fontSize: "20px",
  fontWeight: 700,
  lineHeight: 1.2,
};

const textStyle: CSSProperties = {
  margin: "8px 0 0",
  fontSize: "14px",
  color: "rgba(0, 0, 0, 0.6)",
};

const actionsStyle: CSSProperties = {
  marginTop: "24px",
  display: "flex",
  flexWrap: "wrap",
  justifyContent: "center",
  gap: "8px",
};

const buttonBase: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "8px 16px",
  border: "1px solid #000000",
  borderRadius: 0,
  font: "inherit",
  fontSize: "14px",
  fontWeight: 700,
  textDecoration: "none",
  cursor: "pointer",
};

const primaryButtonStyle: CSSProperties = {
  ...buttonBase,
  background: "#000000",
  color: "#FFFFFF",
};

const secondaryButtonStyle: CSSProperties = {
  ...buttonBase,
  background: "#FFFFFF",
  color: "#000000",
};

function NotFoundComponent() {
  return (
    <div style={pageStyle}>
      <div style={cardStyle}>
        <h1 style={codeStyle}>404</h1>
        <h2 style={titleStyle}>Page not found</h2>
        <p style={textStyle}>The page you're looking for doesn't exist or has been moved.</p>
        <div style={actionsStyle}>
          <Link to="/" style={primaryButtonStyle}>
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div style={pageStyle}>
      <div style={cardStyle}>
        <h1 style={errorTitleStyle}>This page didn't load</h1>
        <p style={textStyle}>
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div style={actionsStyle}>
          <button
            type="button"
            onClick={() => {
              router.invalidate();
              reset();
            }}
            style={primaryButtonStyle}
          >
            Try again
          </button>
          <a href="/" style={secondaryButtonStyle}>
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRoute({
  head: () => ({
    // Replace these placeholders with the app's name and description when first building the app.
    // Each content route, / included, must still set its own head(). Never add og:image or
    // twitter:image here: every page without its own would inherit the root's preview image.
    // No stylesheets or font links here: the website and /publisher each load their own.
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover" },
      { title: "DovePress" },
      { name: "description", content: "Free book formatter for independent authors" },
      { name: "author", content: "Lovable" },
      { property: "og:title", content: "DovePress" },
      { property: "og:description", content: "Free book formatter for independent authors" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:site", content: "@Lovable" },
    ],
    links: [{ rel: "icon", href: "/favicon.svg", type: "image/svg+xml" }],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  // Required: nested routes render here. Removing <Outlet /> breaks all child routes.
  return <Outlet />;
}
