import type { PendingImage } from './scrivenerParser';
import type { ScrivenerStyleKind } from './scrivenerStyles';

export type { ScrivenerStyleKind } from './scrivenerStyles';

export interface ScrivenerCommentEntry {
  text: string;
  footnote: boolean;
}

/** `\ansicpg` values mapped to TextDecoder labels. */
const CODEPAGE_LABELS: Record<number, string> = {
  874: 'windows-874',
  932: 'shift_jis',
  936: 'gbk',
  949: 'euc-kr',
  950: 'big5',
  1250: 'windows-1250',
  1251: 'windows-1251',
  1252: 'windows-1252',
  1253: 'windows-1253',
  1254: 'windows-1254',
  1255: 'windows-1255',
  1256: 'windows-1256',
  1257: 'windows-1257',
  1258: 'windows-1258',
  8859: 'iso-8859-1',
  10000: 'macintosh',
  28591: 'iso-8859-1',
};

/** Returns null when the codepage is unmapped or the runtime lacks the decoder. */
function decoderForCodepage(cp: number): TextDecoder | null {
  const label = CODEPAGE_LABELS[cp];
  if (!label) return null;
  try {
    return new TextDecoder(label);
  } catch {
    return null;
  }
}

export interface ScrivenerRtfContext {
  projectTitle: string;
  authorName: string;
  resolveStyle: (index: number, kind: 'para' | 'char') => ScrivenerStyleKind;
  comments: Map<string, ScrivenerCommentEntry>; // scrivcmt UUID (lowercase) -> sidecar entry
  /**
   * Shared across every document in one project parse so image placeholder ids
   * never repeat. When absent, numbering starts at 1 for this document only.
   */
  imageCounter?: ScrivenerImageCounter;
}

export interface ScrivenerImageCounter {
  next: number;
}

/** Returns the text from `start` to the end of the group whose depth is `depth`. */
function groupTextFrom(src: string, start: number, depth: number): string {
  let d = depth;
  let j = start;
  while (j < src.length) {
    const ch = src.charAt(j);
    if (ch === '{') d++;
    else if (ch === '}') {
      d--;
      if (d < depth) break;
    }
    j++;
  }
  return src.slice(start, j);
}

export interface ScrivenerRtfResult {
  markdown: string;
  footnotes: string[];
  pendingImages: PendingImage[];
  annotationCount: number;
  linkCount: number;
  tableCount: number;
  listCount: number;
  skippedImageCount: number;
  /** True when the document's \ansicpg names a codepage DovePress cannot decode. */
  encodingFallback: boolean;
}

interface ScanResult {
  text: string;
  footnotes: string[];
  pendingImages: PendingImage[];
  annotationCount: number;
  linkCount: number;
  tableCount: number;
  listCount: number;
  skippedImageCount: number;
  encodingFallback: boolean;
}

// Destinations whose content never belongs in the output.
const SKIP_DESTINATIONS = new Set([
  'fonttbl', 'colortbl', 'stylesheet', 'info', 'footnote', 'annotation',
  'fldinst', 'listtable', 'listoverride', 'generator', 'themedata',
]);

// Minimal RTF -> Markdown: CP1252 byte decode, group state stack, bold/italic markers.
export function parseRtfText(buffer: ArrayBuffer): string {
  return scanRtf(buffer, 'plain').text;
}

export function parseScrivenerRtf(buffer: ArrayBuffer, ctx: ScrivenerRtfContext): ScrivenerRtfResult {
  const r = scanRtf(buffer, 'scrivener', ctx.comments, (index, kind) => ctx.resolveStyle(index, kind));
  const images = renumberImages(r.text, r.pendingImages, ctx.imageCounter ?? { next: 0 });
  return {
    markdown: postProcess(images.text, ctx),
    footnotes: r.footnotes
      .map((f) => fillPlaceholders(f, ctx).replace(/\s+/g, ' ').trim())
      .filter(Boolean),
    pendingImages: images.pendingImages,
    annotationCount: r.annotationCount,
    linkCount: r.linkCount,
    tableCount: r.tableCount,
    listCount: r.listCount,
    skippedImageCount: r.skippedImageCount,
    encodingFallback: r.encodingFallback,
  };
}

