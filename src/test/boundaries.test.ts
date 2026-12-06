/**
 * Boundary guard between the website and the formatter app.
 *
 * Website side: src/website/** plus the website routes (/, /features, /pricing).
 * It must not import src/dovepress, src/components, src/hooks, src/lib/utils or
 * src/styles.css.
 *
 * App side: src/dovepress/**, src/components/**, src/hooks/**, src/lib/utils,
 * src/mobile-entry.tsx and src/styles.css, plus the /publisher route. It must not
 * import src/website or the website route files (src/routes/index.tsx,
 * src/routes/features.tsx, src/routes/pricing.tsx).
 *
 * The scan reads source text, so it catches static imports, re-exports,
 * side-effect imports, dynamic import(), require() and CSS @import, including
 * `?url` / `?raw` asset suffixes. Bare package imports are ignored.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SCANNED_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".css"]);

const WEBSITE_DIRS = ["website"];
const WEBSITE_ROUTES = ["routes/index.tsx", "routes/features.tsx", "routes/pricing.tsx"];
const APP_DIRS = ["dovepress", "components", "hooks"];
// Single app-side files that are not directories, so they are not passed to listFiles().
const APP_FILES = ["lib/utils.ts", "mobile-entry.tsx", "styles.css"];
const APP_ROUTES = ["routes/publisher.tsx"];

interface ForbiddenTarget {
  label: string;
  matches: (targetRel: string) => boolean;
}

interface Violation {
  file: string;
  specifier: string;
  target: string;
  rule: string;
}

const isUnder = (rel: string, dir: string): boolean => rel === dir || rel.startsWith(`${dir}/`);

// Matches "lib/utils", "lib/utils.ts", "lib/utils.tsx" and "lib/utils/..." but not "lib/utils-x".
const isModule = (rel: string, mod: string): boolean =>
  rel === mod || rel.startsWith(`${mod}.`) || rel.startsWith(`${mod}/`);

const WEBSITE_FORBIDDEN: ForbiddenTarget[] = [
  { label: "src/dovepress", matches: (rel) => isUnder(rel, "dovepress") },
  { label: "src/components", matches: (rel) => isUnder(rel, "components") },
  { label: "src/hooks", matches: (rel) => isUnder(rel, "hooks") },
  { label: "src/lib/utils", matches: (rel) => isModule(rel, "lib/utils") },
  { label: "src/styles.css", matches: (rel) => rel === "styles.css" },
];

const APP_FORBIDDEN: ForbiddenTarget[] = [
  { label: "src/website", matches: (rel) => isUnder(rel, "website") },
  ...WEBSITE_ROUTES.map((route) => {
    const mod = route.replace(/\.tsx$/, "");
    return { label: `src/${route}`, matches: (rel: string) => isModule(rel, mod) };
  }),
];

const JS_IMPORT_PATTERNS: RegExp[] = [
  /\bimport\s+[^'";]*?\bfrom\s*["']([^"']+)["']/g,
  /\bexport\s+[^'";]*?\bfrom\s*["']([^"']+)["']/g,
  /\bimport\s*["']([^"']+)["']/g,
  /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
  /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
];

const CSS_IMPORT_PATTERNS: RegExp[] = [/@import\s+(?:url\(\s*)?["']([^"']+)["']/g];

function toSrcRel(absolutePath: string): string {
  return path.relative(SRC_DIR, absolutePath).split(path.sep).join("/");
}

function listFiles(dirRel: string): string[] {
  const absoluteDir = path.join(SRC_DIR, dirRel);
  if (!existsSync(absoluteDir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(absoluteDir)) {
    const absoluteEntry = path.join(absoluteDir, entry);
    if (statSync(absoluteEntry).isDirectory()) {
      out.push(...listFiles(toSrcRel(absoluteEntry)));
    } else if (SCANNED_EXTENSIONS.has(path.extname(entry))) {
      out.push(toSrcRel(absoluteEntry));
    }
  }
  return out.sort();
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

export function extractSpecifiers(fileRel: string, source: string): string[] {
  const patterns = fileRel.endsWith(".css") ? CSS_IMPORT_PATTERNS : JS_IMPORT_PATTERNS;
  const text = stripComments(source);
  const found = new Set<string>();
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const specifier = match[1];
      if (specifier) found.add(specifier);
    }
  }
  return [...found];
}

/** Resolves a specifier to a path relative to src/, or null for bare packages. */
export function resolveTarget(fromRel: string, specifier: string): string | null {
  const clean = specifier.split(/[?#]/)[0] ?? "";
  if (clean.startsWith("@/")) return path.posix.normalize(clean.slice(2));
  if (clean.startsWith("./") || clean.startsWith("../")) {
    return path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), clean));
  }
  if (clean.startsWith("/src/")) return path.posix.normalize(clean.slice("/src/".length));
  return null;
}

export function findViolations(
  fileRel: string,
  source: string,
  forbidden: ForbiddenTarget[],
): Violation[] {
  const violations: Violation[] = [];
  for (const specifier of extractSpecifiers(fileRel, source)) {
    const target = resolveTarget(fileRel, specifier);
    if (target === null) continue;
    for (const rule of forbidden) {
      if (rule.matches(target)) {
        violations.push({ file: `src/${fileRel}`, specifier, target: `src/${target}`, rule: rule.label });
      }
    }
  }
  return violations;
}

