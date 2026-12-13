export type ActivePanel = 'manuscript' | 'chapters' | 'themes' | 'cover' | 'series' | 'preview' | 'frontmatter' | 'export';

export type ViewMode = 'spread' | 'scroll';
export type DeviceMode = 'phone' | 'tablet' | 'kindle' | 'print' | 'print55';

export interface FrontMatter {
  title: string;
  author: string;
  penName: string;
  dedication: string;
  copyrightText: string;
  aboutAuthor: string;
  includeHalfTitle?: boolean; // default false
  customFields?: CustomField[];
  /** Order of front/back pages around CHAPTERS_MARKER; pages above it are front matter, below it back matter. */
  pageOrder?: string[];
}

export interface CustomField {
  id: string;
  label: string;
  value: string;
  /** Where a new page starts out; pageOrder decides once the author reorders. */
  placement?: 'front' | 'back';
}

/** Front matter shared by every book in a series; empty book fields fall back to it. */
export interface SharedFrontMatter {
  author: string;
  penName: string;
  copyrightText: string;
  aboutAuthor: string;
  customFields: CustomField[];
}

export interface SceneBreak {
  id: string;
  position: number; // character offset in chapter text
}

export type TextStyle = 'normal' | 'italic' | 'bold' | 'bolditalic' | 'code';

export interface FormattedSpan {
  text: string;
  style: TextStyle;
  url?: string;
}

export interface BookPart {
  id: string;
  title: string;
  number: number; // 1-indexed
  subtitle?: string;
  order: number;
}

export interface Chapter {
  id: string;
  title: string;
  content: string; // standardized Markdown content of this chapter
  order: number;
  /** Opening quotation, only when the source marks it (Word Quote style or a > quote line). */
  epigraph?: string;
  /** Chapter subtitle, only when the source marks it (Word Subtitle style). */
  subtitle?: string;
  /** Include this chapter in tables of contents; absent or true means included. */
  includeInToc?: boolean;
  partId?: string | null; // null or undefined = standalone chapter not belonging to a part
  /** Chapter heading image; absent or '' = inherit theme.chapterHeadingImageId. Never null (normalized on load). */
  headingImageId?: string | undefined;
  /** Absent = inherit theme.chapterHeadingImagePlacement. */
  headingImagePlacement?: HeadingImagePlacement | undefined;
}

export type ImageAlignment = 'center' | 'left' | 'right' | 'full';

export interface ImageMetadata {
  id: string;
  fileName: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  width: number;
  height: number;
  byteLength: number;
  aspectRatio: number;
  addedAt: number;
}

export interface StoredImageRecord extends ImageMetadata {
  data: ArrayBuffer;
}

export interface InlineImageToken {
  imageId: string;
  altText: string;
  caption?: string;
  alignment: ImageAlignment;
}

export interface CoverImage {
  imageId: string;
  fileName: string;
  width: number;
  height: number;
  dataUrl?: string; // legacy fallback only
}

export type ThemeId = 'modern-minimal' | 'serif-modern' | 'romance' | string; // string for custom

export type HeadingImagePlacement = 'above-number' | 'between-number-and-title' | 'below-title';
export type HeadingImageWidth = 'full' | 'spot';
export type SubheadStyle = 'left' | 'centered' | 'small-caps';

export interface ThemeSettings {
  id: ThemeId;
  name: string;
  bodyFont: string;
  bodyFontSize: number; // px
  headingFont: string;
  headingFontSize: number; // px
  lineSpacing: number; // e.g. 1.6
  paragraphIndent: boolean; // true = first-line indent, false = space between
  dropCaps: boolean;
  sceneBreakOrnament: string; // text symbol e.g. "***" or "❧" or "—"
  chapterHeadingStyle: 'centered' | 'left' | 'ornate';
  chapterNumberFormat: 'arabic' | 'words-upper' | 'words-title' | 'roman' | 'title-only';
  gutterMargin: number; // pt, print-PDF inside (spine) margin; 0 = off
  rectoChapterStarts: boolean;
  includeVisualToc: boolean;
  tocIncludeParts?: boolean; // default true
  tocIncludeChapters?: boolean; // default true
  tocIncludeFrontMatter?: boolean; // default true
  tocIncludeBackMatter?: boolean; // default true
  tocIncludeSubheadings?: boolean; // default false
  runningHeader: boolean;
  runningFooter: boolean;
  pageNumbers: boolean;
  headerStyle: 'mirrored' | 'centered' | 'title-only' | 'none';
  pageNumberPosition: 'outside' | 'centered' | 'bottom-right';
  firstLineSmallCaps: boolean;
  textColor: string;
  backgroundColor: string;
  marginTop: number; // px
  marginBottom: number;
  marginLeft: number;
  marginRight: number;
  sceneBreakType?: 'text' | 'image' | 'flourish'; // default 'text'
  sceneBreakImageId?: string | undefined;
  subheadFont?: string | undefined;          // absent = headingFont
  subheadFontSize?: number | undefined;      // px, H2; absent = headingFontSize * 0.7; H3 = H2 * 0.8
  subheadStyle?: SubheadStyle | undefined;   // absent = 'left'
  chapterHeadingImageId?: string | undefined;
  chapterHeadingImagePlacement?: HeadingImagePlacement | undefined; // absent = 'above-number'
  chapterHeadingImageWidth?: HeadingImageWidth | undefined;         // absent = 'spot'
  sceneBreakFlourishId?: string | undefined;
  justifyText?: boolean | undefined;         // absent = true; false = ragged-right
}

export interface SeriesSettings {
  id: string;
  name: string;
  theme: ThemeId;
  dropCaps: boolean;
  bodyFont: string;
  headingFont: string;
  sceneBreakOrnament: string;
  runningHeader: boolean;
  runningFooter: boolean;
  frontMatter?: SharedFrontMatter;
  /** Append an "Also in This Series" page at the very end of the book. */
  includeSeriesPage?: boolean;
}

export interface BookSettings {
  id: string;
  title: string;
  seriesId: string | null; // null = standalone
  seriesPosition: number | null;
  // Per-book overrides — null means "use series setting"
  themeOverride: ThemeId | null;
  dropCapsOverride: boolean | null;
  bodyFontOverride: string | null;
  headingFontOverride: string | null;
  sceneBreakOrnamentOverride: string | null;
}

import type { AppError } from './errors';
import type { TrimSize } from './export';

export interface AppState {
  frontMatter: FrontMatter;
  chapters: Chapter[];
  parts?: BookPart[]; // array of parts in the active book
  cover: CoverImage | null;
  themes: ThemeSettings[];
  activeThemeId: ThemeId;
  series: SeriesSettings[];
  books: BookSettings[];
  activeBookId: string;
  viewMode: ViewMode;
  deviceMode: DeviceMode;
  activePanel: ActivePanel;
  rawText: string;
  /** @deprecated Never read or set. Kept optional only so old payloads/backups type-check. */
  isSaving?: boolean;
  lastSaved: number; // timestamp
  storageError?: AppError | null;
  setupDone?: boolean; // false = show the Standalone/Series setup screen
  customFontsVersion?: number; // bumped to re-render readers of the custom-font registry (absent in older saved states)
  titleTooltipSeen?: boolean; // true once the title popover hint has been shown (absent in older saved states)
  darkMode?: boolean; // app-interface only; never affects the book interior or exports (absent in older saved states)
  trimSize?: TrimSize; // PDF trim; drives export and the proofing page count. Optional like darkMode (absent in older saved states); normalizeTrimSize guards every read.
}