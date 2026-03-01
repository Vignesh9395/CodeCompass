// Multi-language import graph builder with regex-based extraction
// FEATURE: Dependency topology for TS/JS, Python, Rust, Go projects

import { readFile } from "fs/promises";
import { dirname, extname, join, resolve } from "path";
import { walkDirectory } from "../core/walker.js";
import { isSupportedFile } from "../core/parser.js";

// ── Import extraction patterns ──────────────────────────────────────────────

// TS/JS: import ... from "..." and require("...")
const TS_IMPORT_PATTERNS: RegExp[] = [
  /import\s+(?:.*?\s+from\s+)?["']([^"']+)["']/g,
  /require\s*\(\s*["']([^"']+)["']\s*\)/g,
];

// Python: from ... import ... and import ...
const PY_IMPORT_PATTERNS: RegExp[] = [
  /^from\s+(\.[\w.]*)\s+import/gm,
  /^import\s+(\.[\w.]+)/gm,
];

// Rust: use crate::... and mod ...
const RUST_IMPORT_PATTERNS: RegExp[] = [
  /use\s+crate::([a-zA-Z_][\w:]*)/g,
  /mod\s+([a-zA-Z_]\w*)\s*;/g,
];

// Go: import "..." and import (...) blocks
const GO_IMPORT_PATTERN = /import\s*\(([^)]*)\)|import\s+"([^"]+)"/g;

// ── Language detection ──────────────────────────────────────────────────────

type Language = "typescript" | "python" | "rust" | "go" | null;

function detectLanguage(filePath: string): Language {
  const ext = extname(filePath).toLowerCase();
  switch (ext) {
    case ".ts":
    case ".tsx":
    case ".js":
    case ".jsx":
    case ".mjs":
    case ".cjs":
      return "typescript";
    case ".py":
      return "python";
    case ".rs":
      return "rust";
    case ".go":
      return "go";
    default:
      return null;
  }
}

// ── Raw import extraction (returns raw import specifiers) ───────────────────

function extractTSImports(content: string): string[] {
  const imports: string[] = [];
  for (const pattern of TS_IMPORT_PATTERNS) {
    const regex = new RegExp(pattern.source, pattern.flags);
    let match: RegExpExecArray | null;
    while ((match = regex.exec(content)) !== null) {
      imports.push(match[1]);
    }
  }
  return imports;
}

function extractPythonImports(content: string): string[] {
  const imports: string[] = [];
  for (const pattern of PY_IMPORT_PATTERNS) {
    const regex = new RegExp(pattern.source, pattern.flags);
    let match: RegExpExecArray | null;
    while ((match = regex.exec(content)) !== null) {
      imports.push(match[1]);
    }
  }
  return imports;
}

function extractRustImports(content: string): string[] {
  const imports: string[] = [];
  for (const pattern of RUST_IMPORT_PATTERNS) {
    const regex = new RegExp(pattern.source, pattern.flags);
    let match: RegExpExecArray | null;
    while ((match = regex.exec(content)) !== null) {
      imports.push(match[1]);
    }
  }
  return imports;
}

function extractGoImports(content: string): string[] {
  const imports: string[] = [];
  const regex = new RegExp(GO_IMPORT_PATTERN.source, GO_IMPORT_PATTERN.flags);
  let match: RegExpExecArray | null;
  while ((match = regex.exec(content)) !== null) {
    if (match[1]) {
      // Block import: import ( "pkg1" \n "pkg2" )
      const block = match[1];
      const lineRegex = /["']([^"']+)["']/g;
      let lineMatch: RegExpExecArray | null;
      while ((lineMatch = lineRegex.exec(block)) !== null) {
        imports.push(lineMatch[1]);
      }
    } else if (match[2]) {
      // Single import: import "pkg"
      imports.push(match[2]);
    }
  }
  return imports;
}

function extractRawImports(content: string, lang: Language): string[] {
  switch (lang) {
    case "typescript":
      return extractTSImports(content);
    case "python":
      return extractPythonImports(content);
    case "rust":
      return extractRustImports(content);
    case "go":
      return extractGoImports(content);
    default:
      return [];
  }
}

// ── Import resolution (raw specifier → actual file path) ────────────────────

function isRelativeImport(specifier: string, lang: Language): boolean {
  switch (lang) {
    case "typescript":
      return specifier.startsWith("./") || specifier.startsWith("../");
    case "python":
      return specifier.startsWith(".");
    case "rust":
      // crate:: paths and mod declarations are project-relative
      return true;
    case "go":
      // Go imports starting with ./ are relative; others are external
      return specifier.startsWith("./") || specifier.startsWith("../");
    default:
      return false;
  }
}