type StyleResolver = (index: number, kind: 'para' | 'char') => ScrivenerStyleKind;

/** True for a numbered Ps opener whose style resolves to 'code'. Closers and bare markers never do. */
function isCodeOpener(closer: string, num: string | undefined, resolve: StyleResolver): boolean {
  return closer === '' && num !== undefined && resolve(Number(num), 'para') === 'code';
}

// Shared scanner. 'plain' keeps the original behavior; 'scrivener' adds footnotes,
// annotations, images, tables, lists and \ucN handling.
function scanRtf(
  buffer: ArrayBuffer,
  mode: 'plain' | 'scrivener',
  comments?: Map<string, ScrivenerCommentEntry>,
  resolveStyle?: StyleResolver,
): ScanResult {
  const scr = mode === 'scrivener';
  let src = new TextDecoder('windows-1252').decode(new Uint8Array(buffer));
  let annotationCount = 0, linkCount = 0, tableCount = 0, listCount = 0, skippedImageCount = 0;
  if (scr) {
    // Rewrite Scrivener's custom control words into letters-only words the scanner can read.
    src = src
      // Windows form: escaped braces are text-level markers, not groups
      // (\{\\Scrv_fn=...\\end_Scrv_fn\}). Rewrite complete pairs only: a lone
      // literal opener in prose (a manuscript documenting the markup) must
      // not capture the text after it. Must run before the rules below, or
      // they match the second backslash of \\ and leave the marker as text.
      .replace(
        /\\\{\\\\Scrv_fn=?((?:(?!\\\{\\\\Scrv_fn)[\s\S])*?)\\\\end_Scrv_fn\\\}/gi,
        (_m, body: string) => '{\\scrvfn ' + body + '\\scrvfnend }',
      )
      .replace(
        /\\\{\\\\Scrv_annot((?:(?!\\\{\\\\Scrv_annot)[\s\S])*?)\\\\end_Scrv_annot\\\}/gi,
        (_m, body: string) => '{\\scrvannot ' + body + '\\scrvannotend }',
      )
      .replace(/\\end_scrv_fn/gi, '\\scrvfnend ')
      .replace(/\\end_scrv_annot/gi, '\\scrvannotend ')
      .replace(/\\scrv_fn=?/gi, '\\scrvfn ')
      .replace(/\\scrv_annot/gi, '\\scrvannot ');
    // scrivcmt:// references are counted or collected when the fldinst group is scanned.
    // scrivcmt:// fields are comments, not links, so they are excluded here.
    {
      // Count HYPERLINK fields as text links, except fields whose \fldrslt
      // group holds a picture: those import as a bare image token.
      const groupAt = (s: string, open: number): string => {
        let depth = 0;
        for (let i = open; i < s.length; i++) {
          const c = s[i];
          if (c === '\\') {
            i++; // skip escaped char: \{ \} \\
            continue;
          }
          if (c === '{') depth++;
          else if (c === '}' && --depth === 0) return s.slice(open, i + 1);
        }
        return s.slice(open);
      };
      const hyperlinkRe = /HYPERLINK\s+"(?!scrivcmt:\/\/)[^"]+"/g;
      const nextFieldRe = /\\field(?![a-z])/g;
      linkCount = 0;
      let m: RegExpExecArray | null;
      while ((m = hyperlinkRe.exec(src)) !== null) {
        const after = m.index + m[0].length;
        const rslt = src.indexOf('\\fldrslt', after);
        nextFieldRe.lastIndex = after;
        const nextField = nextFieldRe.exec(src);
        let resultHasPict = false;
        // The \fldrslt belongs to this field only if no later \field starts first.
        if (rslt !== -1 && (nextField === null || rslt < nextField.index)) {
          const open = src.lastIndexOf('{', rslt);
          if (open !== -1) resultHasPict = /\\pict(?![a-z])/.test(groupAt(src, open));
        }
        if (!resultHasPict) linkCount++;
      }
    }
  }
  let dec = new TextDecoder('windows-1252');
  let encodingFallback = false; // set when \ansicpg names a codepage we cannot decode
  // Consecutive \'hh bytes decode as one run so multi-byte codepages work.
  const byteRun: number[] = [];
  const flushBytes = (): void => {
    put(dec.decode(new Uint8Array(byteRun)));
    byteRun.length = 0;
  };
  let out = '', bold = false, italic = false, brk = false, depth = 0, skip = 0, i = 0;
  // Scrivener-mode state
  let uc = 1, annotSkip = false, annotDepth = 0, cellSep = false;
  let footnoteBuf = null as string | null;
  let fnDepth = 0, fnBold = false, fnItalic = false, fnBrk = false, fnCell = false;
  let fnOrder: string[] = [];
  let pict = false, pictDepth = 0, pictFmt = '', pictHex = '';
  let tableRun = false, intblPara = false, listPara = false, prevList = false;
  let codePara = false, sawCode = false; // inside a code-style paragraph run (Scrivener mode)
  const psRe = /<(!?)\$Scr_Ps(?:::(\d+))?>/y;
  const footnotes: string[] = [];
  const pendingImages: PendingImage[] = [];
  const stack: [boolean, boolean, number][] = []; // bold, italic, \ucN
  const order: string[] = []; // open markers in opening order ('b' | 'i')
  const mark = (k: string) => (k === 'b' ? '**' : '*');
  // While a footnote is collected, output goes to footnoteBuf instead of out.
  const emit = (s: string) => { if (footnoteBuf !== null) footnoteBuf += s; else out += s; };
  const closeAll = () => { for (const k of [...order].reverse()) emit(mark(k)); };
  const hasText = () => out.replace(/[*\s]/g, '') !== '';
  const put = (t: string) => {
    if (!t) return;
    if (footnoteBuf !== null) { footnoteBuf += t; return; }
    if (brk) { out += '\n\n'; for (const k of order) out += mark(k); brk = false; }
    else if (cellSep) { out += ' \u2014 '; for (const k of order) out += mark(k); cellSep = false; }
    out += t;
  };
  // A footnote is scanned with its own bold/italic state so its markers stay balanced in the buffer.
  const finishFootnote = () => {
    closeAll();
    const text = (footnoteBuf ?? '').replace(/\s+/g, ' ').trim();
    footnoteBuf = null;
    if (text) footnotes.push(text);
    bold = fnBold; italic = fnItalic; brk = fnBrk; cellSep = fnCell;
    order.splice(0, order.length, ...fnOrder);
  };
  const startFootnote = () => {
    if (footnoteBuf !== null) finishFootnote();
    fnBold = bold; fnItalic = italic; fnBrk = brk; fnCell = cellSep; fnOrder = order.slice();
    bold = false; italic = false; brk = false; cellSep = false; order.length = 0;
    footnoteBuf = '';
    fnDepth = depth;
  };
  // Paragraph break. Inside a footnote it is a space; after \cell the markers are already closed.
  const paraBreak = () => {
    if (footnoteBuf !== null) footnoteBuf += ' ';
    else if (cellSep) { cellSep = false; brk = true; }
    else if (!brk && hasText()) { closeAll(); brk = true; }
  };
  // \par semantics: paragraph break plus list/table run tracking (Scrivener mode).
  const parBreak = () => {
    paraBreak();
    if (scr && footnoteBuf === null) {
      if (listPara && !prevList) listCount++;
      prevList = listPara; listPara = false;
      if (!intblPara) tableRun = false;
      intblPara = false;
    }
  };
  const endPict = () => {
    pict = false;
    const ok = (pictFmt === 'png' || pictFmt === 'jpeg') && pictHex.length >= 2 && pictHex.length % 2 === 0;
    if (!ok || footnoteBuf !== null) { skippedImageCount++; return; }
    const bytes = new Uint8Array(pictHex.length / 2);
    for (let k = 0; k < bytes.length; k++) bytes[k] = parseInt(pictHex.slice(2 * k, 2 * k + 2), 16);
    const n = pendingImages.length + 1;
    const png = pictFmt === 'png';
    pendingImages.push({
      placeholderId: `pending-${n}`,
      bytes,
      mimeType: png ? 'image/png' : 'image/jpeg',
      fileName: `scrivener-image-${n}.${png ? 'png' : 'jpg'}`,
      altText: 'Image',
    });
    // Same break logic as \par, with the image token as its own paragraph.
    if (hasText()) { if (!brk && !cellSep) closeAll(); out += '\n\n'; } else out = '';
    out += `![Image](image:pending-${n})`;
    brk = true; cellSep = false;
    pictHex = '';
  };
  // Ps marker positions, found once. Closers have a '!' before '$Scr_Ps'.
  const psMarkers: { index: number; closer: boolean; style: number | null }[] = [];
  for (const m of src.matchAll(/<(!?)\$Scr_Ps(?:::(\d+))?>/g)) {
    psMarkers.push({
      index: m.index ?? 0,
      closer: m[1] === '!',
      style: m[2] === undefined ? null : Number(m[2]),
    });
  }
  // First real \par control word in [from, to): a \par preceded by an even
  // number of backslashes is literal text (\\par), not a control word.
  const parBetween = (from: number, to: number): boolean => {
    const re = /\\par(?![a-zA-Z])/g;
    re.lastIndex = from;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src)) !== null && m.index < to) {
      let backslashes = 0;
      for (let k = m.index - 1; k >= 0 && src.charAt(k) === '\\'; k--) backslashes++;
      if (backslashes % 2 === 0) return true;
    }
    return false;
  };
  // At a \par inside a code run: the first Ps marker at or after `from` decides.
  // A closer continues the run at any distance. A code opener continues it only
  // when no real \par lies between here and that marker. A non-code opener or
  // no marker ends the run.
  const codeRunContinues = (from: number): boolean => {
    let lo = 0;
    let hi = psMarkers.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((psMarkers[mid]?.index ?? Infinity) < from) lo = mid + 1;
      else hi = mid;
    }
    const marker = psMarkers[lo];
    if (!marker) return false;
    if (marker.closer) return true;
    if (marker.style === null || !resolveStyle || resolveStyle(marker.style, 'para') !== 'code') return false;
    return !parBetween(from, marker.index);
  };
  // A Ps marker arrives as literal text. It starts or ends a code run; the text is still emitted.
  const markPs = (next: boolean, text: string) => {
    if (next && !codePara) {
      if (!brk && !cellSep) closeAll();
      order.length = 0;
      codePara = sawCode = true;
    } else if (!next && codePara) {
      let e = out.length;
      while (e > 0 && out.charCodeAt(e - 1) === 10) e--;
      out = out.slice(0, e);
      // Rebuild the emphasis order from the tracked state so following prose
      // reopens live bold/italic instead of losing it.
      order.length = 0;
      if (bold) order.push('b');
      if (italic) order.push('i');
      codePara = false; brk = true; cellSep = false;
    }
    put(text);
  };
  const set = (nb: boolean, ni: boolean) => {
    // Code paragraphs track the state but never write or reorder markers.
    if (codePara && footnoteBuf === null) { bold = nb; italic = ni; return; }
    for (const [k, on] of [['b', nb], ['i', ni]] as [string, boolean][]) {
      if ((k === 'b' ? bold : italic) === on) continue;
      if (k === 'b') bold = on; else italic = on;
      const at = order.indexOf(k); if (at >= 0) order.splice(at, 1);
      if (on) order.push(k);
      if (!brk && !cellSep) emit(mark(k)); // while a break is pending, markers reopen after it
    }
  };
  while (i < src.length) {
    const c = src.charAt(i);
    if (byteRun.length > 0 && c !== '\n' && c !== '\r' && !(c === '\\' && src.charAt(i + 1) === "'")) flushBytes();
    if (c === '{') { stack.push([bold, italic, uc]); depth++; i++; continue; }
    if (c === '}') {
      const st = stack.pop(); depth--;
      if (skip && depth < skip) skip = 0;
      if (annotSkip && depth < annotDepth) annotSkip = false;
      if (pict && depth < pictDepth) endPict();
      if (footnoteBuf !== null && depth < fnDepth) finishFootnote();
      if (st && !skip) set(st[0], st[1]);
      if (st) uc = st[2]; // \ucN is group-scoped
      i++; continue;
    }
    if (c === '<' && resolveStyle && footnoteBuf === null && !skip && !annotSkip && !pict) {
      psRe.lastIndex = i;
      const m = psRe.exec(src);
      if (m) {
        i += m[0].length;
        markPs(isCodeOpener(m[1] ?? '', m[2], resolveStyle), m[0]);
        continue;
      }
    }
    if (c !== '\\') {
      i++;
      if (pict) { if (!skip && /[0-9a-fA-F]/.test(c)) pictHex += c; continue; } // image hex is data, not text
      if (!skip && !annotSkip && c !== '\n' && c !== '\r') put(c);
      continue;
    }
    i++;
    const n = src.charAt(i);
    if (!/[a-zA-Z]/.test(n)) { // control symbol
      i++;
      if (skip || annotSkip) continue;
      if (pict && n !== '*') continue;
      // RTF defines \<newline> as \par; Cocoa (Mac Scrivener) ends most
      // paragraphs this way, emitting \pard only when attributes change.
      if (scr && (n === '\n' || n === '\r')) { if (codePara && footnoteBuf === null) put('\n'); else parBreak(); continue; }
      if (n === "'") {
        const v = parseInt(src.slice(i, i + 2), 16); i += 2;
        if (!Number.isNaN(v)) byteRun.push(v & 0xff);
      } else if (n === '\\' || n === '{' || n === '}') put(n);
      else if (n === '~') put('\u00a0');
      else if (n === '*') skip = depth; // \* destination: drop rest of group
      continue; // \- and others emit nothing
    }
    let j = i; while (j < src.length && /[a-zA-Z]/.test(src.charAt(j))) j++;
    const w = src.slice(i, j); i = j;
    let num = '';
    if (src.charAt(i) === '-' || src.charAt(i) === '+') { num += src.charAt(i); i++; }
    while (src.charAt(i) >= '0' && src.charAt(i) <= '9') { num += src.charAt(i); i++; }
    if (src.charAt(i) === ' ') i++; // delimiter space is consumed
    if (scr && w === 'scrvannotend') { annotSkip = false; continue; } // must precede the skip check
    if (scr && w === 'fldinst') {
      // Inside an outer skipped destination (skip < depth): leave skip alone and
      // collect nothing. skip === depth means this group's own \* set it.
      if (skip !== 0 && skip !== depth) continue;
      // The \* before \fldinst already set skip, so this check must also
      // precede the skip check. A scrivcmt:// field references a sidecar
      // entry: footnotes collect, comments drop. Look ahead to this group's
      // end so collection order matches appearance order.
      const ref = /scrivcmt:\/\/([0-9A-Fa-f-]+)/.exec(groupTextFrom(src, i, depth))?.[1];
      if (ref) {
        const entry = comments?.get(ref.toLowerCase()) ?? comments?.get(ref);
        if (entry?.footnote) {
          const text = entry.text.replace(/\s+/g, ' ').trim();
          if (text) footnotes.push(text);
        } else {
          annotationCount++;
        }
      }
      if (skip === 0) skip = depth;
      continue;
    }
    if (skip || annotSkip) continue;
    if (pict) { // inside \pict only the blip type matters; the hex arrives as text
      if (w === 'pngblip') pictFmt = 'png';
      else if (w === 'jpegblip') pictFmt = 'jpeg';
      else if (w === 'wmetafile' || w === 'emfblip' || w === 'macpict') pictFmt = 'unsupported';
      continue;
    }
    const v = num === '' || num === '+' || num === '-' ? 1 : parseInt(num, 10);
    if (w === 'b') set(v !== 0, italic);
    else if (w === 'i') set(bold, v !== 0);
    else if (w === 'par') {
      if (codePara && footnoteBuf === null && codeRunContinues(i)) {
        // A paragraph break inside a continuing code run is one line break,
        // not a blank line. List/table tracking still resets like parBreak.
        put('\n');
        if (listPara && !prevList) listCount++;
        prevList = listPara; listPara = false;
        if (!intblPara) tableRun = false;
        intblPara = false;
      } else {
        if (codePara && footnoteBuf === null) {
          markPs(false, '<!$Scr_Ps>'); // synthetic closer: postProcess ends the run here
          brk = true;
        }
        parBreak();
      }
    } else if (w === 'line') { if (codePara && footnoteBuf === null) put('\n'); else paraBreak(); } else if (w === 'tab') put(codePara && footnoteBuf === null ? '\t' : ' ');
    else if (w === 'u') {
      put(String.fromCodePoint(v < 0 ? v + 65536 : v));
      for (let k = scr ? uc : 1; k > 0; k--) { // skip the fallback units (\ucN in Scrivener mode, 1 otherwise)
        if (src.charAt(i) === '\\' && src.charAt(i + 1) === "'") i += 4;
        else if (i < src.length && !'{}\\'.includes(src.charAt(i))) i++;
        else break;
      }
    } else if (w === 'ansicpg') {
      const d = decoderForCodepage(v);
      if (d) dec = d;
      else { dec = new TextDecoder('windows-1252'); encodingFallback = true; }
    } else if (w === 'NeXTGraphic') {
      // Cocoa attachment: {{\NeXTGraphic name.png \width…}¬}. The file name is not text.
      // When the {{ wrapper is present, skip it too so the attachment character goes as well.
      const at = src.lastIndexOf('\\NeXTGraphic', i);
      skip = at >= 2 && src.slice(at - 2, at) === '{{' ? depth - 1 : depth;
      if (scr) skippedImageCount++;
    } else if (SKIP_DESTINATIONS.has(w)) {
      skip = depth;
    } else if (scr && w === 'scrvfn') {
      startFootnote();
    } else if (scr && w === 'scrvfnend') {
      if (footnoteBuf !== null) finishFootnote();
    } else if (scr && w === 'scrvannot') {
      annotSkip = true;
      annotDepth = depth;
      annotationCount++;
    } else if (scr && w === 'pict') {
      pict = true;
      pictDepth = depth;
      pictFmt = '';
      pictHex = '';
    } else if (!scr && w === 'pict') {
      skip = depth; // hex data never emits in plain mode
    } else if (scr && w === 'intbl') {
      intblPara = true;
      if (!tableRun) {
        tableCount++;
        tableRun = true;
      }
    } else if (scr && w === 'cell') {
      if (!brk && !cellSep && footnoteBuf === null && hasText()) {
        closeAll();
        cellSep = true;
      }
    } else if (scr && w === 'row') {
      paraBreak();
      intblPara = false;
    } else if (scr && (w === 'ls' || w === 'ilvl')) {
      listPara = true;
    } else if (scr && (w === 'listtext' || w === 'pntext')) {
      skip = depth;
      listPara = true;
    } else if (scr && w === 'uc') {
      uc = Math.max(0, v);
    }
  }
  if (pict) endPict();
  if (footnoteBuf !== null) finishFootnote();
  flushBytes();
  if (!brk) closeAll();
  // Code runs keep their blank lines; postProcess collapses the prose.
  return { text: (sawCode ? out : out.replace(/\n{3,}/g, '\n\n')).trim(), footnotes, pendingImages, annotationCount, linkCount, tableCount, listCount, skippedImageCount, encodingFallback };
}

