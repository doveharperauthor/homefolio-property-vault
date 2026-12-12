import type JSZip from 'jszip';
import { detectChapters, dropEmptyChapters, emptyChaptersWarning, fencedLineFlags, fenceOpenRun, findFenceClose, isSceneBreakLine } from '../chapterDetector';
import { serializeChaptersToMarkdown } from '../chapterFormat';
import { countChapterWords } from '../bookWords';
import {
  ERR_SCRIVENER_EMPTY_BINDER,
  ERR_SCRIVENER_MISSING_PROJECT,
  ERR_SCRIVENER_UNSUPPORTED_VERSION,
} from '../errors';
import { uploadImageFile } from '../imageUpload';
import { normalizeImportedText } from '../markdownInline';
import { cleanTypographicText } from '../typographyCleaner';
import type { BookPart, Chapter } from '../types';
import { parseRtfText, parseScrivenerRtf, type ScrivenerCommentEntry, type ScrivenerRtfContext } from './rtfParser';
import { parseScrivenerStyles } from './scrivenerStyles';

export interface PendingImage {
  placeholderId: string;
  bytes: Uint8Array;
  mimeType: string;
  fileName: string;
  altText: string;
}

/**
 * Matches the token target `](image:<id>` only when the id ends there (followed by `)`
 * or whitespace), so `pending-1` never matches inside `pending-10`.
 */
function imageTokenPattern(placeholderId: string): RegExp {
  const escaped = placeholderId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\]\\(image:${escaped}(?=[\\s)])`);
}

export type ScrivenerSectionClass = 'part' | 'chapter' | 'scene' | 'matter';

export interface ScrivenerDocument {
  // Content counts for this document alone; projections sum them over the imported set.
  counts: ImportCounts;
  id: string;
  title: string;
  binderType: string;
  includeInCompile: boolean;
  sectionClass: ScrivenerSectionClass;
  isContainer: boolean;
  depth: number;
  markdown: string;
  footnotes: string[];
  pendingImages: PendingImage[];
  children: ScrivenerDocument[];
  sectionDefaults?: Map<string, string>;
}

export interface ScrivenerProject {
  fileName: string;
  formatVersion: '3' | '2';
  draftChildren: ScrivenerDocument[];
  matterFront: ScrivenerDocument[];
  matterBack: ScrivenerDocument[];
  warnings: string[];
  excludedCount: number;
  matterCount: number;
  needsModal: boolean;
  totalWords: number;
  projectTitle: string;
  authorName: string;
}

export type ScrivenerStructureOption = 'A' | 'B' | 'C';

export interface ProjectionChapterInfo {
  title: string;
  partTitle: string | null;
  sceneCount: number;
  wordCount: number;
  excerpt: string;
}

export interface ScrivenerProjection {
  option: ScrivenerStructureOption;
  chapters: Chapter[];
  parts: BookPart[];
  outline: ProjectionChapterInfo[];
  totalWords: number;
  chapterCount: number;
  partCount: number;
  pendingImages: PendingImage[];
  warnings: string[];
  /** Chapters dropped by the empty-chapter skip under this option. */
  skippedEmpty: number;
}

type SectionRole = 'folder' | 'container' | 'file';

interface SectionTypeData {
  // TypeDefinition id (lower-cased) -> name
  nameById: Map<string, string>;
  // `${role}:${level}` -> type id
  levelTypes: Map<string, string>;
}

interface DefaultsEntry {
  // Binder depth of the item that declared the defaults (Draft root = 0).
  depth: number;
  // `${role}:${levelRelativeToDeclarer}` -> type id
  defaults: Map<string, string>;
}

interface Ancestry {
  // Nearest declaring ancestor first.
  defaultsChain: DefaultsEntry[];
  // Resolved class of the nearest ancestor, or null at the top level.
  parentClass: ScrivenerSectionClass | null;
}

interface ImportCounts {
  footnoteCount: number;
  annotationCount: number;
  linkCount: number;
  tableCount: number;
  listCount: number;
  skippedImageCount: number;
  externalImageCount: number;
}

interface ParseContext {
  zip: JSZip;
  bundleRoot: string;
  version: '3' | '2';
  warnings: string[];
  projectTitle: string;
  authorName: string;
  stylesXml: string | null;
  sectionTypes: SectionTypeData;
  // One image-id counter per project parse, so placeholder ids never repeat across documents.
  imageCounter: { next: number };
  // Section-type resolution tally: items classified, items whose type name resolved.
  sectionTypeTally: { classified: number; named: number };
  // F5: Text items with notes/synopsis files but no content file.
  possiblyIncompleteCount: number;
}

interface ReadDocumentResult {
  markdown: string;
  footnotes: string[];
  pendingImages: PendingImage[];
  counts: ImportCounts;
}

interface ChapterDraft {
  title: string;
  segments: string[];
  footnotes: string[];
  partId?: string | null;
  includeInToc?: boolean;
  sceneCount: number;
  pendingImages: PendingImage[];
}

interface Stitched {
  segments: string[];
  footnotes: string[];
  pendingImages: PendingImage[];
}

const MATTER_KEYWORDS = [
  'front matter',
  'back matter',
  'title page',
  'copyright',
  'dedication',
  'epigraph',
  'foreword',
  'introduction',
  'preface',
  'acknowledgements',
  'acknowledgments',
  'about the author',
  'afterword',
];

const BACK_MATTER_KEYWORDS = ['back matter', 'acknowledgements', 'acknowledgments', 'about the author', 'afterword'];

const SCENE_BREAK = '\n\n* * *\n\n';
const SECTION_TYPES_UNREAD_WARNING =
  'Scrivener section types could not be read, so the chapter structure was guessed from folder depth. Check the outline before importing.';

// A section-type name is Matter when it contains one of these whole words or phrases.
const TYPE_MATTER_PHRASES: string[][] = [...MATTER_KEYWORDS, 'matter'].map((keyword) => keyword.split(' '));

// content.comments sidecar schema hints.
const COMMENT_NEGATIVE_FLAG = /^(no|false|0)$/i;
const COMMENT_FLAG_VALUE = /^(yes|no|true|false|0|1)$/i;
const COMMENT_ID_TAG = /^(id|uuid|identifier)$/i;
const COMMENT_BODY_TAG = /text|body|content/i;
const COMMENT_METADATA_TAG = /author|date|colou?r|created|modified|id|uuid/i;

function newId(prefix: string): string {
  const unique =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${unique}`;
}

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed === '' ? 0 : trimmed.split(/\s+/).length;
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

function bundleRootOf(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash === -1 ? '' : path.slice(0, slash + 1);
}

// Direct-child lookups only: a nested <Title> inside <Children> must not match.
function childEls(parent: Element | null, tag: string): Element[] {
  if (!parent) return [];
  return Array.from(parent.children).filter((child) => child.tagName === tag);
}

function childEl(parent: Element | null, tag: string): Element | null {
  return childEls(parent, tag)[0] ?? null;
}

function childText(parent: Element | null, tag: string): string {
  return childEl(parent, tag)?.textContent?.trim() ?? '';
}

function descendants(el: Element): Element[] {
  return Array.from(el.getElementsByTagName('*'));
}

function idOf(el: Element, version: '3' | '2'): string {
  const primary = version === '3' ? 'UUID' : 'ID';
  const secondary = version === '3' ? 'ID' : 'UUID';
  return el.getAttribute(primary) ?? el.getAttribute(secondary) ?? '';
}

function flatten(docs: ScrivenerDocument[]): ScrivenerDocument[] {
  return docs.flatMap((doc) => [doc, ...flatten(doc.children)]);
}

// Documents whose own includeInCompile and every ancestor's are true.
function includedDocs(docs: ScrivenerDocument[]): ScrivenerDocument[] {
  return docs.filter((doc) => doc.includeInCompile).flatMap((doc) => [doc, ...includedDocs(doc.children)]);
}

function sectionClassFor(binderType: string, isContainer: boolean, depth: number): ScrivenerSectionClass {
  if (binderType === 'Folder') {
    if (depth === 1) return 'part';
    if (depth === 2) return 'chapter';
    return 'scene';
  }
  // A Text container never falls back to Part.
  if (isContainer) return depth <= 2 ? 'chapter' : 'scene';
  return depth === 1 ? 'chapter' : 'scene';
}

async function readEntryText(zip: JSZip, name: string): Promise<string> {
  const entry = zip.file(name);
  if (!entry) {
    throw ERR_SCRIVENER_MISSING_PROJECT(`Entry "${name}" is missing from the archive.`);
  }
  return entry.async('string');
}

