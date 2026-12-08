export type ScrivenerStyleKind = 'heading' | 'quote' | 'emphasis' | 'strong' | 'plain';

/** Which marker asked: `<$Scr_Ps::N>` is 'para', `<$Scr_Cs::N>` is 'char'. */
export type ScrivenerMarkerKind = 'para' | 'char';

export interface ScrivenerStyleTable {
  resolve(index: number, kind: ScrivenerMarkerKind): ScrivenerStyleKind;
}

/** One source's styles for one marker kind. */
interface KindTable {
  /** True when any style in this table carries a numeric ID; ID lookup is then authoritative. */
  hasIds: boolean;
  ids: Map<number, string>;
  /** Named styles in source order. Nameless styles take no slot. */
  names: string[];
}

interface ParsedStyles {
  para: KindTable;
  char: KindTable;
}

const emptyTable = (): KindTable => ({ hasIds: false, ids: new Map(), names: [] });
const emptyStyles = (): ParsedStyles => ({ para: emptyTable(), char: emptyTable() });

function addStyle(table: KindTable, id: number | null, name: string): void {
  if (id !== null) {
    table.hasIds = true;
    if (name && !table.ids.has(id)) table.ids.set(id, name);
  }
  if (name) table.names.push(name);
}

const LINE_RE = /^\s*(\d+)\s*[:\t ]\s*(.+?)\s*$/;

export function classifyStyleName(name: string): ScrivenerStyleKind {
  const n = name.toLowerCase();
  if (n.includes('heading')) return 'heading';
  if (n.includes('quote')) return 'quote';
  if (n.includes('emphasis') || n.includes('italic')) return 'emphasis';
  if (n.includes('strong') || n.includes('bold')) return 'strong';
  return 'plain';
}

function parseXml(src: string): ParsedStyles {
  const out = emptyStyles();
  if (typeof DOMParser === 'undefined') return out;
  const doc = new DOMParser().parseFromString(src, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) return out;
  for (const el of Array.from(doc.getElementsByTagName('Style'))) {
    const nameEl = Array.from(el.children).find((c) => c.tagName === 'Name');
    const name = (el.getAttribute('Name') ?? nameEl?.textContent ?? '').trim();
    const rawId = (el.getAttribute('ID') ?? el.getAttribute('Id') ?? el.getAttribute('id'))?.trim();
    const id = rawId !== undefined && /^\d+$/.test(rawId) ? Number(rawId) : null;
    // Type is Para, Char or Para+Char. No (or an unknown) Type joins both tables.
    const type = (el.getAttribute('Type') ?? '').toLowerCase();
    let para = type.includes('para');
    let char = type.includes('char');
    if (!para && !char) para = char = true;
    if (para) addStyle(out.para, id, name);
    if (char) addStyle(out.char, id, name);
  }
  return out;
}

function parseLines(src: string): ParsedStyles {
  const out = emptyStyles();
  for (const line of src.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const m = LINE_RE.exec(line);
    const id = m?.[1] !== undefined && m[2] !== undefined ? Number(m[1]) : null;
    const name = id !== null ? (m?.[2] ?? '') : line.trim();
    addStyle(out.para, id, name);
    addStyle(out.char, id, name);
  }
  return out;
}

function parseSource(src: string): ParsedStyles {
  // XML that yields no <Style> elements contributes nothing: its lines are not style names.
  if (src.trimStart().startsWith('<')) return parseXml(src);
  return parseLines(src);
}

function lookup(table: KindTable, index: number): string | undefined {
  if (table.hasIds) return table.ids.get(index); // authoritative: no positional guess
  const { names } = table;
  if (!Number.isInteger(index) || index < 0) return undefined;
  if (index < names.length) return names[index]; // 0 -> first, N >= 1 -> 0-based
  if (index > 0 && index === names.length) return names[index - 1]; // 1-based boundary
  return undefined;
}

export function parseScrivenerStyles(
  stylesXml: string | null,
  contentStyles: string | null,
): ScrivenerStyleTable {
  // styles.xml first. content.styles only answers indexes styles.xml cannot.
  const sources: ParsedStyles[] = [];
  for (const src of [stylesXml, contentStyles]) {
    if (!src || !src.trim()) continue;
    try {
      sources.push(parseSource(src));
    } catch {
      // An unreadable source contributes nothing.
    }
  }
  return {
    resolve(index: number, kind: ScrivenerMarkerKind): ScrivenerStyleKind {
      for (const s of sources) {
        const name = lookup(kind === 'char' ? s.char : s.para, index);
        if (name !== undefined) return classifyStyleName(name);
      }
      return 'plain';
    },
  };
}