function scan(files: string[], forbidden: ForbiddenTarget[]): Violation[] {
  return files.flatMap((fileRel) =>
    findViolations(fileRel, readFileSync(path.join(SRC_DIR, fileRel), "utf8"), forbidden),
  );
}

function describeViolations(violations: Violation[]): string {
  return violations
    .map((v) => `${v.file} imports "${v.specifier}" (${v.target}), which is ${v.rule}`)
    .join("\n");
}

const websiteFiles = [...WEBSITE_DIRS.flatMap(listFiles), ...WEBSITE_ROUTES];
const appFiles = [...APP_DIRS.flatMap(listFiles), ...APP_FILES, ...APP_ROUTES];

describe("import scanner", () => {
  it("flags app imports from website code", () => {
    const source = [
      "import { Button } from '@/components/ui/button';",
      "import { cn } from \"../lib/utils\";",
      "import appCss from '../styles.css?url';",
      "const App = lazy(() => import('../dovepress/App'));",
      "export { useIsMobile } from '@/hooks/use-mobile';",
    ].join("\n");
    const rules = findViolations("website/Website.tsx", source, WEBSITE_FORBIDDEN).map((v) => v.rule);
    expect(rules).toEqual([
      "src/components",
      "src/lib/utils",
      "src/styles.css",
      "src/hooks",
      "src/dovepress",
    ].sort((a, b) => rules.indexOf(a) - rules.indexOf(b)));
    expect(new Set(rules)).toEqual(
      new Set(["src/components", "src/lib/utils", "src/styles.css", "src/dovepress", "src/hooks"]),
    );
  });

  it("flags multi-line and type-only imports", () => {
    const source = "import type {\n  AppState,\n} from '@/dovepress/types';";
    expect(findViolations("routes/index.tsx", source, WEBSITE_FORBIDDEN)).toHaveLength(1);
  });

  it("flags a CSS @import of the app stylesheet", () => {
    const source = '@import "../styles.css";';
    expect(findViolations("website/website.css", source, WEBSITE_FORBIDDEN)).toHaveLength(1);
  });

  it("flags website imports from app code", () => {
    const source = "import { WebsiteFrame } from '@/website/Website';";
    expect(findViolations("routes/publisher.tsx", source, APP_FORBIDDEN)).toHaveLength(1);
    expect(findViolations("dovepress/App.tsx", "import x from '../website/content';", APP_FORBIDDEN)).toHaveLength(1);
    expect(findViolations("components/ui/button.tsx", source, APP_FORBIDDEN)).toHaveLength(1);
    expect(findViolations("hooks/use-mobile.tsx", source, APP_FORBIDDEN)).toHaveLength(1);
    expect(findViolations("lib/utils.ts", source, APP_FORBIDDEN)).toHaveLength(1);
    expect(findViolations("mobile-entry.tsx", source, APP_FORBIDDEN)).toHaveLength(1);
    expect(findViolations("styles.css", '@import "./website/website.css";', APP_FORBIDDEN)).toHaveLength(1);
  });

  it("flags website route imports from app code", () => {
    const source = [
      "import { Route } from '@/routes/index';",
      "import { Route as F } from '../../routes/features.tsx';",
      "const P = lazy(() => import('@/routes/pricing'));",
    ].join("\n");
    const rules = findViolations("components/ui/nav.tsx", source, APP_FORBIDDEN).map((v) => v.rule);
    expect(new Set(rules)).toEqual(
      new Set(["src/routes/index.tsx", "src/routes/features.tsx", "src/routes/pricing.tsx"]),
    );
    expect(findViolations("routes/publisher.tsx", "import x from './index';", APP_FORBIDDEN)).toHaveLength(1);
  });

  it("ignores bare packages, same-side imports and look-alike paths", () => {
    const source = [
      "import { Link } from '@tanstack/react-router';",
      "import { plans } from './content';",
      "import websiteCss from './website.css?url';",
      "import x from '@/lib/utils-extra';",
    ].join("\n");
    expect(findViolations("website/Website.tsx", source, WEBSITE_FORBIDDEN)).toEqual([]);
    const appSource = [
      "import { cn } from '@/lib/utils';",
      "import { Button } from '@/components/ui/button';",
      "import x from '@/routes/pricing-old';",
    ].join("\n");
    expect(findViolations("dovepress/App.tsx", appSource, APP_FORBIDDEN)).toEqual([]);
  });
});

describe("website and app boundaries", () => {
  it("finds the files it is meant to scan", () => {
    for (const dir of [...WEBSITE_DIRS, ...APP_DIRS]) {
      expect(listFiles(dir).length, `src/${dir} has scannable files`).toBeGreaterThan(0);
    }
    for (const file of [...WEBSITE_ROUTES, ...APP_FILES, ...APP_ROUTES]) {
      expect(existsSync(path.join(SRC_DIR, file)), `src/${file} exists`).toBe(true);
    }
  });

  it("website code does not import app code or the app stylesheet", () => {
    const violations = scan(websiteFiles, WEBSITE_FORBIDDEN);
    expect(violations, describeViolations(violations)).toEqual([]);
  });

  it("app code and the /publisher route do not import website code or website routes", () => {
    const violations = scan(appFiles, APP_FORBIDDEN);
    expect(violations, describeViolations(violations)).toEqual([]);
  });
});
