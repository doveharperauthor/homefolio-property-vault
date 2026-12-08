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

// jsdom's Blob lacks arrayBuffer()/text(); the importers use them. Polyfill
// via FileReader (same approach as fileImportAndFormatting.test.ts).
const blobProto = Blob.prototype as unknown as Record<string, unknown>;
if (typeof blobProto["arrayBuffer"] !== "function") {
  Object.defineProperty(Blob.prototype, "arrayBuffer", {
    writable: true,
    value(this: Blob): Promise<ArrayBuffer> {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(this);
      });
    },
  });
}
if (typeof blobProto["text"] !== "function") {
  Object.defineProperty(Blob.prototype, "text", {
    writable: true,
    value(this: Blob): Promise<string> {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(reader.error);
        reader.readAsText(this);
      });
    },
  });
}
}
