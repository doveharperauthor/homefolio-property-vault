/**
 * Recording fake jsPDF — a double for the THIRD-PARTY `jspdf` boundary only.
 * No app code is imported or mocked here: pure call recording + deterministic
 * monospace measurement, so tests can assert on real drawn text/placement
 * (real jsPDF bytes are compressed and glyph-indexed, so text is unrecoverable).
 *
 * Usage from a test file:
 *   vi.mock('jspdf', async () => {
 *     const { RecordingJsPDF } = await import('./helpers/recordingPdf');
 *     return { jsPDF: RecordingJsPDF };
 *   });
 *
 * Recorded shape (plain arrays, in call order) — `doc.calls.<method>`:
 *   addFileToVFS:    { file, data }[]            // data = base64 payload, decodable to real TTF bytes
 *   addFont:         { file, family, style }[]
 *   setFont:         { family, style }[]
 *   setFontSize:     number[]
 *   setTextColor:    unknown[][]                 // raw argument list per call
 *   text:            TextCall[]                  // { text, x, y, options, fontName, fontStyle, fontSize, page, kind, order }
 *   textWithLink:    TextCall[]                  // options.url holds the link target
 *   splitTextToSize: { text, maxWidth, lines }[]
 *   addPage:         { format, orientation, page }[]   // page = page number AFTER the add
 *   addImage:        { data, format, x, y, w, h }[]
 *   output:          { type }[]
 *   getNumberOfPages:number[]                    // returned values
 *   getFontSize:     number[]                    // returned values
 *   getFont:         { fontName, fontStyle }[]   // returned values
 *
 * Convenience: `doc.drawn` (text + textWithLink merged in draw order),
 * `doc.textOnPage(n)`, `doc.pageCount`.
 *
 * Measurement model (identical to the fake in pdfJustification.test.ts):
 * EVERY character, spaces included, is 6 units wide, independent of font size.
 * getTextDimensions -> { w: len * 6, h: fontSize * 1.2 } (12 at the body size 10).
 * splitTextToSize -> greedy word wrap at floor(maxWidth / 6) characters; an
 * over-long word is hard-split across lines at the boundary with NO hyphen,
 * mirroring real jsPDF.
 *
 * Page size: `new RecordingJsPDF({ unit: 'pt', format: [w, h] })` uses those
 * numbers as points (no unit conversion is performed); the default is the 6x9
 * trim, 432 x 648. `orientation: 'landscape'` swaps width/height.
 *
 * Registry: every constructed instance pushes itself into `createdDocs`.
 * `buildPdf` constructs TWO instances (measure pass, then render pass).
 * `renderDoc()` returns the LAST instance whose `output()` was called; if none
 * has called output yet, it falls back to the SECOND created instance (the
 * render pass), or the only instance when just one exists.
 */

export const CHAR_WIDTH = 6;

export interface RecordingTextOptions {
  align?: 'left' | 'center' | 'right';
  maxWidth?: number;
  url?: string;
  [key: string]: unknown;
}

export interface TextCall {
  text: string;
  x: number;
  y: number;
  options: RecordingTextOptions;
  fontName: string;
  fontStyle: string;
  fontSize: number;
  page: number;
  kind: 'text' | 'textWithLink';
  order: number;
}

export interface RecordingCalls {
  addFileToVFS: { file: string; data: string }[];
  addFont: { file: string; family: string; style: string }[];
  setFont: { family: string; style: string }[];
  setFontSize: number[];
  setTextColor: unknown[][];
  setFillColor: unknown[][];
  setDrawColor: unknown[][];
  line: { x1: number; y1: number; x2: number; y2: number; page: number }[];
  text: TextCall[];
  textWithLink: TextCall[];
  splitTextToSize: { text: string; maxWidth: number; lines: string[] }[];
  addPage: { format: unknown; orientation: unknown; page: number }[];
  addImage: { data: unknown; format: string; x: number; y: number; w: number; h: number }[];
  rect: { x: number; y: number; w: number; h: number }[];
  output: { type: string }[];
  getNumberOfPages: number[];
  getFontSize: number[];
  getFont: { fontName: string; fontStyle: string }[];
}

