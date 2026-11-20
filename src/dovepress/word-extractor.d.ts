// Minimal typings for word-extractor (no @types package exists).
declare module 'word-extractor' {
  interface WordDocument {
    getBody(): string;
    getFootnotes(): string;
    getEndnotes(): string;
    getHeaders(options?: unknown): string;
    getFooters(): string;
    getAnnotations(): string;
    getTextboxes(options?: unknown): string;
  }
  class WordExtractor {
    extract(source: unknown): Promise<WordDocument>;
  }
  export default WordExtractor;
}
