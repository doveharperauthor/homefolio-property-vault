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

declare module 'word-extractor/lib/buffer-reader.js' {
  import type { Buffer } from 'buffer';
  export default class BufferReader {
    constructor(buffer: Buffer);
    open(): Promise<void>;
    close(): Promise<void>;
  }
}

declare module 'word-extractor/lib/word-ole-extractor.js' {
  import type BufferReader from 'word-extractor/lib/buffer-reader.js';
  export default class WordOleExtractor {
    extract(reader: BufferReader): Promise<{
      getBody(): string;
      getFootnotes(): string;
    }>;
  }
}