export interface RecordingJsPDFOptions {
  unit?: string;
  orientation?: string;
  format?: number[] | string;
  compress?: boolean;
  [key: string]: unknown;
}

export const createdDocs: RecordingJsPDF[] = [];

/** Empty the registry between tests (keeps the exported array identity). */
export function resetRecordingDocs(): void {
  createdDocs.length = 0;
}

/** The render-pass instance — see the registry note at the top of this file. */
export function renderDoc(): RecordingJsPDF {
  const produced = createdDocs.filter((d) => d.calls.output.length > 0);
  const doc = produced[produced.length - 1] ?? createdDocs[1] ?? createdDocs[0];
  if (!doc) throw new Error('RecordingJsPDF: no jsPDF instance has been constructed');
  return doc;
}

/** The measure-pass instance (first constructed). */
export function measureDoc(): RecordingJsPDF {
  const doc = createdDocs[0];
  if (!doc) throw new Error('RecordingJsPDF: no jsPDF instance has been constructed');
  return doc;
}

export class RecordingJsPDF {
  readonly calls: RecordingCalls = {
    addFileToVFS: [],
    addFont: [],
    setFont: [],
    setFontSize: [],
    setTextColor: [],
    setFillColor: [],
    setDrawColor: [],
    line: [],
    text: [],
    textWithLink: [],
    splitTextToSize: [],
    addPage: [],
    addImage: [],
    rect: [],
    output: [],
    getNumberOfPages: [],
    getFontSize: [],
    getFont: [],
  };

  pageCount = 1;

  private pageW = 432;
  private pageH = 648;
  private fontName = 'helvetica';
  private fontStyle = 'normal';
  private fontSize = 16;
  private drawOrder = 0;

  readonly internal = {
    pageSize: {
      getWidth: (): number => this.pageW,
      getHeight: (): number => this.pageH,
    },
  };

  constructor(options: RecordingJsPDFOptions = {}) {
    this.applyFormat(options.format, options.orientation);
    createdDocs.push(this);
  }

  private applyFormat(format: unknown, orientation: unknown): void {
    if (Array.isArray(format) && typeof format[0] === 'number' && typeof format[1] === 'number') {
      this.pageW = format[0];
      this.pageH = format[1];
    }
    if (orientation === 'landscape' && this.pageH > this.pageW) {
      const w = this.pageW;
      this.pageW = this.pageH;
      this.pageH = w;
    }
  }

  // --- fonts ---------------------------------------------------------------

  addFileToVFS(file: string, data: string): this {
    this.calls.addFileToVFS.push({ file, data });
    return this;
  }

  addFont(file: string, family: string, style: string = 'normal'): this {
    this.calls.addFont.push({ file, family, style });
    return this;
  }

  setFont(family: string, style: string = 'normal'): this {
    this.fontName = family;
    this.fontStyle = style;
    this.calls.setFont.push({ family, style });
    return this;
  }

  setFontSize(size: number): this {
    this.fontSize = size;
    this.calls.setFontSize.push(size);
    return this;
  }

  getFontSize(): number {
    this.calls.getFontSize.push(this.fontSize);
    return this.fontSize;
  }

  getFont(): { fontName: string; fontStyle: string } {
    const font = { fontName: this.fontName, fontStyle: this.fontStyle };
    this.calls.getFont.push(font);
    return font;
  }

  setTextColor(...args: unknown[]): this {
    this.calls.setTextColor.push(args);
    return this;
  }

  setFillColor(...args: unknown[]): this {
    this.calls.setFillColor.push(args);
    return this;
  }

  setDrawColor(...args: unknown[]): this {
    this.calls.setDrawColor.push(args);
    return this;
  }