/**
 * Try to resolve a file path by checking various extensions.
 * Returns the resolved absolute path or null.
 */
function tryResolveFile(basePath: string, projectFiles: Set<string>): string | null {
  // Direct match
  if (projectFiles.has(basePath)) return basePath;

  // Try common extensions
  const extensions = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".rs", ".go"];
  for (const ext of extensions) {
    const withExt = basePath + ext;
    if (projectFiles.has(withExt)) return withExt;
  }

  // Try index files (for directory imports)
  const indexFiles = ["index.ts", "index.tsx", "index.js", "index.jsx", "index.mjs"];
  for (const indexFile of indexFiles) {
    const indexPath = join(basePath, indexFile);
    if (projectFiles.has(indexPath)) return indexPath;
  }

  return null;
}

function resolveTSImport(
  specifier: string,
  fromFile: string,
  projectFiles: Set<string>,
): string | null {
  if (!specifier.startsWith("./") && !specifier.startsWith("../")) return null;

  const fromDir = dirname(fromFile);
  let candidate = resolve(fromDir, specifier);

  // Strip .js/.jsx extension that TS commonly adds to import paths
  candidate = candidate.replace(/\.(js|jsx|mjs|cjs)$/, "");

  return tryResolveFile(candidate, projectFiles);
}

function resolvePythonImport(
  specifier: string,
  fromFile: string,
  rootDir: string,
  projectFiles: Set<string>,
): string | null {
  if (!specifier.startsWith(".")) return null;

  const fromDir = dirname(fromFile);

  // Count leading dots for relative level
  let dots = 0;
  while (dots < specifier.length && specifier[dots] === ".") dots++;

  // Navigate up (dots - 1) directories from fromDir
  let baseDir = fromDir;
  for (let i = 1; i < dots; i++) {
    baseDir = dirname(baseDir);
  }

  // The rest is the module path (dot-separated)
  const rest = specifier.slice(dots);
  if (!rest) return null;

  // Convert dot notation to path: .utils -> utils, .models.user -> models/user
  const parts = rest.split(".");
  const relPath = join(baseDir, ...parts);

  // Try direct file match
  const resolved = tryResolveFile(relPath, projectFiles);
  if (resolved) return resolved;

  // Try as package with __init__.py
  const initPath = join(relPath, "__init__.py");
  if (projectFiles.has(initPath)) return initPath;

  return null;
}

function resolveRustImport(
  specifier: string,
  rootDir: string,
  projectFiles: Set<string>,
): string | null {
  // crate::module::submodule → src/module/submodule.rs or src/module/submodule/mod.rs
  const parts = specifier.replace(/^crate::/, "").split("::");
  const srcDir = join(rootDir, "src");

  // Try as file
  const filePath = join(srcDir, ...parts) + ".rs";
  if (projectFiles.has(filePath)) return filePath;

  // Try as directory with mod.rs
  const modPath = join(srcDir, ...parts, "mod.rs");
  if (projectFiles.has(modPath)) return modPath;

  // For mod declarations, look in current src directory
  if (parts.length === 1) {
    const modFile = join(srcDir, parts[0] + ".rs");
    if (projectFiles.has(modFile)) return modFile;
    const modDir = join(srcDir, parts[0], "mod.rs");
    if (projectFiles.has(modDir)) return modDir;
  }

  return null;
}

function resolveImport(
  specifier: string,
  fromFile: string,
  rootDir: string,
  lang: Language,
  projectFiles: Set<string>,
): string | null {
  if (!isRelativeImport(specifier, lang)) return null;

  switch (lang) {
    case "typescript":
      return resolveTSImport(specifier, fromFile, projectFiles);
    case "python":
      return resolvePythonImport(specifier, fromFile, rootDir, projectFiles);
    case "rust":
      return resolveRustImport(specifier, rootDir, projectFiles);
    case "go":
      // Go relative imports are rare; handle basic ./file pattern
      if (specifier.startsWith("./") || specifier.startsWith("../")) {
        const fromDir = dirname(fromFile);
        const candidate = resolve(fromDir, specifier);
        return tryResolveFile(candidate, projectFiles);
      }
      return null;
    default:
      return null;
  }
}

// ── Public API ──────────────────────────────────────────────────────────────

