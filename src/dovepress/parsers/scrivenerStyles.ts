export type ScrivenerStyleKind = 'heading' | 'quote' | 'code' | 'emphasis' | 'strong' | 'plain';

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
  /** UUID-keyed style names per kind, from styles.xml. Keys are lower-case. */
  uuids: { para: Map<string, string>; char: Map<string, string> };
}

const emptyTable = (): KindTable => ({ hasIds: false, ids: new Map(), names: [] });
const emptyStyles = (): ParsedStyles => ({
  para: emptyTable(),
  char: emptyTable(),
  uuids: { para: new Map(), char: new Map() },
});

function addStyle(table: KindTable, id: number | null, name: string): void {
  if (id !== null) {
    table.hasIds = true;
    if (name && !table.ids.has(id)) table.ids.set(id, name);
  }
  if (name) table.names.push(name);
}

function addUuid(map: Map<string, string>, uuid: string | null, name: string): void {
  if (uuid && name && !map.has(uuid)) map.set(uuid, name);
}

const LINE_RE = /^\s*(\d+)\s*[:\t ]\s*(.+?)\s*$/;
const UUID_RE = /^[0-9A-Fa-f-]{36}$/;

// Letter-boundary match (digits and '_' count as boundaries) so 'Code_Block',
// 'Code1' and 'inline_code' match while 'Monologue', 'Codex' and 'Barcode' stay plain.
const CODE_NAME_RE = /(?<![a-z])(code|verbatim|preformat(ted)?|monospaced?|mono)(?![a-z])/;

export function classifyStyleName(name: string): ScrivenerStyleKind {
  // Split camelCase first ('CodeBlock' -> 'code block', 'XMLCode' -> 'xml code'), then lowercase.
  const n = name
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase();
  if (n.includes('heading')) return 'heading';
  if (n.includes('quote')) return 'quote';
  if (CODE_NAME_RE.test(n)) return 'code';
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
    // A non-numeric ID is a UUID (Scrivener 3 projects).
    const uuid = rawId && id === null ? rawId.toLowerCase() : null;
    // Type is Para, Char or Para+Char. No (or an unknown) Type joins both tables.
    const type = (el.getAttribute('Type') ?? '').toLowerCase();
    let para = type.includes('para');
    let char = type.includes('char');
    if (!para && !char) para = char = true;
    if (para) {
      addStyle(out.para, id, name);
      addUuid(out.uuids.para, uuid, name);
    }
    if (char) {
      addStyle(out.char, id, name);
      addUuid(out.uuids.char, uuid, name);
    }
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

function uuidName(
  sources: ParsedStyles[],
  uuid: string,
  kind: ScrivenerMarkerKind,
): string | undefined {
  for (const s of sources) {
    const name = s.uuids[kind].get(uuid);
    if (name !== undefined) return name;
  }
  return undefined;
}

/** The lower-cased tokens when `src` is a comma-separated list of UUIDs, otherwise null. */
function parseUuidList(src: string | null): string[] | null {
  if (!src) return null;
  const tokens = src.split(',').map((t) => t.trim());
  if (tokens.length === 0 || !tokens.every((t) => UUID_RE.test(t))) return null;
  return tokens.map((t) => t.toLowerCase());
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
  const uuidList = parseUuidList(contentStyles);
  return {
    resolve(index: number, kind: ScrivenerMarkerKind): ScrivenerStyleKind {
      if (uuidList) {
        // Authoritative for UUID projects: positional lookup against
        // styles.xml is what misresolved them. An unknown UUID or an index
        // past the list gives 'plain'.
        const uuid = uuidList[index];
        if (uuid === undefined) return 'plain';
        const own = kind === 'char' ? 'char' : 'para';
        const other = own === 'char' ? 'para' : 'char';
        const name = uuidName(sources, uuid, own) ?? uuidName(sources, uuid, other);
        return name === undefined ? 'plain' : classifyStyleName(name);
      }
      for (const s of sources) {
        const name = lookup(kind === 'char' ? s.char : s.para, index);
        if (name !== undefined) return classifyStyleName(name);
      }
      return 'plain';
    },
  };
}
