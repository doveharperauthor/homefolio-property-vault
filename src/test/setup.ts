import "@testing-library/jest-dom/vitest";

// jsdom-only gaps: guard so files running under `// @vitest-environment node`
// (e.g. the legacy .doc extraction test, which needs one real Buffer class)
// can still load this setup file.
if (typeof window !== "undefined") {
Object.defineProperty(window, "scrollTo", {
  writable: true,
  value: () => {},
});

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
  }),
});
}