async function readOptionalText(zip: JSZip, name: string): Promise<string | null> {
  const entry = zip.file(name);
  if (!entry) return null;
  try {
    return (await entry.async('string')).replace(/^\uFEFF/, '');
  } catch {
    return null;
  }
}

function matchesFolderName(path: string): boolean {
  const root = bundleRootOf(path);
  if (root === '') return false;
  const folder = root.slice(0, -1).split('/').pop() ?? '';
  return baseName(path).replace(/\.scrivx$/i, '') === folder.replace(/\.scriv$/i, '');
}

function modifiedOf(scrivxText: string): string {
  return /<ScrivenerProject\b[^>]*?\bModified="([^"]*)"/.exec(scrivxText)?.[1] ?? '';
}

async function pickScrivx(zip: JSZip, candidates: string[]): Promise<string> {
  const named = candidates.filter(matchesFolderName);
  const pool = named.length > 0 ? named : candidates;
  let best = '';
  let bestModified = '';
  if (pool.length === 1) return pool[0] ?? '';
  for (const name of pool) {
    const modified = modifiedOf(await readEntryText(zip, name));
    if (best === '' || modified > bestModified) {
      best = name;
      bestModified = modified;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Section type parsing and resolution
// ---------------------------------------------------------------------------

function roleFromName(name: string): SectionRole | null {
  const lower = name.toLowerCase();
  if (lower.includes('folder')) return 'folder';
  if (lower.includes('container')) return 'container';
  if (lower.includes('file')) return 'file';
  return null;
}

function parseLevel(value: string | null): number | null {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) ? parsed : null;
}

const FULL_UUID = /^[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$/;

function typeDefinitionId(el: Element): string {
  return (el.getAttribute('UUID') || el.getAttribute('ID') || el.getAttribute('Id') || '').trim();
}

function parseTypeDefinitions(root: Element): Map<string, string> {
  const map = new Map<string, string>();
  try {
    const holders = descendants(root).filter((el) => el.tagName === 'TypeDefinitions');
    // Real Scrivener 3 writes <Type ID="UUID">Name</Type>; older invented
    // layouts used <TypeDefinition>. LevelTypes entries are also <Type> but
    // carry no attributes, so requiring an id keeps them out of definitions.
    const defs =
      holders.length > 0
        ? holders.flatMap((holder) =>
            descendants(holder).filter((el) => el.tagName === 'TypeDefinition' || el.tagName === 'Type'),
          )
        : descendants(root).filter(
            (el) => el.tagName === 'TypeDefinition' || (el.tagName === 'Type' && typeDefinitionId(el) !== ''),
          );
    for (const def of defs) {
      try {
        const id = typeDefinitionId(def);
        const name = (
          def.tagName === 'Type' ? (def.textContent ?? '') : (def.getAttribute('Name') ?? childText(def, 'Name'))
        ).trim();
        if (id === '' || name === '') continue;
        map.set(id.toLowerCase(), name);
      } catch {
        // malformed entry: skip
      }
    }
  } catch {
    // schema not recognized: no type names
  }
  return map;
}

function parseLevelTypes(root: Element): Map<string, string> {
  const map = new Map<string, string>();
  try {
    const levelTypes = descendants(root).find((el) => el.tagName === 'LevelTypes');
    if (!levelTypes) return map;

    const add = (role: SectionRole | null, level: number | null, typeId: string): void => {
      if (role === null || level === null || level < 1 || typeId === '') return;
      const key = `${role}:${level}`;
      if (!map.has(key)) map.set(key, typeId);
    };
    const entryType = (el: Element): string =>
      (el.getAttribute('Type') ?? el.getAttribute('UUID') ?? el.textContent ?? '').trim();

    for (const child of Array.from(levelTypes.children)) {
      try {
        const groupRole = roleFromName(child.tagName);
        if (groupRole !== null && child.children.length > 0) {
          Array.from(child.children).forEach((entry, position) => {
            try {
              add(groupRole, parseLevel(entry.getAttribute('Level')) ?? position + 1, entryType(entry));
            } catch {
              // malformed entry: skip
            }
          });
          continue;
        }
        const roleAttr = child.getAttribute('Role');
        const role = roleAttr !== null ? roleFromName(roleAttr) : groupRole;
        add(role, parseLevel(child.getAttribute('Level')), entryType(child));
      } catch {
        // malformed group: skip
      }
    }
  } catch {
    // schema not recognized: no level types
  }
  return map;
}

function parseSectionTypes(root: Element): SectionTypeData {
  return { nameById: parseTypeDefinitions(root), levelTypes: parseLevelTypes(root) };
}

function defaultTypeIdOf(el: Element): string {
  const attr = (el.getAttribute('UUID') ?? el.getAttribute('ID') ?? el.getAttribute('Type') ?? '').trim();
  if (attr !== '') return attr;
  if (el.children.length === 0) {
    const text = (el.textContent ?? '').trim();
    if (FULL_UUID.test(text)) return text;
  }
  return '';
}

function defaultRoleOf(el: Element, holder: Element): SectionRole | null {
  let node: Element | null = el;
  while (node && node !== holder) {
    const role = roleFromName(node.tagName);
    if (role !== null) return role;
    node = node.parentElement;
  }
  return null;
}

function parseSectionDefaults(meta: Element | null): Map<string, string> | undefined {
  if (!meta) return undefined;
  const out = new Map<string, string>();
  try {
    for (const holder of Array.from(meta.children)) {
      if (!holder.tagName.includes('SectionType')) continue;
      try {
        for (const el of descendants(holder)) {
          try {
            const role = defaultRoleOf(el, holder);
            if (role === null) continue;
            const typeId = defaultTypeIdOf(el);
            if (typeId === '') continue;
            const position = Array.from(el.parentElement?.children ?? []).indexOf(el) + 1;
            const level = parseLevel(el.getAttribute('Level')) ?? position;
            if (level < 1) continue;
            const key = `${role}:${level}`;
            if (!out.has(key)) out.set(key, typeId);
          } catch {
            // malformed entry: skip
          }
        }
      } catch {
        // malformed holder: skip
      }
    }
  } catch {
    // no defaults
  }
  return out.size > 0 ? out : undefined;
}

function typeNameWords(name: string): string[] {
  return name
    .toLowerCase()
    .split(/[^a-z\u00c0-\u024f]+/)
    .filter((word) => word !== '');
}

function hasPhrase(words: string[], phrase: string[]): boolean {
  for (let i = 0; i + phrase.length <= words.length; i += 1) {
    if (phrase.every((word, j) => words[i + j] === word)) return true;
  }
  return false;
}

// Whole-word keyword matching: "Party Scene" is a Scene, "Flashback" matches nothing.
const MATTER_WORDS = new Set(['appendix', 'appendices', 'frontmatter', 'backmatter']);
const BELOW_CHAPTER_WORDS = new Set(['subsection', 'subsections', 'subheading', 'subheadings', 'subchapter', 'subchapters']);
const BELOW_CHAPTER_TAILS = ['section', 'sections', 'heading', 'headings', 'chapter', 'chapters'];

function classFromTypeName(name: string): ScrivenerSectionClass | null {
  const words = typeNameWords(name);
  // Below-chapter types win over every other word: "Appendix Subsection" and
  // "Subsection with Chapter Return Link" are both subsections.
  if (
    words.some((w) => BELOW_CHAPTER_WORDS.has(w)) ||
    BELOW_CHAPTER_TAILS.some((tail) => hasPhrase(words, ['sub', tail]))
  ) {
    return 'scene';
  }
  if (TYPE_MATTER_PHRASES.some((phrase) => hasPhrase(words, phrase))) return 'matter';
  if (words.some((w) => MATTER_WORDS.has(w))) return 'matter';
  if (words.includes('part')) return 'part';
  if (words.includes('chapter')) return 'chapter';
  if (words.includes('scene')) return 'scene';
  return null;
}

function typeNameById(typeId: string, nameById: Map<string, string>): string | null {
  return nameById.get(typeId.trim().toLowerCase()) ?? null;
}

function typeNameFromOverride(text: string, nameById: Map<string, string>): string | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const byId = typeNameById(trimmed, nameById);
  if (byId !== null) return byId;
  const lower = trimmed.toLowerCase();
  for (const name of nameById.values()) {
    if (name.toLowerCase() === lower) return name;
  }
  return null;
}

function roleOfDocument(binderType: string, isContainer: boolean): SectionRole {
  if (binderType === 'Folder') return 'folder';
  return isContainer ? 'container' : 'file';
}

interface SectionTypeTally {
  classified: number;
  named: number;
}

function sectionTypeWarnings(ctx: ParseContext): string[] {
  // Scrivener 2 projects have no section types; depth is the only source there.
  if (ctx.version !== '3') return [];
  const tally = ctx.sectionTypeTally;
  if (tally.classified === 0 || tally.named > 0) return [];
  return [SECTION_TYPES_UNREAD_WARNING];
}

// Exact `${role}:${level}` match, else the highest configured level for the role
// below `level`. Scrivener's last configured level means "this level and deeper".
function typeIdAtLevel(map: Map<string, string>, role: SectionRole, level: number): string | undefined {
  const exact = map.get(`${role}:${level}`);
  if (exact !== undefined) return exact;
  let bestLevel = 0;
  let best: string | undefined;
  for (const [key, typeId] of map) {
    const sep = key.indexOf(':');
    if (key.slice(0, sep) !== role) continue;
    const configured = Number(key.slice(sep + 1));
    if (Number.isInteger(configured) && configured <= level && configured > bestLevel) {
      bestLevel = configured;
      best = typeId;
    }
  }
  return best;
}

function resolveSectionClass(
  binderType: string,
  isContainer: boolean,
  depth: number,
  override: string,
  ancestors: Ancestry,
  data: SectionTypeData,
  tally?: SectionTypeTally,
): ScrivenerSectionClass {
  const role = roleOfDocument(binderType, isContainer);

  let name = typeNameFromOverride(override, data.nameById);

  // Container defaults: nearest declaring ancestor first, level relative to it.
  if (name === null) {
    for (const entry of ancestors.defaultsChain) {
      const typeId = typeIdAtLevel(entry.defaults, role, depth - entry.depth);
      if (typeId === undefined) continue;
      name = typeNameById(typeId, data.nameById);
      if (name !== null) break;
    }
  }

  // Structure-based types: the LevelTypes level is the binder depth.
  if (name === null) {
    const typeId = typeIdAtLevel(data.levelTypes, role, depth);
    if (typeId !== undefined) name = typeNameById(typeId, data.nameById);
  }

  if (tally) {
    tally.classified += 1;
    if (name !== null) tally.named += 1;
  }

  const byName = name === null ? null : classFromTypeName(name);
  if (byName !== null) return byName;
  // A plain document directly inside a Part is a chapter (decision 5).
  if (role === 'file' && ancestors.parentClass === 'part') return 'chapter';
  return sectionClassFor(binderType, isContainer, depth);
}

// ---------------------------------------------------------------------------
// Document reading
// ---------------------------------------------------------------------------

function zeroCounts(): ImportCounts {
  return { footnoteCount: 0, annotationCount: 0, linkCount: 0, tableCount: 0, listCount: 0, skippedImageCount: 0, externalImageCount: 0 };
}

// ---------------------------------------------------------------------------
// Linked images: {$SCRImageLink[w:..;h:..]=target} placeholders in RTF text.
// $PROJECT://<UUID>.<ext> resolves to Files/Data/<UUID>/content.<ext> in the
// bundle; anything else is an external file that is not in the zip.
// ---------------------------------------------------------------------------

const SCR_IMAGE_LINK_SOURCE = String.raw`\{\$SCRImageLink(\[[^\]\n]*\])?=([^}\n]+)\}`;
const PROJECT_IMAGE_TARGET = /^\$PROJECT:\/\/([^/\\]+)\.([A-Za-z0-9]+)$/i;
const LINKED_IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

function findProjectImageEntry(
  zip: JSZip,
  uuid: string,
  ext: string,
): { entry: JSZip.JSZipObject; ext: string } | null {
  const dir = `files/data/${uuid.toLowerCase()}/`;
  const exact = `${dir}content.${ext.toLowerCase()}`;
  let fallback: { entry: JSZip.JSZipObject; ext: string } | null = null;
  for (const name of Object.keys(zip.files)) {
    const entry = zip.files[name]!;
    if (entry.dir) continue;
    const lower = name.toLowerCase();
    if (lower === exact || lower.endsWith('/' + exact)) return { entry, ext: ext.toLowerCase() };
    if (fallback === null) {
      const at = lower.startsWith(dir) ? 0 : lower.indexOf('/' + dir) + 1;
      if (at > 0 || lower.startsWith(dir)) {
        const rest = lower.slice(at + dir.length);
        const fileExt = /\.([a-z0-9]+)$/.exec(rest)?.[1];
        if (fileExt && LINKED_IMAGE_MIME[fileExt]) fallback = { entry, ext: fileExt };
      }
    }
  }
  return fallback;
}

const PROJECT_TARGET_PREFIX = /^\$PROJECT:\/\//i;

type LinkedImage =
  | { kind: 'loaded'; bytes: ArrayBuffer; mimeType: string; ext: string }
  | { kind: 'external' } // file outside the bundle
  | { kind: 'skipped' }; // in the bundle, but missing, empty, or an unsupported format

async function loadProjectImage(target: string, zip: JSZip): Promise<LinkedImage> {
  const m = PROJECT_IMAGE_TARGET.exec(target);
  if (!m) return PROJECT_TARGET_PREFIX.test(target) ? { kind: 'skipped' } : { kind: 'external' };
  const requestedExt = m[2]!.toLowerCase();
  if (!LINKED_IMAGE_MIME[requestedExt]) return { kind: 'skipped' };
  const found = findProjectImageEntry(zip, m[1]!, requestedExt);
  if (!found) return { kind: 'skipped' };
  try {
    const bytes = await found.entry.async('arraybuffer');
    if (bytes.byteLength === 0) return { kind: 'skipped' };
    return { kind: 'loaded', bytes, mimeType: LINKED_IMAGE_MIME[found.ext]!, ext: found.ext };
  } catch {
    return { kind: 'skipped' };
  }
}

// Unicode noncharacters mark placeholder sites; they never occur in interchanged text.
const REMOVED = '\uFDD0';
const BLOCK = '\uFDD1';

// Close up whitespace only where a placeholder was, so hard line breaks, code
// indentation and blank lines elsewhere in the document survive.
function closeSeams(text: string): string {
  return text
    .replace(/[ \t]*\n*[ \t]*\uFDD1([^\uFDD1]*)\uFDD1[ \t]*\n*/g, (_s: string, ref: string, offset: number) =>
      `${offset === 0 ? '' : '\n\n'}${ref}\n\n`,
    )
    .replace(
      /(\n*)[ \t]*(?:\uFDD0[ \t]*)+(\n*)/g,
      (s: string, before: string, after: string, offset: number, whole: string) => {
        const newlines = Math.min(2, Math.max(before.length, after.length));
        if (newlines > 0) return '\n'.repeat(newlines);
        return offset === 0 || offset + s.length === whole.length ? '' : ' ';
      },
    );
}

// A blank-line image block on these lines would split a table row, list item,
// blockquote or heading, so the reference goes inline instead.
const STRUCTURAL_LINE = /^[ \t]*(?:\||>|#{1,6}[ \t]|[-*+][ \t]|\d+[.)][ \t])/;

function lineContaining(text: string, index: number): string {
  const start = text.lastIndexOf('\n', index - 1) + 1;
  const end = text.indexOf('\n', index);
  return text.slice(start, end === -1 ? undefined : end);
}

async function resolveImageLinks(
  markdown: string,
  footnotes: string[],
  ctx: ParseContext,
): Promise<{
  markdown: string;
  footnotes: string[];
  pendingImages: PendingImage[];
  externalImageCount: number;
  skippedImageCount: number;
}> {
  const pendingImages: PendingImage[] = [];
  let externalImageCount = 0;
  let skippedImageCount = 0;

  const re = new RegExp(SCR_IMAGE_LINK_SOURCE, 'g');
  let out = '';
  let cursor = 0;
  let touched = false;
  let m: RegExpExecArray | null;
  while ((m = re.exec(markdown)) !== null) {
    touched = true;
    out += markdown.slice(cursor, m.index);
    cursor = m.index + m[0].length;
    const image = await loadProjectImage(m[2]!.trim(), ctx.zip);
    if (image.kind === 'loaded') {
      const n = ++ctx.imageCounter.next;
      const placeholderId = `pending-${n}`;
      pendingImages.push({
        placeholderId,
        bytes: new Uint8Array(image.bytes),
        mimeType: image.mimeType,
        fileName: `scrivener-image-${n}.${image.ext}`,
        altText: 'Image',
      });
      const ref = `![Image](image:${placeholderId})`;
      out += STRUCTURAL_LINE.test(lineContaining(markdown, m.index)) ? ref : `${BLOCK}${ref}${BLOCK}`;
    } else {
      if (image.kind === 'external') externalImageCount++;
      else skippedImageCount++;
      out += REMOVED;
    }
  }
  out = touched ? closeSeams(out + markdown.slice(cursor)) : markdown;

  // Images cannot render inside footnote text: strip placeholders, count them.
  const cleanedFootnotes = footnotes.map((note) => {
    let removed = 0;
    const stripped = note.replace(
      new RegExp(SCR_IMAGE_LINK_SOURCE, 'g'),
      (_all: string, _size: string | undefined, target: string) => {
        removed++;
        if (PROJECT_TARGET_PREFIX.test(target.trim())) skippedImageCount++;
        else externalImageCount++;
        return REMOVED;
      },
    );
    return removed === 0 ? note : closeSeams(stripped);
  });

  return { markdown: out, footnotes: cleanedFootnotes, pendingImages, externalImageCount, skippedImageCount };
}

function emptyDocument(): ReadDocumentResult {
  return { markdown: '', footnotes: [], pendingImages: [], counts: zeroCounts() };
}

function uuidsIn(text: string): string[] {
  return text.match(/[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}/g) ?? [];
}

// UUIDs an element identifies: in an attribute value, or in a direct child that
// is an identifier element or holds exactly one UUID.
function commentEntryUuids(el: Element): string[] {
  const found: string[] = [...uuidsIn(Array.from(el.attributes).map((attr) => attr.value).join(' '))];
  for (const child of Array.from(el.children)) {
    const inner = (child.textContent ?? '').trim();
    const ids = [...uuidsIn(inner)];
    const exactlyOne = ids.length === 1 && ids[0]?.toLowerCase() === inner.toLowerCase();
    if (exactlyOne || COMMENT_ID_TAG.test(child.tagName)) found.push(...ids);
  }
  return found;
}

function isFootnoteEntry(el: Element): boolean {
  if (/footnote/i.test(el.tagName)) return true;
  for (const attr of Array.from(el.attributes)) {
    if (/footnote/i.test(attr.name) && !COMMENT_NEGATIVE_FLAG.test(attr.value.trim())) return true;
    if (/footnote/i.test(attr.value)) return true;
  }
  return Array.from(el.children).some(
    (child) => /footnote/i.test(child.tagName) && !COMMENT_NEGATIVE_FLAG.test((child.textContent ?? '').trim()),
  );
}

// Author/date/colour/id children, and footnote flags such as <IsFootnote>Yes</IsFootnote>.
function isCommentMetadata(el: Element): boolean {
  if (COMMENT_METADATA_TAG.test(el.tagName)) return true;
  return /footnote/i.test(el.tagName) && COMMENT_FLAG_VALUE.test((el.textContent ?? '').trim());
}

function isTextNode(node: Node): boolean {
  return node.nodeType === 3 || node.nodeType === 4;
}

// RTF is ASCII-safe (non-ASCII travels as \uN or \'hh), so char codes are the bytes.
function decodeRtfComment(source: string): string {
  const bytes = new Uint8Array(source.length);
  for (let i = 0; i < source.length; i += 1) bytes[i] = source.charCodeAt(i) & 0xff;
  return parseRtfText(bytes.buffer as ArrayBuffer);
}

function commentBody(el: Element, uuid: string): string {
  const bodyChild = Array.from(el.children).find(
    (child) => COMMENT_BODY_TAG.test(child.tagName) && !COMMENT_METADATA_TAG.test(child.tagName),
  );
  let body: string;
  if (bodyChild) {
    body = bodyChild.textContent ?? '';
  } else {
    const nodes = Array.from(el.childNodes);
    body = nodes
      .filter(isTextNode)
      .map((node) => node.nodeValue ?? '')
      .join('');
    if (body.trim() === '') {
      body = nodes
        .map((node) => {
          if (isTextNode(node)) return node.nodeValue ?? '';
          if (node.nodeType !== 1 || isCommentMetadata(node as Element)) return '';
          return node.textContent ?? '';
        })
        .join('');
    }
  }
  body = body.trim();
  if (body.startsWith('{\\rtf')) body = decodeRtfComment(body).trim();
  return body.toLowerCase() === uuid ? '' : body;
}

export function parseCommentMap(text: string): Map<string, ScrivenerCommentEntry> {
  const map = new Map<string, ScrivenerCommentEntry>();
  try {
    const xml = new DOMParser().parseFromString(text, 'application/xml');
    if (xml.querySelector('parsererror')) throw new Error('comments sidecar is not XML');
    const elements = [xml.documentElement, ...descendants(xml.documentElement)];
    // The sidecar schema varies. Each UUID belongs to the smallest element that identifies it.
    const entries = new Map<string, Element>();
    for (const el of elements) {
      for (const uuid of commentEntryUuids(el)) {
        const key = uuid.toLowerCase();
        const current = entries.get(key);
        if (current === undefined || (current !== el && current.contains(el))) entries.set(key, el);
      }
    }
    for (const [key, el] of entries) {
      map.set(key, { text: commentBody(el, key), footnote: isFootnoteEntry(el) });
    }
    return map;
  } catch {
    const fallback = new Map<string, ScrivenerCommentEntry>();
    for (const uuid of uuidsIn(text)) fallback.set(uuid.toLowerCase(), { text: '', footnote: false });
    return fallback;
  }
}

async function readComments(id: string, ctx: ParseContext): Promise<Map<string, ScrivenerCommentEntry>> {
  if (ctx.version !== '3') return new Map();
  const base = `${ctx.bundleRoot}Files/Data/${id}/`;
  const text = (await readOptionalText(ctx.zip, `${base}content.comments`)) ?? (await readOptionalText(ctx.zip, `${base}content.xml`));
  if (text === null) return new Map();
  return parseCommentMap(text);
}

function loadStyleTable(contentStyles: string | null, ctx: ParseContext): ReturnType<typeof parseScrivenerStyles> {
  try {
    return parseScrivenerStyles(ctx.stylesXml, contentStyles);
  } catch {
    return { resolve: () => 'plain' };
  }
}

/**
 * Scrivener 2 content path: `Files/Docs/<ID>.rtf`, else `TXT.rtf` inside a Mac
 * `<ID>.rtfd` package. Null when the package exists without TXT.rtf.
 */
export function v2DocumentPath(
  zip: { file(path: string): unknown; files: Record<string, unknown> },
  bundleRoot: string,
  id: string,
): string | null {
  const rtf = `${bundleRoot}Files/Docs/${id}.rtf`;
  if (zip.file(rtf)) return rtf;
  const pkg = `${bundleRoot}Files/Docs/${id}.rtfd/`;
  if (zip.file(`${pkg}TXT.rtf`)) return `${pkg}TXT.rtf`;
  return Object.keys(zip.files).some((entryPath) => entryPath.startsWith(pkg)) ? null : rtf;
}

// F5: a Text item with real author notes but no content file most likely lost
// that file in a partial copy. Only a notes file that parses as RTF and has
// non-empty text counts. Synopses, empty or unreadable notes, and empty
// structural docs (part titles, non-text content such as content.rb) do not
// signal a partial copy.
async function notePossiblyIncomplete(id: string, ctx: ParseContext): Promise<void> {
  if (id === '') return;
  const v3 = ctx.version === '3';
  const base = v3 ? `${ctx.bundleRoot}Files/Data/${id}/` : `${ctx.bundleRoot}Files/Docs/${id}`;
  const contentPaths = v3 ? [`${base}content.rtf`] : [`${base}.rtf`, `${base}.rtfd/TXT.rtf`];
  if (contentPaths.some((path) => ctx.zip.file(path))) return;
  // Any other content file means the copy kept this doc's content, even if it
  // is not readable text. v3: any content.* file (content.rb, content.zip,
  // PDFs), except the content.rtf sidecars (content.styles, content.comments,
  // content.xml). v2: anything inside an <id>.rtfd package; readDocument
  // reports its read failure.
  const escapedBase = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const otherContent = v3
    ? new RegExp(`^${escapedBase}content\\.(?!styles$|comments$|xml$)`)
    : new RegExp(`^${escapedBase}\\.rtfd/`);
  if (ctx.zip.file(otherContent).length > 0) return;
  // v2 note files carry an underscore suffix (e.g. 12_notes.rtf).
  const notesPath = v3 ? `${base}notes.rtf` : `${base}_notes.rtf`;
  const notesEntry = ctx.zip.file(notesPath);
  if (!notesEntry) return;
  try {
    const buffer = await notesEntry.async('arraybuffer');
    if (buffer.byteLength === 0) return;
    const header = new TextDecoder('windows-1252').decode(new Uint8Array(buffer, 0, Math.min(5, buffer.byteLength)));
    if (!header.startsWith('{\\rtf')) return;
    if (parseRtfText(buffer).trim() === '') return;
  } catch {
    // A corrupt notes entry cannot prove real notes exist, so it never warns.
    return;
  }
  ctx.possiblyIncompleteCount += 1;
}

function completenessWarnings(ctx: ParseContext): string[] {
  const count = ctx.possiblyIncompleteCount;
  if (count === 0) return [];
  const subject = count === 1 ? '1 document had' : `${count} documents had`;
  return [
    `${subject} notes but no readable text file, so their text is missing. The project copy may be incomplete; zip the whole .scriv folder and import again.`,
  ];
}

async function readDocument(id: string, title: string, ctx: ParseContext): Promise<ReadDocumentResult> {
  if (id === '') return emptyDocument();
  const fail = (): ReadDocumentResult => {
    ctx.warnings.push(`Document "${title || 'Untitled'}" could not be read, so its text is missing.`);
    return emptyDocument();
  };

  const path =
    ctx.version === '3'
      ? `${ctx.bundleRoot}Files/Data/${id}/content.rtf`
      : v2DocumentPath(ctx.zip, ctx.bundleRoot, id);
  // A Mac `.rtfd` package without TXT.rtf holds content we cannot read.
  if (path === null) return fail();
  const entry = ctx.zip.file(path);
  if (!entry) return emptyDocument();

  try {
    const buffer = await entry.async('arraybuffer');
    if (buffer.byteLength === 0) return emptyDocument();
    const header = new TextDecoder('windows-1252').decode(new Uint8Array(buffer, 0, Math.min(5, buffer.byteLength)));
    if (!header.startsWith('{\\rtf')) return fail();

    const contentStyles =
      ctx.version === '3' ? await readOptionalText(ctx.zip, `${ctx.bundleRoot}Files/Data/${id}/content.styles`) : null;
    const styles = loadStyleTable(contentStyles, ctx);
    const comments = await readComments(id, ctx);

    const rtfContext: ScrivenerRtfContext = {
      projectTitle: ctx.projectTitle,
      authorName: ctx.authorName,
      resolveStyle: (index, kind) => styles.resolve(index, kind),
      comments,
      imageCounter: ctx.imageCounter,
    };
    const result = parseScrivenerRtf(buffer, rtfContext);
    const normalized = normalizeImportedText(result.markdown);
    const links = await resolveImageLinks(normalized, result.footnotes, ctx);
    const markdown = links.markdown;
    if (result.encodingFallback) {
      ctx.warnings.push(
        `Document "${title || 'Untitled'}" uses a text encoding DovePress does not support; some characters may be wrong.`,
      );
    }

    const counts: ImportCounts = {
      footnoteCount: result.footnotes.length,
      annotationCount: result.annotationCount,
      linkCount: result.linkCount,
      tableCount: result.tableCount,
      listCount: result.listCount,
      skippedImageCount: result.skippedImageCount + links.skippedImageCount,
      externalImageCount: links.externalImageCount,
    };

    return {
      markdown,
      footnotes: links.footnotes,
      pendingImages: [...result.pendingImages, ...links.pendingImages],
      counts,
    };
  } catch {
    return fail();
  }
}

async function convertChildren(
  parent: Element,
  depth: number,
  ctx: ParseContext,
  ancestors: Ancestry,
): Promise<ScrivenerDocument[]> {
  const docs: ScrivenerDocument[] = [];
  for (const el of childEls(childEl(parent, 'Children'), 'BinderItem')) {
    const doc = await convertItem(el, depth, ctx, ancestors);
    if (doc) docs.push(doc);
  }
  return docs;
}

async function convertItem(
  el: Element,
  depth: number,
  ctx: ParseContext,
  ancestors: Ancestry,
): Promise<ScrivenerDocument | null> {
  const binderType = el.getAttribute('Type') ?? '';
  // Anything other than text and folders (images, PDFs, web archives) has no manuscript text.
  if (binderType !== 'Text' && binderType !== 'Folder') return null;

  const id = idOf(el, ctx.version);
  const title = childText(el, 'Title');
  const meta = childEl(el, 'MetaData');
  const includeInCompile = childText(meta, 'IncludeInCompile') !== 'No';
  if (binderType === 'Text' && includeInCompile) await notePossiblyIncomplete(id, ctx);
  const { markdown, footnotes, pendingImages, counts } = await readDocument(id, title, ctx);

  const sectionDefaults = parseSectionDefaults(meta);
  const override = childText(meta, 'SectionType');
  // Descendants exist only if this item is a folder or a text container, so
  // children see this item resolved as one.
  const classAsParent = resolveSectionClass(binderType, true, depth, override, ancestors, ctx.sectionTypes);
  const childAncestors: Ancestry = {
    defaultsChain: sectionDefaults
      ? [{ depth, defaults: sectionDefaults }, ...ancestors.defaultsChain]
      : ancestors.defaultsChain,
    parentClass: classAsParent,
  };
  const children = await convertChildren(el, depth + 1, ctx, childAncestors);
  const isContainer = children.length > 0;

  const sectionClass = resolveSectionClass(
    binderType,
    isContainer,
    depth,
    override,
    ancestors,
    ctx.sectionTypes,
    ctx.sectionTypeTally,
  );

  return {
    id,
    title,
    binderType,
    includeInCompile,
    sectionClass,
    isContainer,
    depth,
    markdown,
    footnotes,
    pendingImages,
    counts,
    children,
    ...(sectionDefaults ? { sectionDefaults } : {}),
  };
}

function countOrphans(names: string[], ctx: ParseContext, knownIds: Set<string>): number {
  const prefix = ctx.version === '3' ? `${ctx.bundleRoot}Files/Data/` : `${ctx.bundleRoot}Files/Docs/`;
  // v2 note and synopsis files carry an underscore suffix (e.g. 12_notes.rtf), so ids exclude '_'.
  const pattern = ctx.version === '3' ? /^([^/]+)\/content\.rtf$/ : /^([^/_]+)\.rtf$/;
  let orphans = 0;
  for (const name of names) {
    if (!name.startsWith(prefix)) continue;
    const id = pattern.exec(name.slice(prefix.length))?.[1];
    if (id !== undefined && !knownIds.has(id)) orphans += 1;
  }
  return orphans;
}

// ---------------------------------------------------------------------------
// compile.xml front/back matter
// ---------------------------------------------------------------------------

function compileUuidsIn(text: string): string[] {
  return (text.match(/[0-9A-Fa-f]{8}-[0-9A-Fa-f-]{27,}/g) ?? []).map((m) => m.slice(0, 36).toLowerCase());
}

const COMPILE_NUMERIC_ID = /^\d+$/;

/** Ids referenced by a FrontMatter/BackMatter element, at any depth. Lowercased. */
function compileMatterIdsUnder(matter: Element): string[] {
  const ids: string[] = [];
  // The matter element's own attributes and direct text (the pre-DOM parser read these).
  for (const attr of Array.from(matter.attributes)) ids.push(...compileUuidsIn(attr.value));
  for (const node of Array.from(matter.childNodes)) {
    if (node.nodeType === 3) ids.push(...compileUuidsIn(node.textContent ?? ''));
  }
  for (const el of Array.from(matter.getElementsByTagName('*'))) {
    const name = el.localName;
    if (/^binderitem$/i.test(name)) {
      for (const attr of Array.from(el.attributes)) {
        if (!/^(uuid|id)$/i.test(attr.name)) continue;
        const value = attr.value.trim();
        if (COMPILE_NUMERIC_ID.test(value)) ids.push(value);
        else ids.push(...compileUuidsIn(value));
      }
    } else if (/uuid|id/i.test(name) && el.children.length === 0) {
      ids.push(...compileUuidsIn(el.textContent ?? ''));
    }
  }
  return ids;
}

async function readCompileMatter(
  zip: JSZip,
  bundleRoot: string,
): Promise<{ front: Set<string>; back: Set<string> }> {
  const front = new Set<string>();
  const back = new Set<string>();
  try {
    const text = await readOptionalText(zip, `${bundleRoot}Settings/compile.xml`);
    if (text === null) return { front, back };
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    for (const el of Array.from(doc.getElementsByTagName('*'))) {
      const isFront = /frontmatter/i.test(el.localName);
      const isBack = /backmatter/i.test(el.localName);
      if (!isFront && !isBack) continue;
      for (const id of compileMatterIdsUnder(el)) {
        if (isFront) front.add(id);
        if (isBack) back.add(id);
      }
    }
  } catch {
    // compile settings are optional
  }
  return { front, back };
}

// ---------------------------------------------------------------------------
// Project parsing
// ---------------------------------------------------------------------------

function aggregateWarnings(counts: ImportCounts): string[] {
  const out: string[] = [];
  const { footnoteCount: f, annotationCount: a, linkCount: l, tableCount: t, listCount: li, skippedImageCount: s, externalImageCount: x } = counts;
  if (f > 0) out.push(f === 1 ? '1 footnote was imported.' : `${f} footnotes were imported.`);
  if (a > 0) out.push(a === 1 ? '1 annotation or comment was dropped.' : `${a} annotations and comments were dropped.`);
  if (l > 0) out.push(l === 1 ? '1 link was imported as plain text.' : `${l} links were imported as plain text.`);
  if (t > 0) out.push(t === 1 ? '1 table was flattened to text.' : `${t} tables were flattened to text.`);
  if (li > 0) out.push(li === 1 ? '1 list was flattened to paragraphs.' : `${li} lists were flattened to paragraphs.`);
  if (s > 0) {
    out.push(s === 1 ? '1 image could not be imported and was skipped.' : `${s} images could not be imported and were skipped.`);
  }
  if (x > 0) {
    out.push(x === 1 ? '1 image referenced outside the project could not be imported.' : `${x} images referenced outside the project could not be imported.`);
  }
  return out;
}

export async function parseScrivenerProject(zip: JSZip, fileName: string): Promise<ScrivenerProject> {
  const names = Object.keys(zip.files).filter(
    (n) => !n.split('/').includes('__MACOSX') && n.split('/').pop() !== '.DS_Store',
  );
  const candidates = names.filter((n) => n.toLowerCase().endsWith('.scrivx'));
  if (candidates.length === 0) {
    if (names.some((n) => baseName(n) === 'binder.scrivproj')) {
      throw ERR_SCRIVENER_UNSUPPORTED_VERSION();
    }
    throw ERR_SCRIVENER_MISSING_PROJECT();
  }

  const scrivxName = await pickScrivx(zip, candidates);
  const scrivxText = (await readEntryText(zip, scrivxName)).replace(/^\uFEFF/, '');
  const doc = new DOMParser().parseFromString(scrivxText, 'application/xml');
  if (doc.querySelector('parsererror')) {
    throw ERR_SCRIVENER_MISSING_PROJECT('The .scrivx project file could not be parsed as XML.');
  }

  const root = doc.documentElement;
  if (root.tagName !== 'ScrivenerProject') {
    throw ERR_SCRIVENER_MISSING_PROJECT('The .scrivx file is not a Scrivener project.');
  }
  const version = root.getAttribute('Version') ?? '';
  const formatVersion: '3' | '2' | null = version === '2.0' ? '3' : version === '1.0' ? '2' : null;
  if (formatVersion === null) {
    throw ERR_SCRIVENER_MISSING_PROJECT(`Unsupported Scrivener project version "${version}".`);
  }

  const properties = childEl(root, 'ProjectProperties');
  const projectTitle = childText(properties, 'ProjectTitle');
  const authorName = childText(properties, 'FullName');

  const binder = doc.querySelector('Binder');
  const topLevel = childEls(binder, 'BinderItem');
  const draftEl = topLevel.find((el) => el.getAttribute('Type') === 'DraftFolder');
  if (!draftEl) {
    throw ERR_SCRIVENER_MISSING_PROJECT('The .scrivx file has no Draft folder.');
  }

  const bundleRoot = bundleRootOf(scrivxName);
  const ctx: ParseContext = {
    zip,
    bundleRoot,
    version: formatVersion,
    warnings: [],
    projectTitle,
    authorName,
    stylesXml: formatVersion === '3' ? await readOptionalText(zip, `${bundleRoot}Files/styles.xml`) : null,
    sectionTypes: parseSectionTypes(root),
    imageCounter: { next: 0 },
    sectionTypeTally: { classified: 0, named: 0 },
    possiblyIncompleteCount: 0,
  };

  const draftDefaults = parseSectionDefaults(childEl(draftEl, 'MetaData'));
  const draftChildren = await convertChildren(draftEl, 1, ctx, {
    defaultsChain: draftDefaults ? [{ depth: 0, defaults: draftDefaults }] : [],
    parentClass: null,
  });

  const compileMatter = await readCompileMatter(zip, bundleRoot);

  const matterFront: ScrivenerDocument[] = [];
  const matterBack: ScrivenerDocument[] = [];
  for (const el of topLevel) {
    if (el === draftEl || el.getAttribute('Type') !== 'Folder') continue;
    const title = childText(el, 'Title').toLowerCase();
    let side: 'front' | 'back' | null = null;
    if (MATTER_KEYWORDS.some((keyword) => title.includes(keyword))) {
      side = BACK_MATTER_KEYWORDS.some((keyword) => title.includes(keyword)) ? 'back' : 'front';
    } else {
      const id = idOf(el, formatVersion).toLowerCase();
      if (id !== '') {
        if (compileMatter.front.has(id)) side = 'front';
        else if (compileMatter.back.has(id)) side = 'back';
      }
    }
    if (side === null) continue;
    const matter = await convertItem(el, 1, ctx, { defaultsChain: [], parentClass: null });
    if (!matter) continue;
    (side === 'back' ? matterBack : matterFront).push(matter);
  }

  ctx.warnings.push(...sectionTypeWarnings(ctx), ...completenessWarnings(ctx));

  const knownIds = new Set(Array.from(doc.querySelectorAll('BinderItem'), (el) => idOf(el, formatVersion)));
  const orphans = countOrphans(names, ctx, knownIds);
  if (orphans > 0) {
    ctx.warnings.push(`${orphans} orphaned document file(s) in the project were ignored.`);
  }

  const included = includedDocs(draftChildren);
  if (!included.some((d) => d.markdown.trim() !== '')) {
    throw ERR_SCRIVENER_EMPTY_BINDER();
  }

  const excludedCount = flatten(draftChildren).filter(
    (d) => d.binderType === 'Text' && d.markdown.trim() !== '' && !included.includes(d),
  ).length;
  const matterCount = flatten([...matterFront, ...matterBack]).filter((d) => d.markdown.trim() !== '').length;
  const isFlat =
    draftChildren.every((d) => d.binderType === 'Text' && d.children.length === 0) &&
    excludedCount === 0 &&
    matterCount === 0;

  return {
    fileName,
    formatVersion,
    draftChildren,
    matterFront,
    matterBack,
    warnings: ctx.warnings,
    excludedCount,
    matterCount,
    needsModal: !isFlat,
    totalWords: included.reduce((sum, d) => sum + countWords(d.markdown), 0),
    projectTitle,
    authorName,
  };
}

export function cleanScrivenerProject(project: ScrivenerProject): void {
  const all = [
    ...flatten(project.draftChildren),
    ...flatten(project.matterFront),
    ...flatten(project.matterBack),
  ];
  for (const doc of all) {
    doc.markdown = cleanTypographicText(doc.markdown).text;
    doc.title = cleanTypographicText(doc.title).text;
    doc.footnotes = doc.footnotes.map((footnote) => cleanTypographicText(footnote).text);
  }
  project.totalWords = includedDocs(project.draftChildren).reduce((sum, d) => sum + countWords(d.markdown), 0);
}

function sanitizeTitle(raw: string): string {
  const title = raw
    .replace(/\s+/g, ' ')
    .replace(/^[#\s]+/, '')
    .trim();
  return title === '' || isSceneBreakLine(title) ? 'Untitled' : title;
}

// Keeps document text from being read as chapter headings after serialization.
// Lines inside paired code fences are not heading-escaped: chapter detection
// already skips fences, so escaping there would only show up as literal
// backslashes in the rendered code. Fenced lines also lose Scrivener's `\<$`
// placeholder escape (e.g. `\<$img:...>`), so stored fence text is clean.
// Other `\<` in code (regex `\<word\>`) and prose `\<` are kept.
function escapeHeadingLines(content: string): string {
  const lines = content.split(/\r?\n/);
  const fenced = fencedLineFlags(lines);
  return lines
    .map((line, i) => {
      if (fenced[i]) {
        return line.replace(/\\<\$/g, (m: string, offset: number, s: string) => (s[offset - 1] === '\\' ? m : '<$'));
      }
      const trimmed = line.trim();
      if (!trimmed.startsWith('#')) return line;
      if (/^###\s/.test(trimmed) || trimmed === '#' || trimmed === '##' || trimmed === '###') return line;
      return line.replace('#', '\\#');
    })
    .join('\n');
}

// ---------------------------------------------------------------------------
// Projection drafts
// ---------------------------------------------------------------------------

function hasText(doc: ScrivenerDocument): boolean {
  return doc.markdown.trim() !== '';
}

function newDraft(doc: ScrivenerDocument): ChapterDraft {
  return {
    title: sanitizeTitle(doc.title),
    segments: hasText(doc) ? [doc.markdown] : [],
    footnotes: [...doc.footnotes],
    sceneCount: 1,
    pendingImages: [...doc.pendingImages],
  };
}

function appendToDraft(draft: ChapterDraft, doc: ScrivenerDocument): void {
  if (hasText(doc)) draft.segments.push(doc.markdown);
  // Footnotes and images carry over even from a document with no body text.
  draft.footnotes.push(...doc.footnotes);
  draft.pendingImages.push(...doc.pendingImages);
  draft.sceneCount += 1;
}

// Own text first, then every included descendant in order.
function collectStitched(doc: ScrivenerDocument, includeExcluded: boolean, acc: Stitched): void {
  if (hasText(doc)) acc.segments.push(doc.markdown);
  acc.footnotes.push(...doc.footnotes);
  acc.pendingImages.push(...doc.pendingImages);
  for (const child of doc.children) {
    if (!includeExcluded && !child.includeInCompile) continue;
    collectStitched(child, includeExcluded, acc);
  }
}

function stitchedDraft(doc: ScrivenerDocument, matter: boolean, includeExcluded: boolean): ChapterDraft {
  const acc: Stitched = { segments: [], footnotes: [], pendingImages: [] };
  collectStitched(doc, includeExcluded, acc);
  return {
    title: sanitizeTitle(doc.title),
    segments: acc.segments,
    footnotes: acc.footnotes,
    sceneCount: Math.max(1, acc.segments.length),
    pendingImages: acc.pendingImages,
    ...(matter ? { includeInToc: false } : {}),
  };
}

// Option B: every Text item becomes a chapter (containers use their own text);
// folders become chapters only when they carry text themselves.
function collectDraftsB(docs: ScrivenerDocument[], includeExcluded: boolean, matter: boolean, out: ChapterDraft[]): void {
  for (const doc of docs) {
    if (!includeExcluded && !doc.includeInCompile) continue;
    if (doc.binderType === 'Text' || hasText(doc)) {
      out.push({ ...newDraft(doc), ...(matter ? { includeInToc: false } : {}) });
    }
    collectDraftsB(doc.children, includeExcluded, matter, out);
  }
}

// Option A: each top-level folder or container becomes one chapter.
function collectDraftsA(docs: ScrivenerDocument[], includeExcluded: boolean, matter: boolean, out: ChapterDraft[]): void {
  for (const doc of docs) {
    if (!includeExcluded && !doc.includeInCompile) continue;
    if (doc.binderType === 'Folder' || doc.children.length > 0) {
      out.push(stitchedDraft(doc, matter, includeExcluded));
    } else {
      out.push({ ...newDraft(doc), ...(matter ? { includeInToc: false } : {}) });
    }
  }
}

interface WalkState {
  currentPart: BookPart | null;
  openDraft: ChapterDraft | null;
  // Inside a matter container (e.g. an Appendices folder): chapters created
  // here stay out of the contents page.
  matterScope: boolean;
}

// Option C: keep the binder structure (parts, chapters, scenes).
function walkDraftsC(
  docs: ScrivenerDocument[],
  includeExcluded: boolean,
  drafts: ChapterDraft[],
  parts: BookPart[],
  state: WalkState,
): void {
  for (const doc of docs) {
    if (!includeExcluded && !doc.includeInCompile) continue;

    if (doc.sectionClass === 'part') {
      const part: BookPart = {
        id: newId('part'),
        title: sanitizeTitle(doc.title),
        number: parts.length + 1,
        order: parts.length,
      };
      parts.push(part);
      // Restored after the subtree so part assignment ends with the Part.
      const outerPart = state.currentPart;
      const outerDraft = state.openDraft;
      state.currentPart = part;
      state.openDraft = null;
      if (hasText(doc)) {
        const draft: ChapterDraft = { ...newDraft(doc), partId: part.id, ...(state.matterScope ? { includeInToc: false } : {}) };
        drafts.push(draft);
        state.openDraft = draft;
      }
      walkDraftsC(doc.children, includeExcluded, drafts, parts, state);
      state.currentPart = outerPart;
      state.openDraft = outerDraft;
    } else if (doc.sectionClass === 'chapter') {
      const draft: ChapterDraft = {
        ...newDraft(doc),
        partId: state.currentPart?.id ?? null,
        ...(state.matterScope ? { includeInToc: false } : {}),
      };
      drafts.push(draft);
      state.openDraft = draft;
      walkDraftsC(doc.children, includeExcluded, drafts, parts, state);
    } else if (doc.sectionClass === 'scene') {
      if (state.openDraft) {
        appendToDraft(state.openDraft, doc);
        walkDraftsC(doc.children, includeExcluded, drafts, parts, state);
      } else {
        // Inside a matter container with no chapter open, each top-level
        // document is its own matter chapter. Its descendants stitch into it;
        // its next sibling does not.
        const isolated = state.matterScope;
        const draft: ChapterDraft = {
          ...newDraft(doc),
          partId: state.currentPart?.id ?? null,
          ...(isolated ? { includeInToc: false } : {}),
        };
        drafts.push(draft);
        state.openDraft = draft;
        walkDraftsC(doc.children, includeExcluded, drafts, parts, state);
        if (isolated) state.openDraft = null;
      }
    } else {
      // Matter leaf or container (e.g. an Appendices folder). Its own text is a
      // matter chapter kept out of the contents page, and scene children stitch
      // into it like any parent. Descendants keep their classes; chapters under
      // it stay out of the contents page. Flattening the subtree per-document
      // would explode a large appendix into a thousand chapters.
      const hasIncludedChildren = doc.children.some((c) => includeExcluded || c.includeInCompile);
      state.openDraft = null;
      if (!hasIncludedChildren || hasText(doc)) {
        const draft: ChapterDraft = { ...newDraft(doc), partId: state.currentPart?.id ?? null, includeInToc: false };
        drafts.push(draft);
        state.openDraft = draft;
      }
      if (hasIncludedChildren) {
        const outerScope = state.matterScope;
        state.matterScope = true;
        walkDraftsC(doc.children, includeExcluded, drafts, parts, state);
        state.matterScope = outerScope;
      }
      // Binder order: nothing after this matter may stitch into text before it.
      state.openDraft = null;
    }
  }
}

function matterDraftsC(docs: ScrivenerDocument[], includeExcluded: boolean): ChapterDraft[] {
  const out: ChapterDraft[] = [];
  collectDraftsB(docs, includeExcluded, true, out);
  for (const draft of out) draft.partId = null;
  return out;
}

// Scene-break lines inside a paired code fence are code, not breaks.
function sceneBreakCount(content: string): number {
  const lines = content.split(/\r?\n/);
  let count = 0;
  for (let i = 0; i < lines.length; i++) {
    const t = (lines[i] ?? '').trim();
    const run = fenceOpenRun(t);
    if (run > 0) {
      const close = findFenceClose(lines, i, run);
      if (close !== -1) {
        i = close;
        continue;
      }
    }
    if (isSceneBreakLine(t)) count++;
  }
  return count;
}

function outlineEntry(chapter: Chapter, sceneCount: number, partTitle: string | null): ProjectionChapterInfo {
  const lines = chapter.content.split(/\r?\n/);
  const excerpt = lines
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .slice(0, 2)
    .map((line) => line.replace(/^[#>*\s]+/, ''))
    .join(' ')
    .trim()
    .slice(0, 120);
  return {
    title: chapter.title,
    partTitle,
    sceneCount,
    wordCount: countChapterWords(chapter),
    excerpt,
  };
}

function draftContent(draft: ChapterDraft): string {
  let content = draft.segments.filter((segment) => segment.trim() !== '').join(SCENE_BREAK);
  if (draft.footnotes.length > 0) {
    content += `\n\n> Footnotes\n>\n${draft.footnotes.map((footnote, i) => `> ${i + 1}. ${footnote}`).join('\n')}`;
  }
  return escapeHeadingLines(content);
}

// Round-trip matching (spec §4.5): a detected chapter consumes the next draft
// only when its body starts where that draft's body starts. detectChapters
// lifts epigraph and subtitle lines out of the content, so the anchor may sit
// slightly inside the draft's opening.
const ANCHOR_LENGTH = 40;
const ANCHOR_WINDOW = 200;

function normalizeAnchorText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function startsLikeDraft(detectedContent: string, draft: ChapterDraft): boolean {
  const anchor = normalizeAnchorText(detectedContent).slice(0, ANCHOR_LENGTH);
  if (anchor === '') return true;
  return normalizeAnchorText(draftContent(draft)).slice(0, ANCHOR_WINDOW).includes(anchor);
}

function finalizeProjection(
  option: ScrivenerStructureOption,
  drafts: ChapterDraft[],
  parts: BookPart[],
): ScrivenerProjection {
  // Epigraph and subtitle are lifted by detectChapters during the round trip below.
  const built: Chapter[] = drafts.map((draft, order) => ({
    id: newId('ch'),
    title: draft.title,
    content: draftContent(draft),
    order,
    epigraph: '',
    subtitle: '',
    ...(draft.includeInToc !== undefined ? { includeInToc: draft.includeInToc } : {}),
  }));

  const detected = detectChapters(serializeChaptersToMarkdown(built));
  const partTitles = new Map(parts.map((part) => [part.id, part.title]));

  let pointer = 0;
  const detectedChapters: Chapter[] = [];
  const sceneCounts = new Map<string, number>();
  for (const chapter of detected) {
    const next = drafts[pointer];
    let source: ChapterDraft | undefined;
    let sceneCount: number;
    if (next && next.title === chapter.title && startsLikeDraft(chapter.content, next)) {
      source = next;
      // Scenes = text segments stitched into the chapter (what the reader
      // sees separated by scene breaks), at least 1.
      sceneCount = Math.max(1, next.segments.length);
      pointer += 1;
    } else {
      // Split fragment (a word-heading line inside a draft's text): it belongs
      // to the most recently consumed draft. Before any draft is consumed it
      // belongs to draft 0, so its metadata stays attached.
      source = drafts[Math.max(0, pointer - 1)];
      sceneCount = 1;
    }

    const partId = source?.partId;
    const includeInToc = source?.includeInToc;
    const carried: Chapter = {
      ...chapter,
      ...(partId !== undefined ? { partId } : {}),
      ...(includeInToc !== undefined ? { includeInToc } : {}),
    };
    detectedChapters.push(carried);
    sceneCounts.set(carried.id, sceneCount);
  }

  const { chapters, parts: keptParts, skipped } = dropEmptyChapters(detectedChapters, parts);
  const outline: ProjectionChapterInfo[] = chapters.map((chapter) => {
    const sceneCount =
      option === 'B' ? 1 + sceneBreakCount(chapter.content) : (sceneCounts.get(chapter.id) ?? 1);
    const partTitle = chapter.partId ? (partTitles.get(chapter.partId) ?? null) : null;
    return outlineEntry(chapter, sceneCount, partTitle);
  });

  return {
    option,
    chapters,
    parts: keptParts,
    outline,
    totalWords: outline.reduce((sum, entry) => sum + entry.wordCount, 0),
    chapterCount: chapters.length,
    partCount: keptParts.length,
    pendingImages: drafts.flatMap((draft) => draft.pendingImages),
    warnings: skipped > 0 ? [emptyChaptersWarning(skipped)] : [],
    skippedEmpty: skipped,
  };
}

export function buildScrivenerProjection(
  project: ScrivenerProject,
  option: ScrivenerStructureOption,
  opts: { includeExcluded: boolean; includeMatter: boolean },
): ScrivenerProjection {
  const { includeExcluded, includeMatter } = opts;
  const drafts: ChapterDraft[] = [];
  const parts: BookPart[] = [];

  if (option === 'A') {
    // Matter is per-document in every option (spec §4.5), never stitched.
    if (includeMatter) collectDraftsB(project.matterFront, includeExcluded, true, drafts);
    collectDraftsA(project.draftChildren, includeExcluded, false, drafts);
    if (includeMatter) collectDraftsB(project.matterBack, includeExcluded, true, drafts);
  } else if (option === 'B') {
    if (includeMatter) collectDraftsB(project.matterFront, includeExcluded, true, drafts);
    collectDraftsB(project.draftChildren, includeExcluded, false, drafts);
    if (includeMatter) collectDraftsB(project.matterBack, includeExcluded, true, drafts);
  } else {
    if (includeMatter) drafts.push(...matterDraftsC(project.matterFront, includeExcluded));
    walkDraftsC(project.draftChildren, includeExcluded, drafts, parts, { currentPart: null, openDraft: null, matterScope: false });
    if (includeMatter) drafts.push(...matterDraftsC(project.matterBack, includeExcluded));
  }

  const counts = zeroCounts();
  addIncludedCounts(
    [
      ...(includeMatter ? project.matterFront : []),
      ...project.draftChildren,
      ...(includeMatter ? project.matterBack : []),
    ],
    includeExcluded,
    counts,
  );

  const projection = finalizeProjection(option, drafts, parts);
  return { ...projection, warnings: [...aggregateWarnings(counts), ...projection.warnings] };
}

// Sums per-document counts over the documents the projection imports,
// pruning excluded subtrees with the same rule as the draft collectors.
function addIncludedCounts(
  docs: readonly ScrivenerDocument[],
  includeExcluded: boolean,
  sum: ImportCounts,
): void {
  for (const doc of docs) {
    if (!includeExcluded && !doc.includeInCompile) continue;
    // Hand-built test documents may omit counts.
    const c = doc.counts ?? zeroCounts();
    sum.footnoteCount += c.footnoteCount;
    sum.annotationCount += c.annotationCount;
    sum.linkCount += c.linkCount;
    sum.tableCount += c.tableCount;
    sum.listCount += c.listCount;
    sum.skippedImageCount += c.skippedImageCount;
    sum.externalImageCount += c.externalImageCount ?? 0;
    addIncludedCounts(doc.children, includeExcluded, sum);
  }
}

// Mirrors the collectors: an excluded document prunes its whole subtree unless includeExcluded.
function hasPartSections(project: ScrivenerProject, includeExcluded: boolean): boolean {
  const visit = (docs: ScrivenerDocument[]): boolean => {
    for (const doc of docs) {
      if (!includeExcluded && !doc.includeInCompile) continue;
      if (doc.sectionClass === 'part') return true;
      if (visit(doc.children)) return true;
    }
    return false;
  };
  return visit(project.draftChildren);
}

export function availableScrivenerOptions(
  project: ScrivenerProject,
  includeExcluded: boolean,
): ScrivenerStructureOption[] {
  return hasPartSections(project, includeExcluded) ? ['C', 'A', 'B'] : ['A', 'B'];
}

export function defaultScrivenerOption(
  project: ScrivenerProject,
  includeExcluded: boolean,
): ScrivenerStructureOption {
  return hasPartSections(project, includeExcluded) ? 'C' : 'A';
}

async function tryUploadImage(image: PendingImage): Promise<string | null> {
  try {
    const { imageId } = await uploadImageFile(
      new File([new Uint8Array(image.bytes)], image.fileName, { type: image.mimeType }),
    );
    return imageId;
  } catch {
    return null;
  }
}

export async function commitScrivenerProjection(
  projection: ScrivenerProjection,
): Promise<{ chapters: Chapter[]; parts: BookPart[]; markdown: string; warnings: string[] }> {
  const warnings = [...projection.warnings];
  let chapters = projection.chapters;

  for (const image of projection.pendingImages) {
    const token = imageTokenPattern(image.placeholderId);
    const imageId = await tryUploadImage(image);
    if (imageId === null) {
      // Remove only the failed image's markdown; keep any text on its line
      // (dropping the whole line also changed the book's word count).
      const failedImage = new RegExp(
        `!\\[[^\\]]*${token.source}(?:\\s+"(?:[^"\\\\]|\\\\.)*")?\\)(?:\\{[^}]*\\})?`,
        'g',
      );
      chapters = chapters.map((chapter) => ({
        ...chapter,
        content: chapter.content
          .split(/\r?\n/)
          .flatMap((line) => {
            if (!token.test(line)) return [line];
            const rest = line.replace(failedImage, '');
            // Unrecognized token shape: fall back to dropping the line.
            if (token.test(rest) || rest.trim() === '') return [];
            return [rest];
          })
          .join('\n'),
      }));
      warnings.push(`An image (${image.fileName}) could not be imported and was skipped.`);
    } else {
      const everyToken = new RegExp(token.source, 'g');
      chapters = chapters.map((chapter) => ({
        ...chapter,
        content: chapter.content.replace(everyToken, () => `](image:${imageId}`),
      }));
    }
  }

  return {
    chapters,
    parts: projection.parts,
    markdown: serializeChaptersToMarkdown(chapters),
    warnings,
  };
}