  // Accent bars for letter / blockquote narrative blocks (renderStyledParagraphs).
  line(x1: number, y1: number, x2: number, y2: number): this {
    this.calls.line.push({ x1, y1, x2, y2, page: this.pageCount });
    return this;
  }

  // --- measurement ---------------------------------------------------------

  getTextWidth(text: string): number {
    return String(text ?? '').length * CHAR_WIDTH;
  }

  getTextDimensions(text: string): { w: number; h: number } {
    return { w: this.getTextWidth(text), h: this.fontSize * 1.2 };
  }

  splitTextToSize(text: string, maxWidth: number): string[] {
    const maxChars = Math.max(1, Math.floor(Math.max(1, maxWidth) / CHAR_WIDTH));
    const lines: string[] = [];
    for (const paragraph of String(text ?? '').split(/\r?\n/)) {
      let line = '';
      for (const rawWord of paragraph.split(' ')) {
        let word = rawWord;
        // Real jsPDF hard-splits over-long words with no hyphen.
        while (word.length > maxChars) {
          if (line !== '') {
            lines.push(line);
            line = '';
          }
          lines.push(word.slice(0, maxChars));
          word = word.slice(maxChars);
        }
        const candidate = line === '' ? word : line + ' ' + word;
        if (candidate.length > maxChars) {
          lines.push(line);
          line = word;
        } else {
          line = candidate;
        }
      }
      lines.push(line);
    }
    this.calls.splitTextToSize.push({ text: String(text ?? ''), maxWidth, lines: [...lines] });
    return lines;
  }

  // --- drawing -------------------------------------------------------------

  private recordText(
    kind: 'text' | 'textWithLink',
    text: string | string[],
    x: number,
    y: number,
    options?: RecordingTextOptions,
  ): void {
    const call: TextCall = {
      // jsPDF also accepts string[]; the app never does, so join for inspectability.
      text: Array.isArray(text) ? text.join('\n') : String(text ?? ''),
      x,
      y,
      options: options ?? {},
      fontName: this.fontName,
      fontStyle: this.fontStyle,
      fontSize: this.fontSize,
      page: this.pageCount,
      kind,
      order: this.drawOrder++,
    };
    this.calls[kind].push(call);
  }

  text(text: string | string[], x: number, y: number, options?: RecordingTextOptions): this {
    this.recordText('text', text, x, y, options);
    return this;
  }

  textWithLink(text: string, x: number, y: number, options?: RecordingTextOptions): this {
    this.recordText('textWithLink', text, x, y, options);
    return this;
  }

  addImage(
    data: unknown,
    format: string,
    x: number,
    y: number,
    w: number,
    h: number,
  ): this {
    this.calls.addImage.push({ data, format, x, y, w, h });
    return this;
  }

  // Placeholder boxes for missing images (renderStyledParagraphs).
  rect(x: number, y: number, w: number, h: number): this {
    this.calls.rect.push({ x, y, w, h });
    return this;
  }

  // --- pages / output ------------------------------------------------------

  addPage(format?: number[] | string, orientation?: string): this {
    this.applyFormat(format, orientation);
    this.pageCount += 1;
    this.calls.addPage.push({ format, orientation, page: this.pageCount });
    return this;
  }

  getNumberOfPages(): number {
    this.calls.getNumberOfPages.push(this.pageCount);
    return this.pageCount;
  }

  output(type: string = 'blob'): Blob | ArrayBuffer | string {
    this.calls.output.push({ type });
    if (type === 'blob') return new Blob([], { type: 'application/pdf' });
    if (type === 'arraybuffer') return new ArrayBuffer(0);
    return '';
  }

  // --- inspection helpers --------------------------------------------------

  /** text + textWithLink merged in the order they were drawn. */
  get drawn(): TextCall[] {
    return [...this.calls.text, ...this.calls.textWithLink].sort((a, b) => a.order - b.order);
  }

  textOnPage(page: number): TextCall[] {
    return this.drawn.filter((c) => c.page === page);
  }
}