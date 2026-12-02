import { createFileRoute, ClientOnly } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

// DovePress is fully browser-based (localStorage, file parsing, PDF/EPUB export), so it renders client-only.
const DovePressApp = lazy(() => import("../dovepress/App"));

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "DovePress — Free book formatter for indie authors" },
      { name: "description", content: "Turn your manuscript into a beautifully designed EPUB and ebook PDF, right in your browser." },
      { property: "og:title", content: "DovePress — Free book formatter for indie authors" },
      { property: "og:description", content: "Turn your manuscript into a beautifully designed EPUB and ebook PDF, right in your browser." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Loading() {
  return <div className="flex min-h-[100dvh] items-center justify-center text-sm text-gray-400">Loading DovePress…</div>;
}

function Index() {
  return (
    <ClientOnly fallback={<Loading />}>
      <Suspense fallback={<Loading />}>
        <DovePressApp />
      </Suspense>
    </ClientOnly>
  );
}