/**
 * scanRtf numbers images per scan (pending-1, pending-2, ...). Re-number them from the
 * shared counter so ids stay unique across all documents of a project. The token is
 * matched whole (`![Image](image:pending-N)`), in one pass, so ids cannot be re-mapped twice.
 */
function renumberImages(
  text: string,
  images: PendingImage[],
  counter: ScrivenerImageCounter,
): { text: string; pendingImages: PendingImage[] } {
  const byLocalId = new Map<string, PendingImage>();
  const pendingImages = images.map((image) => {
    counter.next += 1;
    const n = counter.next;
    const ext = image.mimeType === 'image/png' ? 'png' : 'jpg';
    const renumbered: PendingImage = {
      ...image,
      placeholderId: `pending-${n}`,
      fileName: `scrivener-image-${n}.${ext}`,
    };
    byLocalId.set(image.placeholderId, renumbered);
    return renumbered;
  });
  const out = text.replace(/!\[Image\]\(image:(pending-\d+)\)/g, (whole, localId: string) => {
    const image = byLocalId.get(localId);
    return image ? `![Image](image:${image.placeholderId})` : whole;
  });
  return { text: out, pendingImages };
}

interface PlaceholderCtx {
  projectTitle?: string;
  authorName?: string;
  resolveStyle(index: number, kind: 'para' | 'char'): ScrivenerStyleKind;
}

