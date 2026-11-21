import { logger } from './logger';
import type { FontFormat, FontStyleVariant } from './parsers/fontParser';
import { loadAllCustomFonts, type StoredFontRecord } from './customFontStorage';

export interface CustomFontVariantInfo {
  fileName: string;
  byteLength: number;
}

export interface CustomFontFamilyInfo {
  family: string;
  format: FontFormat;
  variants: {
    normal?: CustomFontVariantInfo;
    bold?: CustomFontVariantInfo;
    italic?: CustomFontVariantInfo;
    bolditalic?: CustomFontVariantInfo;
  };
}

type VariantKey = 'normal' | 'bold' | 'italic' | 'bolditalic';

const VARIANT_KEYS: readonly VariantKey[] = ['normal', 'bold', 'italic', 'bolditalic'];

/** Registry truth: which imported families exist, independent of the FontFace API. */
const registry = new Map<string, CustomFontFamilyInfo>();
/** Faces actually handed to document.fonts, keyed by `family::variant`. */
const faces = new Map<string, FontFace>();

function variantKeyOf(style: FontStyleVariant): VariantKey {
  const bold = style.includes('bold');
  const italic = style.includes('italic');
  if (bold && italic) return 'bolditalic';
  if (bold) return 'bold';
  if (italic) return 'italic';
  return 'normal';
}

function faceKey(family: string, variant: VariantKey): string {
  return `${family}::${variant}`;
}

function fontApiAvailable(): boolean {
  if (typeof document === 'undefined') return false;
  if (typeof FontFace === 'undefined') return false;
  return Boolean(document.fonts);
}

function fileNameOf(record: StoredFontRecord): string {
  const stored = (record as { fileName?: unknown }).fileName;
  if (typeof stored === 'string' && stored.length > 0) return stored;
  return `${record.family}-${record.style}`;
}

function recordInRegistry(record: StoredFontRecord): void {
  const variant = variantKeyOf(record.style);
  const existing = registry.get(record.family);
  const info: CustomFontFamilyInfo = existing ?? {
    family: record.family,
    format: record.format,
    variants: {},
  };
  info.format = record.format;
  info.variants[variant] = {
    fileName: fileNameOf(record),
    byteLength: record.data.byteLength,
  };
  registry.set(record.family, info);
}

export async function registerCustomFontInBrowser(record: StoredFontRecord): Promise<void> {
  const variant = variantKeyOf(record.style);

  if (fontApiAvailable()) {
    const key = faceKey(record.family, variant);
    const previous = faces.get(key);
    if (previous) {
      try {
        document.fonts.delete(previous);
      } catch (err: unknown) {
        logger.warn('FONTS', 'Previous custom font face could not be removed before re-import; the new face is still added', {
          family: record.family,
          style: record.style,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      faces.delete(key);
    }

    try {
      const face = new FontFace(record.family, record.data, {
        style: variant === 'italic' || variant === 'bolditalic' ? 'italic' : 'normal',
        weight: variant === 'bold' || variant === 'bolditalic' ? '700' : '400',
      });
      document.fonts.add(face);
      faces.set(key, face);
      await face.load();
    } catch (err: unknown) {
      logger.warn('FONTS', 'Custom font face could not be loaded; the family stays listed but text falls back to a built-in font — re-import the font file to fix it', {
        family: record.family,
        style: record.style,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  recordInRegistry(record);
}

export async function loadAllCustomFontsIntoBrowser(): Promise<void> {
  const records = await loadAllCustomFonts();
  for (const record of records) {
    await registerCustomFontInBrowser(record);
  }
}

export function getCustomFontFamilies(): string[] {
  return [...registry.keys()].sort((a, b) => a.localeCompare(b));
}

export function getCustomFontDetails(family: string): CustomFontFamilyInfo | undefined {
  const info = registry.get(family);
  if (!info) return undefined;
  const variants: CustomFontFamilyInfo['variants'] = {};
  for (const key of VARIANT_KEYS) {
    const variant = info.variants[key];
    if (variant) variants[key] = { fileName: variant.fileName, byteLength: variant.byteLength };
  }
  return { family: info.family, format: info.format, variants };
}

export function isCustomFont(family: string): boolean {
  return registry.has(family);
}

export function unregisterCustomFontFamily(family: string): void {
  const available = fontApiAvailable();
  const prefix = `${family}::`;
  for (const [key, face] of [...faces.entries()]) {
    if (!key.startsWith(prefix)) continue;
    if (available) {
      try {
        document.fonts.delete(face);
      } catch (err: unknown) {
        logger.warn('FONTS', 'Custom font face could not be removed from the document; reload the page to clear the stale face', {
          family,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    faces.delete(key);
  }
  registry.delete(family);
}

export async function refreshCustomFontRegistry(): Promise<void> {
  const records = await loadAllCustomFonts();
  registry.clear();
  for (const record of records) {
    recordInRegistry(record);
  }
}