/**
 * Build an import graph (adjacency list) for all supported source files under rootDir.
 * Keys are absolute file paths, values are arrays of absolute paths of imported files.
 */
export async function buildImportGraph(
  rootDir: string,
): Promise<Map<string, string[]>> {
  const absRoot = resolve(rootDir);
  const graph = new Map<string, string[]>();

  // Walk the directory to find all source files
  const entries = await walkDirectory({ rootDir: absRoot });
  const sourceFiles = entries.filter(
    (e) => !e.isDirectory && isSupportedFile(e.path),
  );

  // Build a set of all project file paths for resolution
  const projectFiles = new Set<string>(sourceFiles.map((e) => e.path));

  // Process each file
  for (const entry of sourceFiles) {
    const lang = detectLanguage(entry.path);
    if (!lang) continue;

    let content: string;
    try {
      content = await readFile(entry.path, "utf-8");
    } catch {
      continue;
    }

    const rawImports = extractRawImports(content, lang);
    const resolvedImports: string[] = [];

    for (const specifier of rawImports) {
      const resolved = resolveImport(
        specifier,
        entry.path,
        absRoot,
        lang,
        projectFiles,
      );
      if (resolved && resolved !== entry.path) {
        resolvedImports.push(resolved);
      }
    }

    // Deduplicate
    const unique = [...new Set(resolvedImports)];
    graph.set(entry.path, unique);
  }

  return graph;
}

/**
 * Find files imported by many others (hub files), sorted by import count descending.
 */
export function getHubFiles(
  graph: Map<string, string[]>,
): { path: string; importedBy: number }[] {
  const importCounts = new Map<string, number>();

  for (const [, imports] of graph) {
    for (const imported of imports) {
      importCounts.set(imported, (importCounts.get(imported) ?? 0) + 1);
    }
  }

  const hubs = [...importCounts.entries()]
    .map(([path, count]) => ({ path, importedBy: count }))
    .sort((a, b) => b.importedBy - a.importedBy);

  return hubs;
}

/**
 * Find leaf files — files that import others but are not imported by anything.
 */
export function getLeafFiles(graph: Map<string, string[]>): string[] {
  // Build set of all files that are imported by something
  const importedFiles = new Set<string>();
  for (const [, imports] of graph) {
    for (const imported of imports) {
      importedFiles.add(imported);
    }
  }

  // Leaf files: have outgoing imports but no incoming imports
  const leaves: string[] = [];
  for (const [file, imports] of graph) {
    if (imports.length > 0 && !importedFiles.has(file)) {
      leaves.push(file);
    }
  }

  return leaves;
}

/**
 * Find connected components (clusters) of tightly coupled files.
 * Uses union-find on the undirected version of the import graph.
 */
export function getClusters(graph: Map<string, string[]>): string[][] {
  // Collect all files that participate in at least one import relationship
  const allFiles = new Set<string>();
  for (const [file, imports] of graph) {
    if (imports.length > 0) {
      allFiles.add(file);
      for (const imp of imports) {
        allFiles.add(imp);
      }
    }
  }

  if (allFiles.size === 0) return [];

  // Union-Find
  const parent = new Map<string, string>();
  const rank = new Map<string, number>();

  for (const file of allFiles) {
    parent.set(file, file);
    rank.set(file, 0);
  }

  function find(x: string): string {
    let root = x;
    while (parent.get(root) !== root) {
      root = parent.get(root)!;
    }
    // Path compression
    let current = x;
    while (current !== root) {
      const next = parent.get(current)!;
      parent.set(current, root);
      current = next;
    }
    return root;
  }

  function union(a: string, b: string): void {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA === rootB) return;

    const rankA = rank.get(rootA) ?? 0;
    const rankB = rank.get(rootB) ?? 0;
    if (rankA < rankB) {
      parent.set(rootA, rootB);
    } else if (rankA > rankB) {
      parent.set(rootB, rootA);
    } else {
      parent.set(rootB, rootA);
      rank.set(rootA, rankA + 1);
    }
  }

  // Union all edges
  for (const [file, imports] of graph) {
    for (const imp of imports) {
      if (allFiles.has(file) && allFiles.has(imp)) {
        union(file, imp);
      }
    }
  }

  // Group by root
  const clusters = new Map<string, string[]>();
  for (const file of allFiles) {
    const root = find(file);
    const cluster = clusters.get(root) ?? [];
    cluster.push(file);
    clusters.set(root, cluster);
  }

  return [...clusters.values()].sort((a, b) => b.length - a.length);
}