function fillPlaceholders(text: string, ctx: PlaceholderCtx): string {
  return text
    .replace(/<\$projecttitle>/gi, () => ctx.projectTitle || 'Untitled')
    .replace(/<\$author>/gi, () => ctx.authorName ?? '')
    .replace(/<!?\$[^>]*>/g, '');
}

function wrapKind(s: string, kind: ScrivenerStyleKind): string {
  const mark = kind === 'emphasis' ? '*' : kind === 'strong' ? '**' : kind === 'code' ? '`' : '';
  if (!mark) return s;
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s);
  if (!m || !m[2] || m[2].includes(mark)) return s;
  return `${m[1]}${mark}${m[2]}${mark}${m[3]}`;
}

/**
 * Removes `count` asterisks from the run of `*`, space and tab at the end of `body`.
 * Returns null when that run holds fewer than `count` asterisks, meaning the
 * leading emphasis does not close at the paragraph end.
 */
function stripTrailingStars(body: string, count: number): string | null {
  const run = /[* \t]*$/.exec(body)?.[0] ?? '';
  let kept = run;
  for (let left = count; left > 0; left--) {
    const k = kept.lastIndexOf('*');
    if (k < 0) return null;
    kept = kept.slice(0, k) + kept.slice(k + 1);
  }
  return (body.slice(0, body.length - run.length) + kept).trimEnd();
}

const PS_MARK = /<(!?)\$Scr_Ps(?:::(\d+))?>/g;

/** Lines of one code run: markers removed, text literal, outer blank lines dropped. */
function codeLines(run: string): string[] {
  const lines = run
    .replace(/\n\n(?=<\$Scr_Ps::\d+>)/g, '\n') // \par between code paragraphs joins them
    .replace(/<!?\$Scr_(?:Ps|Cs|H)(?:::\d+)?>/g, '')
    .split('\n');
  while (lines.length && !(lines[0] ?? '').trim()) lines.shift();
  while (lines.length && !(lines[lines.length - 1] ?? '').trim()) lines.pop();
  return lines;
}

function fence(lines: string[]): string {
  let longest = 0;
  for (const l of lines) for (const m of l.matchAll(/`+/g)) longest = Math.max(longest, m[0].length);
  const ticks = '`'.repeat(Math.max(3, longest + 1));
  // The info string marks this opener, so a deleted closer can never pair
  // this fence with a later one (see findFenceClose).
  return `${ticks}text\n${lines.join('\n')}\n${ticks}`;
}

function postProcess(text: string, ctx: PlaceholderCtx): string {
  const resolve: StyleResolver = (index, kind) => ctx.resolveStyle(index, kind);
  // Split into prose and code runs at Ps markers (same lifecycle as the scanner's codePara).
  const runs: { code: boolean; text: string }[] = [];
  let code = false, from = 0;
  for (const m of text.matchAll(PS_MARK)) {
    const next = isCodeOpener(m[1] ?? '', m[2], resolve);
    if (next === code) continue;
    const at = m.index ?? 0;
    const head = text.slice(from, at);
    // Reopened emphasis markers can precede a code opener; drop them.
    runs.push({ code, text: code ? head : head.replace(/(^|\n\n)[* \t]+$/, '$1') });
    code = next;
    from = at;
  }
  runs.push({ code, text: text.slice(from) });

  const blocks: (string | string[])[] = [];
  let pendingBlank = false; // empty prose paragraph seen between code runs
  for (const run of runs) {
    if (!run.code) {
      const md = renderProse(run.text.replace(/\n{3,}/g, '\n\n'), ctx);
      if (md) { blocks.push(md); pendingBlank = false; }
      else if (run.text.includes('\n\n')) pendingBlank = true;
      continue;
    }
    const lines = codeLines(run.text);
    if (!lines.length) continue;
    const prev = blocks[blocks.length - 1];
    if (Array.isArray(prev)) blocks[blocks.length - 1] = pendingBlank ? prev.concat('', lines) : prev.concat(lines); // adjacent runs merge
    else blocks.push(lines);
    pendingBlank = false;
  }
  return blocks.map((b) => (typeof b === 'string' ? b : fence(b))).join('\n\n');
}

function renderProse(text: string, ctx: PlaceholderCtx): string {
  const paras = text.split('\n\n').map((para) => {
    // Paragraph-style and highlight closers carry no information once the opener is read.
    let p = para.replace(/<!\$Scr_(?:Ps|H)(?:::\d+)?>/g, '');

    // Paragraph style. The scanner writes reopened ** / * markers before the first
    // text, so the opener can follow a run of emphasis markers (bold headings).
    const ps = /^([* \t]*)<\$Scr_Ps::(\d+)>[ \t]*/.exec(p);
    if (ps) {
      const kind = ctx.resolveStyle(Number(ps[2]), 'para');
      const lead = (ps[1] ?? '').replace(/[ \t]/g, '');
      const rest = p.slice(ps[0].length);
      p = lead + rest;
      if (!rest.replace(/[*\s]/g, '')) {
        p = '';
      } else if (kind === 'heading') {
        // The heading's own bold is not double-applied. If the leading emphasis
        // does not close at the end, keep it so the markdown stays balanced.
        const body = lead ? stripTrailingStars(rest, lead.length) : rest;
        p = body ?? lead + rest;
        if (!p.startsWith('### ')) p = '### ' + p;
      } else if (kind === 'quote') {
        p = p.split('\n').map((l) => '> ' + l).join('\n');
      } else if (kind === 'emphasis' || kind === 'strong') {
        const present = kind === 'strong' ? lead.length >= 2 : lead.length % 2 === 1;
        const closes = lead !== '' && stripTrailingStars(rest, lead.length) !== null;
        if (!(present && closes)) p = wrapKind(p, kind);
      }
    }

    // Character styles: <$Scr_Cs::N> opens a span and <!$Scr_Cs::N> closes it, so text
    // after the closer is plain. A bare <$Scr_Cs> opens a plain span (ending the previous
    // one), as before. An unclosed span still runs to the paragraph end.
    const parts = p.split(/<(!?)\$Scr_Cs(?:::(\d+))?>/);
    if (parts.length > 1) {
      let res = parts[0] ?? '';
      for (let i = 1; i < parts.length; i += 3) {
        const closer = parts[i] === '!';
        const num = parts[i + 1];
        const kind: ScrivenerStyleKind =
          closer || num === undefined ? 'plain' : ctx.resolveStyle(Number(num), 'char');
        res += wrapKind(parts[i + 2] ?? '', kind);
      }
      p = res;
    }

    // Highlight and leftover paragraph markers
    p = p.replace(/<!?\$Scr_H(?:::\d+)?>/g, '').replace(/<!?\$Scr_Ps(?:::\d+)?>/g, '');

    return fillPlaceholders(p, ctx);
  });
  return paras.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}