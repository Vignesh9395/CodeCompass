# CodeCompass Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Fork contextplus into codecompass — strip Ollama, replace embedding-based tools with keyword search + import graph navigation, zero external dependencies.

**Architecture:** Remove the Ollama embedding layer entirely. Replace 3 semantic tools with keyword-based search and import-graph navigation. Keep AST parsing (tree-sitter + regex), blast radius, shadow restore, feature hubs, static analysis unchanged. The calling agent handles all semantic reasoning.

**Tech Stack:** TypeScript, Node.js, MCP SDK, tree-sitter WASM, zod. No Ollama. No ml-matrix.

---

### Task 1: Delete Ollama-dependent files and dependencies

**Files:**
- Delete: `src/core/embeddings.ts`
- Delete: `src/core/embedding-tracker.ts`
- Delete: `src/core/clustering.ts`
- Delete: `src/tools/semantic-navigate.ts`
- Delete: `src/tools/semantic-search.ts`
- Delete: `src/tools/semantic-identifiers.ts`
- Delete: `test/main/embeddings.test.mjs`
- Delete: `test/main/embedding-tracker.test.mjs`
- Delete: `test/main/clustering.test.mjs`
- Delete: `test/main/semantic-navigate.test.mjs`
- Delete: `test/main/semantic-search.test.mjs`
- Delete: `test/main/semantic-identifiers.test.mjs`
- Delete: `test/demo/embeddings-proof.demo.mjs`
- Delete: `test/demo/clustering.demo.mjs`
- Modify: `package.json` — remove `ollama` and `ml-matrix` from dependencies

**Step 1: Delete source files**

```bash
rm src/core/embeddings.ts src/core/embedding-tracker.ts src/core/clustering.ts
rm src/tools/semantic-navigate.ts src/tools/semantic-search.ts src/tools/semantic-identifiers.ts
```

**Step 2: Delete test files**

```bash
rm test/main/embeddings.test.mjs test/main/embedding-tracker.test.mjs test/main/clustering.test.mjs
rm test/main/semantic-navigate.test.mjs test/main/semantic-search.test.mjs test/main/semantic-identifiers.test.mjs
rm test/demo/embeddings-proof.demo.mjs test/demo/clustering.demo.mjs
```

**Step 3: Remove dependencies from package.json**

Remove `"ollama": "^0.6.3"` and `"ml-matrix": "^6.12.1"` from `dependencies` in `package.json`.

**Step 4: Run npm install to update lockfile**

Run: `npm install`
Expected: clean install, no ollama or ml-matrix in node_modules

**Step 5: Verify build compiles (expect errors — that's OK)**

Run: `npm run build 2>&1 | head -20`
Expected: Errors in `src/index.ts` referencing deleted modules. This confirms we removed the right files and will fix index.ts in a later task.

**Step 6: Commit**

```bash
git add -A
git commit -m "chore: strip ollama and ml-matrix dependencies, delete embedding/clustering code"
```

---

### Task 2: Create `src/core/imports.ts` — import graph parser

**Files:**
- Create: `src/core/imports.ts`
- Test: `test/main/imports.test.mjs`

**Step 1: Write the failing test**

Create `test/main/imports.test.mjs`:

```javascript
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { writeFile, mkdir, rm } from "fs/promises";
import { join } from "path";

const FIXTURE_DIR = join(process.cwd(), "test", "_import_fixtures");

describe("imports", () => {
  before(async () => {
    await rm(FIXTURE_DIR, { recursive: true, force: true });
    await mkdir(join(FIXTURE_DIR, "core"), { recursive: true });
    await mkdir(join(FIXTURE_DIR, "tools"), { recursive: true });
  });

  describe("buildImportGraph", () => {
    it("parses TypeScript relative imports", async () => {
      await writeFile(join(FIXTURE_DIR, "core", "parser.ts"), "// H1\n// H2\nexport function parse() {}\n");
      await writeFile(join(FIXTURE_DIR, "tools", "search.ts"), '// H1\n// H2\nimport { parse } from "../core/parser.js";\n');
      const { buildImportGraph } = await import("../../build/core/imports.js");
      const graph = await buildImportGraph(FIXTURE_DIR);
      const deps = graph.get("tools/search.ts");
      assert.ok(deps);
      assert.ok(deps.includes("core/parser.ts"));
    });

    it("parses Python imports", async () => {
      await writeFile(join(FIXTURE_DIR, "core", "utils.py"), "# H1\n# H2\ndef helper(): pass\n");
      await writeFile(join(FIXTURE_DIR, "tools", "main.py"), "# H1\n# H2\nfrom core.utils import helper\n");
      const { buildImportGraph } = await import("../../build/core/imports.js");
      const graph = await buildImportGraph(FIXTURE_DIR);
      const deps = graph.get("tools/main.py");
      assert.ok(deps);
      assert.ok(deps.includes("core/utils.py"));
    });

    it("ignores external packages", async () => {
      await writeFile(join(FIXTURE_DIR, "core", "app.ts"), '// H1\n// H2\nimport { z } from "zod";\nimport { parse } from "./parser.js";\n');
      const { buildImportGraph } = await import("../../build/core/imports.js");
      const graph = await buildImportGraph(FIXTURE_DIR);
      const deps = graph.get("core/app.ts") || [];
      assert.ok(!deps.some(d => d.includes("zod")));
    });

    it("returns empty map for project with no imports", async () => {
      const emptyDir = join(FIXTURE_DIR, "empty");
      await mkdir(emptyDir, { recursive: true });
      await writeFile(join(emptyDir, "standalone.ts"), "// H1\n// H2\nconst x = 1;\n");
      const { buildImportGraph } = await import("../../build/core/imports.js");
      const graph = await buildImportGraph(emptyDir);
      const deps = graph.get("standalone.ts") || [];
      assert.equal(deps.length, 0);
    });
  });

  describe("getHubFiles", () => {
    it("identifies most-imported files", async () => {
      const { buildImportGraph, getHubFiles } = await import("../../build/core/imports.js");
      const graph = await buildImportGraph(FIXTURE_DIR);
      const hubs = getHubFiles(graph);
      assert.ok(Array.isArray(hubs));
    });
  });

  describe("getLeafFiles", () => {
    it("identifies files nothing imports", async () => {
      const { buildImportGraph, getLeafFiles } = await import("../../build/core/imports.js");
      const graph = await buildImportGraph(FIXTURE_DIR);
      const leaves = getLeafFiles(graph);
      assert.ok(Array.isArray(leaves));
    });
  });

  after(async () => {
    await rm(FIXTURE_DIR, { recursive: true, force: true });
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm run build && node --test test/main/imports.test.mjs`
Expected: FAIL — module `../../build/core/imports.js` not found

**Step 3: Write the implementation**

Create `src/core/imports.ts`:

```typescript
// Multi-language import graph builder with regex-based extraction
// FEATURE: Dependency topology for TS/JS, Python, Rust, Go projects

import { readFile } from "fs/promises";
import { dirname, extname, resolve, relative } from "path";
import { walkDirectory } from "./walker.js";
import { isSupportedFile } from "./parser.js";

export interface ImportGraphInsights {
  hubs: { path: string; importedBy: number }[];
  leaves: string[];
  clusters: string[][];
}

const TS_IMPORT_PATTERNS = [
  /import\s+(?:(?:type\s+)?(?:\{[^}]*\}|[\w*]+(?:\s*,\s*\{[^}]*\})?)\s+from\s+)?["']([^"']+)["']/g,
  /require\s*\(\s*["']([^"']+)["']\s*\)/g,
];

const PY_IMPORT_PATTERNS = [
  /^from\s+([\w.]+)\s+import/gm,
  /^import\s+([\w.]+)/gm,
];

const RS_IMPORT_PATTERNS = [
  /^use\s+(crate::[\w:]+)/gm,
  /^mod\s+(\w+)/gm,
];

const GO_IMPORT_PATTERNS = [
  /import\s+"([^"]+)"/g,
  /import\s+\(\s*([^)]+)\)/gs,
];

function isRelativeImport(specifier: string, ext: string): boolean {
  if ([".ts", ".tsx", ".js", ".jsx", ".mjs"].includes(ext)) {
    return specifier.startsWith("./") || specifier.startsWith("../");
  }
  if (ext === ".py") return !specifier.startsWith("__");
  if (ext === ".rs") return specifier.startsWith("crate::");
  return false;
}

function resolveImportPath(
  specifier: string,
  importerPath: string,
  ext: string,
  allFiles: Set<string>,
): string | null {
  if ([".ts", ".tsx", ".js", ".jsx", ".mjs"].includes(ext)) {
    const dir = dirname(importerPath);
    let resolved = resolve("/", dir, specifier).slice(1);

    const candidates = [
      resolved,
      resolved.replace(/\.js$/, ".ts"),
      resolved.replace(/\.js$/, ".tsx"),
      resolved + ".ts",
      resolved + ".tsx",
      resolved + ".js",
      resolved + "/index.ts",
      resolved + "/index.js",
    ];

    for (const candidate of candidates) {
      if (allFiles.has(candidate)) return candidate;
    }
    return null;
  }

  if (ext === ".py") {
    const asPath = specifier.replace(/\./g, "/");
    const candidates = [asPath + ".py", asPath + "/__init__.py"];
    for (const candidate of candidates) {
      if (allFiles.has(candidate)) return candidate;
    }
    return null;
  }

  if (ext === ".rs") {
    const modulePath = specifier.replace(/^crate::/, "src/").replace(/::/g, "/");
    const candidates = [modulePath + ".rs", modulePath + "/mod.rs"];
    for (const candidate of candidates) {
      if (allFiles.has(candidate)) return candidate;
    }
    return null;
  }

  return null;
}

function extractImports(content: string, ext: string): string[] {
  const specifiers: string[] = [];

  let patterns: RegExp[];
  if ([".ts", ".tsx", ".js", ".jsx", ".mjs"].includes(ext)) {
    patterns = TS_IMPORT_PATTERNS;
  } else if (ext === ".py") {
    patterns = PY_IMPORT_PATTERNS;
  } else if (ext === ".rs") {
    patterns = RS_IMPORT_PATTERNS;
  } else if (ext === ".go") {
    patterns = GO_IMPORT_PATTERNS;
  } else {
    return specifiers;
  }

  for (const pattern of patterns) {
    const regex = new RegExp(pattern.source, pattern.flags);
    let match;
    while ((match = regex.exec(content)) !== null) {
      if (match[1]) {
        if (ext === ".go" && pattern.flags.includes("s")) {
          const imports = match[1].split("\n").map(l => l.trim().replace(/^"|"$/g, "")).filter(Boolean);
          specifiers.push(...imports);
        } else {
          specifiers.push(match[1]);
        }
      }
    }
  }

  return specifiers;
}

export async function buildImportGraph(rootDir: string): Promise<Map<string, string[]>> {
  const entries = await walkDirectory({ rootDir, depthLimit: 0 });
  const files = entries.filter(e => !e.isDirectory);
  const allFilePaths = new Set(files.map(f => f.relativePath));
  const graph = new Map<string, string[]>();

  for (const file of files) {
    const ext = extname(file.path).toLowerCase();
    if (!isSupportedFile(file.path)) continue;

    try {
      const content = await readFile(file.path, "utf-8");
      const specifiers = extractImports(content, ext);
      const resolved: string[] = [];

      for (const specifier of specifiers) {
        if (!isRelativeImport(specifier, ext)) continue;
        const target = resolveImportPath(specifier, file.relativePath, ext, allFilePaths);
        if (target && target !== file.relativePath) {
          resolved.push(target);
        }
      }

      if (resolved.length > 0) {
        graph.set(file.relativePath, [...new Set(resolved)]);
      }
    } catch {
    }
  }

  return graph;
}

export function getHubFiles(graph: Map<string, string[]>): { path: string; importedBy: number }[] {
  const importCount = new Map<string, number>();

  for (const deps of graph.values()) {
    for (const dep of deps) {
      importCount.set(dep, (importCount.get(dep) ?? 0) + 1);
    }
  }

  return Array.from(importCount.entries())
    .map(([path, importedBy]) => ({ path, importedBy }))
    .sort((a, b) => b.importedBy - a.importedBy);
}

export function getLeafFiles(graph: Map<string, string[]>): string[] {
  const allImported = new Set<string>();
  for (const deps of graph.values()) {
    for (const dep of deps) allImported.add(dep);
  }

  const allFiles = new Set<string>();
  for (const [file, deps] of graph) {
    allFiles.add(file);
    for (const dep of deps) allFiles.add(dep);
  }

  return Array.from(allFiles).filter(f => !allImported.has(f)).sort();
}

export function getClusters(graph: Map<string, string[]>): string[][] {
  const allFiles = new Set<string>();
  for (const [file, deps] of graph) {
    allFiles.add(file);
    for (const dep of deps) allFiles.add(dep);
  }

  const reverseGraph = new Map<string, Set<string>>();
  for (const [file, deps] of graph) {
    for (const dep of deps) {
      if (!reverseGraph.has(dep)) reverseGraph.set(dep, new Set());
      reverseGraph.get(dep)!.add(file);
    }
  }

  const visited = new Set<string>();
  const clusters: string[][] = [];

  for (const file of allFiles) {
    if (visited.has(file)) continue;
    const cluster: string[] = [];
    const queue = [file];

    while (queue.length > 0) {
      const current = queue.pop()!;
      if (visited.has(current)) continue;
      visited.add(current);
      cluster.push(current);

      for (const dep of graph.get(current) ?? []) {
        if (!visited.has(dep)) queue.push(dep);
      }
      for (const importer of reverseGraph.get(current) ?? []) {
        if (!visited.has(importer)) queue.push(importer);
      }
    }

    if (cluster.length > 1) {
      clusters.push(cluster.sort());
    }
  }

  return clusters.sort((a, b) => b.length - a.length);
}
```

**Step 4: Build and run tests**

Run: `npm run build && node --test test/main/imports.test.mjs`
Expected: All tests PASS

**Step 5: Commit**

```bash
git add src/core/imports.ts test/main/imports.test.mjs
git commit -m "feat: add import graph parser with multi-language support"
```

---

### Task 3: Create `src/tools/search-codebase.ts`

**Files:**
- Create: `src/tools/search-codebase.ts`
- Test: `test/main/search-codebase.test.mjs`

**Step 1: Write the failing test**

Create `test/main/search-codebase.test.mjs`:

```javascript
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { writeFile, mkdir, rm } from "fs/promises";
import { join } from "path";

const FIXTURE_DIR = join(process.cwd(), "test", "_search_fixtures");

describe("search-codebase", () => {
  before(async () => {
    await rm(FIXTURE_DIR, { recursive: true, force: true });
    await mkdir(join(FIXTURE_DIR, "core"), { recursive: true });
    await mkdir(join(FIXTURE_DIR, "tools"), { recursive: true });

    await writeFile(join(FIXTURE_DIR, "core", "parser.ts"),
      "// Multi-language symbol extraction engine\n// FEATURE: AST parsing\n\nexport function analyzeFile(path: string) {\n  return path;\n}\n\nexport function formatSymbol(sym: any) {\n  return sym;\n}\n");
    await writeFile(join(FIXTURE_DIR, "core", "walker.ts"),
      "// Gitignore-aware recursive directory walker\n// FEATURE: File traversal\n\nexport function walkDirectory(opts: any) {\n  return [];\n}\n");
    await writeFile(join(FIXTURE_DIR, "tools", "blast.ts"),
      "// Dependency graph analyzer for symbol usage tracing\n// FEATURE: Blast radius\n\nexport function getBlastRadius(opts: any) {\n  return '';\n}\n");
  });

  describe("searchCodebase - keyword mode", () => {
    it("finds files matching query terms", async () => {
      const { searchCodebase } = await import("../../build/tools/search-codebase.js");
      const result = await searchCodebase({ rootDir: FIXTURE_DIR, query: "parser symbol" });
      assert.ok(result.includes("parser.ts"));
    });

    it("matches camelCase split terms", async () => {
      const { searchCodebase } = await import("../../build/tools/search-codebase.js");
      const result = await searchCodebase({ rootDir: FIXTURE_DIR, query: "analyzeFile" });
      assert.ok(result.includes("parser.ts"));
    });

    it("returns no results for unrelated query", async () => {
      const { searchCodebase } = await import("../../build/tools/search-codebase.js");
      const result = await searchCodebase({ rootDir: FIXTURE_DIR, query: "authentication JWT login" });
      assert.ok(result.includes("No matching") || result.includes("0 matches"));
    });

    it("respects top_k parameter", async () => {
      const { searchCodebase } = await import("../../build/tools/search-codebase.js");
      const result = await searchCodebase({ rootDir: FIXTURE_DIR, query: "function", topK: 1 });
      const matchCount = (result.match(/^\d+\./gm) || []).length;
      assert.ok(matchCount <= 1);
    });
  });

  describe("searchCodebase - index mode", () => {
    it("returns all files when no query", async () => {
      const { searchCodebase } = await import("../../build/tools/search-codebase.js");
      const result = await searchCodebase({ rootDir: FIXTURE_DIR, index: true });
      assert.ok(result.includes("parser.ts"));
      assert.ok(result.includes("walker.ts"));
      assert.ok(result.includes("blast.ts"));
    });

    it("includes file headers in index", async () => {
      const { searchCodebase } = await import("../../build/tools/search-codebase.js");
      const result = await searchCodebase({ rootDir: FIXTURE_DIR, index: true });
      assert.ok(result.includes("Multi-language symbol extraction"));
    });

    it("includes symbol names in index", async () => {
      const { searchCodebase } = await import("../../build/tools/search-codebase.js");
      const result = await searchCodebase({ rootDir: FIXTURE_DIR, index: true });
      assert.ok(result.includes("analyzeFile") || result.includes("formatSymbol"));
    });
  });

  after(async () => {
    await rm(FIXTURE_DIR, { recursive: true, force: true });
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm run build && node --test test/main/search-codebase.test.mjs`
Expected: FAIL — module not found

**Step 3: Write the implementation**

Create `src/tools/search-codebase.ts`:

```typescript
// Keyword search and file index over project headers and symbols
// FEATURE: Two-mode search — keyword matching or full project index for agent scanning

import { walkDirectory, groupByDirectory } from "../core/walker.js";
import { analyzeFile, flattenSymbols, isSupportedFile } from "../core/parser.js";
import { readFile } from "fs/promises";
import { extname, resolve } from "path";

export interface SearchCodebaseOptions {
  rootDir: string;
  query?: string;
  index?: boolean;
  maxTokens?: number;
  topK?: number;
}

interface FileDoc {
  relativePath: string;
  header: string;
  symbols: string[];
  signatures: string[];
}

const CHARS_PER_TOKEN = 4;
const TEXT_EXTENSIONS = new Set([".md", ".txt", ".json", ".yaml", ".yml", ".toml"]);

function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

function splitTerms(text: string): string[] {
  return text
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter(t => t.length > 1);
}

function computeScore(queryTerms: Set<string>, doc: FileDoc): number {
  if (queryTerms.size === 0) return 0;

  const headerTerms = new Set(splitTerms(doc.header));
  const symbolTerms = new Set(splitTerms(doc.symbols.join(" ")));
  const pathTerms = new Set(splitTerms(doc.relativePath));

  let headerHits = 0;
  let symbolHits = 0;
  let pathHits = 0;

  for (const term of queryTerms) {
    if (headerTerms.has(term)) headerHits++;
    if (symbolTerms.has(term)) symbolHits++;
    if (pathTerms.has(term)) pathHits++;
  }

  const headerScore = headerHits / queryTerms.size;
  const symbolScore = symbolHits / queryTerms.size;
  const pathScore = pathHits / queryTerms.size;

  return symbolScore * 0.5 + headerScore * 0.35 + pathScore * 0.15;
}

function getMatchedSymbols(symbols: string[], queryTerms: Set<string>): string[] {
  return symbols.filter(sym => splitTerms(sym).some(t => queryTerms.has(t)));
}

async function buildFileDocs(rootDir: string): Promise<FileDoc[]> {
  const entries = await walkDirectory({ rootDir, depthLimit: 0 });
  const files = entries.filter(e => !e.isDirectory);
  const docs: FileDoc[] = [];

  for (const file of files) {
    if (isSupportedFile(file.path)) {
      try {
        const analysis = await analyzeFile(file.path);
        const flat = flattenSymbols(analysis.symbols);
        docs.push({
          relativePath: file.relativePath,
          header: analysis.header,
          symbols: flat.map(s => s.name),
          signatures: flat.slice(0, 3).map(s => s.name),
        });
      } catch {
      }
    } else if (TEXT_EXTENSIONS.has(extname(file.path).toLowerCase())) {
      try {
        const content = await readFile(file.path, "utf-8");
        const lines = content.split("\n");
        const header = lines.slice(0, 2).map(l => l.trim()).filter(Boolean).join(" | ");
        docs.push({ relativePath: file.relativePath, header, symbols: [], signatures: [] });
      } catch {
      }
    }
  }

  return docs;
}

function renderIndex(docs: FileDoc[], maxTokens: number): string {
  const lines: string[] = [`File Index: ${docs.length} files\n`];

  const grouped = new Map<string, FileDoc[]>();
  for (const doc of docs) {
    const dir = doc.relativePath.includes("/")
      ? doc.relativePath.substring(0, doc.relativePath.lastIndexOf("/"))
      : ".";
    if (!grouped.has(dir)) grouped.set(dir, []);
    grouped.get(dir)!.push(doc);
  }

  for (const [dir, files] of [...grouped.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    lines.push(`${dir}/`);
    for (const doc of files) {
      const name = doc.relativePath.split("/").pop()!;
      const symbols = doc.signatures.length > 0 ? ` | ${doc.signatures.join(", ")}` : "";
      lines.push(`  ${name} | ${doc.header}${symbols}`);
    }
    lines.push("");
  }

  let result = lines.join("\n");
  if (estimateTokens(result) > maxTokens) {
    const shortLines: string[] = [`File Index: ${docs.length} files (condensed)\n`];
    for (const doc of docs) {
      shortLines.push(`${doc.relativePath} | ${doc.header}`);
    }
    result = shortLines.join("\n");
  }

  return result;
}

function renderKeywordResults(docs: FileDoc[], query: string, topK: number): string {
  const queryTerms = new Set(splitTerms(query));
  if (queryTerms.size === 0) return "No valid search terms in query.";

  const scored = docs
    .map(doc => ({ doc, score: computeScore(queryTerms, doc) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  if (scored.length === 0) return `No matching files found for: "${query}"`;

  const lines: string[] = [`${scored.length} matches for: "${query}"\n`];

  for (let i = 0; i < scored.length; i++) {
    const { doc, score } = scored[i];
    const matched = getMatchedSymbols(doc.symbols, queryTerms);
    lines.push(`${i + 1}. ${doc.relativePath} (${Math.round(score * 100)}%)`);
    lines.push(`   Header: ${doc.header}`);
    if (matched.length > 0) lines.push(`   Matched symbols: ${matched.join(", ")}`);
    lines.push("");
  }

  return lines.join("\n");
}

export async function searchCodebase(options: SearchCodebaseOptions): Promise<string> {
  const maxTokens = options.maxTokens ?? 15000;
  const topK = options.topK ?? 10;
  const docs = await buildFileDocs(options.rootDir);

  if (docs.length === 0) return "No supported files found in the project.";

  if (options.index || !options.query) {
    return renderIndex(docs, maxTokens);
  }

  return renderKeywordResults(docs, options.query, topK);
}
```

**Step 4: Build and run tests**

Run: `npm run build && node --test test/main/search-codebase.test.mjs`
Expected: All tests PASS

**Step 5: Commit**

```bash
git add src/tools/search-codebase.ts test/main/search-codebase.test.mjs
git commit -m "feat: add keyword search and file index tool (replaces semantic_code_search)"
```

---

### Task 4: Create `src/tools/search-identifiers.ts`

**Files:**
- Create: `src/tools/search-identifiers.ts`
- Test: `test/main/search-identifiers.test.mjs`

**Step 1: Write the failing test**

Create `test/main/search-identifiers.test.mjs`:

```javascript
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { writeFile, mkdir, rm } from "fs/promises";
import { join } from "path";

const FIXTURE_DIR = join(process.cwd(), "test", "_ident_fixtures");

describe("search-identifiers", () => {
  before(async () => {
    await rm(FIXTURE_DIR, { recursive: true, force: true });
    await mkdir(FIXTURE_DIR, { recursive: true });

    await writeFile(join(FIXTURE_DIR, "math.ts"),
      "// Math utility functions for scoring\n// FEATURE: Scoring engine\n\nexport function computeScore(a: number, b: number): number {\n  return a + b;\n}\n\nexport function normalizeWeight(value: number): number {\n  return Math.max(0, value);\n}\n");
    await writeFile(join(FIXTURE_DIR, "app.ts"),
      "// Main application entry point\n// FEATURE: App bootstrap\n\nimport { computeScore } from './math';\nconst result = computeScore(1, 2);\nconsole.log(result);\n");
  });

  describe("searchIdentifiers", () => {
    it("finds identifiers matching query", async () => {
      const { searchIdentifiers } = await import("../../build/tools/search-identifiers.js");
      const result = await searchIdentifiers({ rootDir: FIXTURE_DIR, query: "compute score" });
      assert.ok(result.includes("computeScore"));
    });

    it("shows call sites for matched identifiers", async () => {
      const { searchIdentifiers } = await import("../../build/tools/search-identifiers.js");
      const result = await searchIdentifiers({ rootDir: FIXTURE_DIR, query: "computeScore" });
      assert.ok(result.includes("app.ts"));
    });

    it("respects include_kinds filter", async () => {
      const { searchIdentifiers } = await import("../../build/tools/search-identifiers.js");
      const result = await searchIdentifiers({
        rootDir: FIXTURE_DIR,
        query: "compute",
        includeKinds: ["function"],
      });
      assert.ok(result.includes("computeScore"));
    });

    it("respects top_k parameter", async () => {
      const { searchIdentifiers } = await import("../../build/tools/search-identifiers.js");
      const result = await searchIdentifiers({ rootDir: FIXTURE_DIR, query: "function", topK: 1 });
      const matchCount = (result.match(/^\d+\./gm) || []).length;
      assert.ok(matchCount <= 1);
    });

    it("returns message when no identifiers found", async () => {
      const emptyDir = join(FIXTURE_DIR, "empty");
      await mkdir(emptyDir, { recursive: true });
      await writeFile(join(emptyDir, "blank.ts"), "// H1\n// H2\nconst x = 1;\n");
      const { searchIdentifiers } = await import("../../build/tools/search-identifiers.js");
      const result = await searchIdentifiers({ rootDir: FIXTURE_DIR, query: "xyzNonExistent" });
      assert.ok(result.includes("No") || result.includes("no"));
    });
  });

  after(async () => {
    await rm(FIXTURE_DIR, { recursive: true, force: true });
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm run build && node --test test/main/search-identifiers.test.mjs`
Expected: FAIL — module not found

**Step 3: Write the implementation**

Create `src/tools/search-identifiers.ts`:

```typescript
// Keyword-based identifier search with regex call-site tracing
// FEATURE: Symbol search over definitions and usages without embeddings

import { readFile } from "fs/promises";
import { walkDirectory } from "../core/walker.js";
import { analyzeFile, flattenSymbols, isSupportedFile } from "../core/parser.js";

export interface SearchIdentifiersOptions {
  rootDir: string;
  query: string;
  topK?: number;
  topCallsPerIdentifier?: number;
  includeKinds?: string[];
}

interface IdentifierDoc {
  path: string;
  name: string;
  kind: string;
  line: number;
  endLine: number;
  signature: string;
  parentName?: string;
}

interface CallSite {
  file: string;
  line: number;
  context: string;
}

function splitTerms(text: string): string[] {
  return text
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter(t => t.length > 1);
}

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isDefinitionLine(line: string, symbolName: string): boolean {
  const escaped = escapeRegex(symbolName);
  const patterns = [
    new RegExp(`(?:function|class|enum|interface|struct|type|trait|fn|def|func)\\s+${escaped}`),
    new RegExp(`(?:const|let|var|pub|export)\\s+(?:async\\s+)?(?:function\\s+)?${escaped}`),
  ];
  return patterns.some(p => p.test(line));
}

function scoreIdentifier(queryTerms: Set<string>, doc: IdentifierDoc): number {
  if (queryTerms.size === 0) return 0;
  const nameTerms = new Set(splitTerms(doc.name));
  const sigTerms = new Set(splitTerms(doc.signature));
  const pathTerms = new Set(splitTerms(doc.path));

  let nameHits = 0;
  let sigHits = 0;
  let pathHits = 0;

  for (const term of queryTerms) {
    if (nameTerms.has(term)) nameHits++;
    if (sigTerms.has(term)) sigHits++;
    if (pathTerms.has(term)) pathHits++;
  }

  return (nameHits / queryTerms.size) * 0.6 + (sigHits / queryTerms.size) * 0.3 + (pathHits / queryTerms.size) * 0.1;
}

function findCallSites(
  symbolName: string,
  symbolPath: string,
  symbolLine: number,
  fileLines: Map<string, string[]>,
  limit: number,
): CallSite[] {
  const callPattern = new RegExp(`\\b${escapeRegex(symbolName)}\\b`);
  const sites: CallSite[] = [];

  for (const [file, lines] of fileLines) {
    for (let i = 0; i < lines.length; i++) {
      if (!callPattern.test(lines[i])) continue;
      if (file === symbolPath && i + 1 === symbolLine) continue;
      if (isDefinitionLine(lines[i], symbolName)) continue;
      sites.push({ file, line: i + 1, context: lines[i].trim().slice(0, 200) });
      if (sites.length >= limit) return sites;
    }
  }

  return sites;
}

function formatLineRange(line: number, endLine: number): string {
  return endLine > line ? `L${line}-L${endLine}` : `L${line}`;
}

export async function searchIdentifiers(options: SearchIdentifiersOptions): Promise<string> {
  const topK = Math.max(1, Math.floor(options.topK ?? 5));
  const topCalls = Math.max(1, Math.floor(options.topCallsPerIdentifier ?? 10));
  const includeKinds = options.includeKinds
    ? new Set(options.includeKinds.map(k => k.toLowerCase()))
    : null;

  const entries = await walkDirectory({ rootDir: options.rootDir, depthLimit: 0 });
  const files = entries.filter(e => !e.isDirectory && isSupportedFile(e.path));

  const docs: IdentifierDoc[] = [];
  const fileLines = new Map<string, string[]>();

  for (const file of files) {
    try {
      const content = await readFile(file.path, "utf-8");
      fileLines.set(file.relativePath, content.split("\n"));
      const analysis = await analyzeFile(file.path);
      const flat = flattenSymbols(analysis.symbols);
      for (const sym of flat) {
        docs.push({
          path: file.relativePath,
          name: sym.name,
          kind: sym.kind,
          line: sym.line,
          endLine: sym.endLine,
          signature: sym.signature,
          parentName: sym.parentName,
        });
      }
    } catch {
    }
  }

  if (docs.length === 0) return "No supported identifiers found.";

  const queryTerms = new Set(splitTerms(options.query));
  if (queryTerms.size === 0) return "No valid search terms in query.";

  const scored = docs
    .filter(doc => !includeKinds || includeKinds.has(doc.kind.toLowerCase()))
    .map(doc => ({ doc, score: scoreIdentifier(queryTerms, doc) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  if (scored.length === 0) return `No identifiers matched: "${options.query}"`;

  const lines: string[] = [`${scored.length} identifier matches for: "${options.query}"\n`];

  for (let i = 0; i < scored.length; i++) {
    const { doc, score } = scored[i];
    const range = formatLineRange(doc.line, doc.endLine);
    lines.push(`${i + 1}. ${doc.kind} ${doc.name} — ${doc.path} (${range})`);
    lines.push(`   Score: ${Math.round(score * 100)}%`);
    lines.push(`   Signature: ${doc.signature}`);
    if (doc.parentName) lines.push(`   Parent: ${doc.parentName}`);

    const calls = findCallSites(doc.name, doc.path, doc.line, fileLines, topCalls);
    if (calls.length === 0) {
      lines.push("   Calls: none found");
    } else {
      lines.push(`   Calls (${calls.length}):`);
      for (let j = 0; j < calls.length; j++) {
        lines.push(`     ${j + 1}. ${calls[j].file}:L${calls[j].line} ${calls[j].context}`);
      }
    }
    lines.push("");
  }

  return lines.join("\n");
}
```

**Step 4: Build and run tests**

Run: `npm run build && node --test test/main/search-identifiers.test.mjs`
Expected: All tests PASS

**Step 5: Commit**

```bash
git add src/tools/search-identifiers.ts test/main/search-identifiers.test.mjs
git commit -m "feat: add keyword identifier search with call-site tracing (replaces semantic_identifier_search)"
```

---

### Task 5: Create `src/tools/codebase-overview.ts`

**Files:**
- Create: `src/tools/codebase-overview.ts`
- Test: `test/main/codebase-overview.test.mjs`

**Step 1: Write the failing test**

Create `test/main/codebase-overview.test.mjs`:

```javascript
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { writeFile, mkdir, rm } from "fs/promises";
import { join } from "path";

const FIXTURE_DIR = join(process.cwd(), "test", "_overview_fixtures");

describe("codebase-overview", () => {
  before(async () => {
    await rm(FIXTURE_DIR, { recursive: true, force: true });
    await mkdir(join(FIXTURE_DIR, "core"), { recursive: true });
    await mkdir(join(FIXTURE_DIR, "tools"), { recursive: true });

    await writeFile(join(FIXTURE_DIR, "core", "parser.ts"),
      '// Multi-language symbol extraction engine\n// FEATURE: AST parsing\n\nexport function analyzeFile(path: string) { return path; }\n');
    await writeFile(join(FIXTURE_DIR, "core", "walker.ts"),
      '// Gitignore-aware recursive directory walker\n// FEATURE: File traversal\n\nexport function walkDirectory(opts: any) { return []; }\n');
    await writeFile(join(FIXTURE_DIR, "tools", "search.ts"),
      '// Keyword search over project files\n// FEATURE: Search tool\n\nimport { analyzeFile } from "../core/parser.js";\nimport { walkDirectory } from "../core/walker.js";\n\nexport function search() {}\n');
    await writeFile(join(FIXTURE_DIR, "tools", "blast.ts"),
      '// Blast radius analyzer\n// FEATURE: Impact analysis\n\nimport { walkDirectory } from "../core/walker.js";\n\nexport function blast() {}\n');
  });

  describe("getCodebaseOverview", () => {
    it("includes directory-grouped file listing", async () => {
      const { getCodebaseOverview } = await import("../../build/tools/codebase-overview.js");
      const result = await getCodebaseOverview({ rootDir: FIXTURE_DIR });
      assert.ok(result.includes("core/"));
      assert.ok(result.includes("tools/"));
      assert.ok(result.includes("parser.ts"));
    });

    it("includes file headers", async () => {
      const { getCodebaseOverview } = await import("../../build/tools/codebase-overview.js");
      const result = await getCodebaseOverview({ rootDir: FIXTURE_DIR });
      assert.ok(result.includes("Multi-language symbol extraction"));
    });

    it("includes import graph when show_imports is true", async () => {
      const { getCodebaseOverview } = await import("../../build/tools/codebase-overview.js");
      const result = await getCodebaseOverview({ rootDir: FIXTURE_DIR, showImports: true });
      assert.ok(result.includes("Import Graph") || result.includes("import") || result.includes("→"));
    });

    it("identifies hub files in insights", async () => {
      const { getCodebaseOverview } = await import("../../build/tools/codebase-overview.js");
      const result = await getCodebaseOverview({ rootDir: FIXTURE_DIR, showInsights: true });
      assert.ok(result.includes("walker.ts") || result.includes("parser.ts"));
      assert.ok(result.includes("Hub") || result.includes("hub") || result.includes("imported"));
    });

    it("identifies leaf files in insights", async () => {
      const { getCodebaseOverview } = await import("../../build/tools/codebase-overview.js");
      const result = await getCodebaseOverview({ rootDir: FIXTURE_DIR, showInsights: true });
      assert.ok(result.includes("Leaf") || result.includes("leaf") || result.includes("entry"));
    });

    it("respects target_path to scope subdirectory", async () => {
      const { getCodebaseOverview } = await import("../../build/tools/codebase-overview.js");
      const result = await getCodebaseOverview({ rootDir: FIXTURE_DIR, targetPath: "core" });
      assert.ok(result.includes("parser.ts"));
      assert.ok(!result.includes("blast.ts"));
    });
  });

  after(async () => {
    await rm(FIXTURE_DIR, { recursive: true, force: true });
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npm run build && node --test test/main/codebase-overview.test.mjs`
Expected: FAIL — module not found

**Step 3: Write the implementation**

Create `src/tools/codebase-overview.ts`:

```typescript
// Directory-grouped file index with import graph and dependency insights
// FEATURE: Codebase navigator showing structure, connections, and topology

import { walkDirectory } from "../core/walker.js";
import { analyzeFile, flattenSymbols, isSupportedFile } from "../core/parser.js";
import { buildImportGraph, getHubFiles, getLeafFiles, getClusters } from "../core/imports.js";

export interface CodebaseOverviewOptions {
  rootDir: string;
  targetPath?: string;
  maxTokens?: number;
  showImports?: boolean;
  showInsights?: boolean;
}

interface FileSummary {
  relativePath: string;
  header: string;
  topSymbols: string[];
}

const CHARS_PER_TOKEN = 4;

function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

async function buildFileSummaries(rootDir: string, targetPath?: string): Promise<FileSummary[]> {
  const entries = await walkDirectory({ rootDir, targetPath, depthLimit: 0 });
  const files = entries.filter(e => !e.isDirectory && isSupportedFile(e.path));
  const summaries: FileSummary[] = [];

  for (const file of files) {
    try {
      const analysis = await analyzeFile(file.path);
      const flat = flattenSymbols(analysis.symbols);
      summaries.push({
        relativePath: file.relativePath,
        header: analysis.header,
        topSymbols: flat.slice(0, 3).map(s => s.name),
      });
    } catch {
    }
  }

  return summaries;
}

function renderFileIndex(summaries: FileSummary[]): string {
  const grouped = new Map<string, FileSummary[]>();
  for (const s of summaries) {
    const dir = s.relativePath.includes("/")
      ? s.relativePath.substring(0, s.relativePath.lastIndexOf("/"))
      : ".";
    if (!grouped.has(dir)) grouped.set(dir, []);
    grouped.get(dir)!.push(s);
  }

  const lines: string[] = [];
  for (const [dir, files] of [...grouped.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    lines.push(`${dir}/`);
    for (const f of files) {
      const name = f.relativePath.split("/").pop()!;
      const symbols = f.topSymbols.length > 0 ? ` | ${f.topSymbols.join(", ")}` : "";
      lines.push(`  ${name} | ${f.header}${symbols}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

function renderImportGraph(graph: Map<string, string[]>): string {
  if (graph.size === 0) return "";

  const lines: string[] = ["Import Graph:"];
  for (const [file, deps] of [...graph.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    lines.push(`  ${file} → ${deps.join(", ")}`);
  }
  lines.push("");
  return lines.join("\n");
}

function renderInsights(graph: Map<string, string[]>): string {
  const lines: string[] = ["Insights:"];

  const hubs = getHubFiles(graph);
  if (hubs.length > 0) {
    const topHubs = hubs.slice(0, 5);
    lines.push(`  Hub files (most imported): ${topHubs.map(h => `${h.path} (${h.importedBy})`).join(", ")}`);
  }

  const leaves = getLeafFiles(graph);
  if (leaves.length > 0) {
    lines.push(`  Leaf files (entry points): ${leaves.slice(0, 10).join(", ")}`);
  }

  const clusters = getClusters(graph);
  if (clusters.length > 0) {
    lines.push("  Connected clusters:");
    for (const cluster of clusters.slice(0, 5)) {
      lines.push(`    [${cluster.join(", ")}]`);
    }
  }

  lines.push("");
  return lines.join("\n");
}

export async function getCodebaseOverview(options: CodebaseOverviewOptions): Promise<string> {
  const maxTokens = options.maxTokens ?? 20000;
  const showImports = options.showImports !== false;
  const showInsights = options.showInsights !== false;

  const summaries = await buildFileSummaries(options.rootDir, options.targetPath);
  if (summaries.length === 0) return "No supported source files found.";

  const sections: string[] = [`Codebase Overview: ${summaries.length} files\n`];
  sections.push(renderFileIndex(summaries));

  if (showImports || showInsights) {
    const graph = await buildImportGraph(options.rootDir);

    if (showImports) {
      const importSection = renderImportGraph(graph);
      if (importSection) sections.push(importSection);
    }

    if (showInsights) {
      sections.push(renderInsights(graph));
    }
  }

  let result = sections.join("\n");

  if (estimateTokens(result) > maxTokens) {
    const condensed: string[] = [`Codebase Overview: ${summaries.length} files (condensed)\n`];
    for (const s of summaries) {
      condensed.push(`${s.relativePath} | ${s.header}`);
    }
    result = condensed.join("\n");
  }

  return result;
}
```

**Step 4: Build and run tests**

Run: `npm run build && node --test test/main/codebase-overview.test.mjs`
Expected: All tests PASS

**Step 5: Commit**

```bash
git add src/tools/codebase-overview.ts test/main/codebase-overview.test.mjs
git commit -m "feat: add codebase overview with import graph and dependency insights (replaces semantic_navigate)"
```

---

### Task 6: Update `src/index.ts` — rewire MCP server

**Files:**
- Modify: `src/index.ts`

**Step 1: Write the updated index.ts**

Replace all imports and tool registrations in `src/index.ts`. Key changes:

1. Remove imports for: `startEmbeddingTracker`, `ensureMcpDataDir`, `semanticCodeSearch`, `invalidateSearchCache`, `semanticIdentifierSearch`, `invalidateIdentifierSearchCache`, `semanticNavigate`
2. Add imports for: `searchCodebase`, `searchIdentifiers`, `getCodebaseOverview`
3. Remove embedding tracker startup in `main()`
4. Remove Ollama env vars from `buildMcpConfig()`
5. Replace 3 tool registrations with new schemas
6. Rename server name from `contextplus` to `codecompass`
7. Update binary config paths and names

Changes to `buildMcpConfig()` — remove all `env` block:
```typescript
function buildMcpConfig(runner: "npx" | "bunx") {
  const commandArgs = runner === "npx" ? ["-y", "codecompass"] : ["codecompass"];
  return JSON.stringify(
    { mcpServers: { codecompass: { command: runner, args: commandArgs } } },
    null,
    2,
  );
}
```

Changes to `main()` — remove embedding tracker:
```typescript
async function main() {
  const args = process.argv.slice(2);
  if (args[0] === "init") {
    await runInitCommand(args.slice(1));
    return;
  }
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`CodeCompass MCP server running on stdio | root: ${ROOT_DIR}`);
}
```

Replace `semantic_code_search` tool registration with `search_codebase`:
```typescript
server.tool(
  "search_codebase",
  "Search project files by keyword over headers and symbols, or get a compact file index for scanning. " +
  "Two modes: (1) query provided = keyword search returning ranked matches, (2) no query or index=true = full project file index.",
  {
    query: z.string().optional().describe("Search terms. Omit for full file index mode."),
    index: z.boolean().optional().describe("Force index mode even with a query. Default: false."),
    max_tokens: z.number().optional().describe("Token budget for index output. Default: 15000."),
    top_k: z.number().optional().describe("Max results for keyword mode. Default: 10."),
  },
  async ({ query, index, max_tokens, top_k }) => ({
    content: [{ type: "text" as const,
      text: await searchCodebase({ rootDir: ROOT_DIR, query, index, maxTokens: max_tokens, topK: top_k }),
    }],
  }),
);
```

Replace `semantic_identifier_search` with `search_identifiers`:
```typescript
server.tool(
  "search_identifiers",
  "Find function, class, and variable definitions by keyword with ranked call sites. " +
  "Shows where each identifier is defined (signature + line range) and every location it's used.",
  {
    query: z.string().describe("Search terms to match identifier names and signatures."),
    top_k: z.number().optional().describe("How many identifiers to return. Default: 5."),
    top_calls_per_identifier: z.number().optional().describe("How many call sites per identifier. Default: 10."),
    include_kinds: z.array(z.string()).optional().describe("Filter by kind: function, method, class, variable, etc."),
  },
  async ({ query, top_k, top_calls_per_identifier, include_kinds }) => ({
    content: [{ type: "text" as const,
      text: await searchIdentifiers({ rootDir: ROOT_DIR, query, topK: top_k, topCallsPerIdentifier: top_calls_per_identifier, includeKinds: include_kinds }),
    }],
  }),
);
```

Replace `semantic_navigate` with `codebase_overview`:
```typescript
server.tool(
  "codebase_overview",
  "Directory-grouped file index with import graph and dependency insights. " +
  "Shows file headers, top symbols, import relationships, hub files (most imported), and leaf files (entry points).",
  {
    target_path: z.string().optional().describe("Scope to a subdirectory. Defaults to project root."),
    max_tokens: z.number().optional().describe("Token budget. Default: 20000."),
    show_imports: z.boolean().optional().describe("Include import graph. Default: true."),
    show_insights: z.boolean().optional().describe("Include hub/leaf/cluster analysis. Default: true."),
  },
  async ({ target_path, max_tokens, show_imports, show_insights }) => ({
    content: [{ type: "text" as const,
      text: await getCodebaseOverview({ rootDir: ROOT_DIR, targetPath: target_path, maxTokens: max_tokens, showImports: show_imports, showInsights: show_insights }),
    }],
  }),
);
```

In `propose_commit` handler, remove the `invalidateSearchCache()` and `invalidateIdentifierSearchCache()` calls.

In `undo_change` handler, remove the `invalidateSearchCache()` and `invalidateIdentifierSearchCache()` calls.

**Step 2: Build to verify no compile errors**

Run: `npm run build`
Expected: Clean build, no errors

**Step 3: Run all remaining tests**

Run: `npm test`
Expected: All tests pass (deleted tests are gone, remaining tests use modules that still exist)

**Step 4: Commit**

```bash
git add src/index.ts
git commit -m "feat: rewire MCP server with new tools, remove Ollama dependencies from init"
```

---

### Task 7: Rename package from contextplus to codecompass

**Files:**
- Modify: `package.json` — name, bin, version
- Modify: `README.md` — full rewrite
- Modify: `INSTRUCTIONS.md` — update references
- Modify: `.mcp.json` — update config

**Step 1: Update package.json**

Change:
- `"name": "contextplus"` → `"name": "codecompass"`
- `"version": "1.0.3"` → `"version": "0.1.0"`
- `"bin": { "contextplus": ... }` → `"bin": { "codecompass": "./build/index.js" }`

**Step 2: Update .mcp.json**

Replace `contextplus` with `codecompass` in the MCP config.

**Step 3: Update README.md**

Rewrite to reflect:
- New name: CodeCompass
- No Ollama requirement
- Updated tool table (11 tools, 3 renamed)
- Simplified setup (zero config)
- Import graph feature
- Remove all embedding/Ollama references

**Step 4: Update INSTRUCTIONS.md**

Replace any `contextplus` references with `codecompass`.

**Step 5: Build and run full test suite**

Run: `npm run build && npm test`
Expected: All tests pass

**Step 6: Commit**

```bash
git add package.json .mcp.json README.md INSTRUCTIONS.md
git commit -m "chore: rename to codecompass, update docs, bump to v0.1.0"
```

---

### Task 8: Run full validation

**Files:**
- No changes — verification only

**Step 1: Clean build**

Run: `rm -rf build && npm run build`
Expected: Clean compile, no errors

**Step 2: Run all tests**

Run: `npm test`
Expected: All tests pass

**Step 3: Run demo tests (skip embedding/clustering demos)**

Run: `node --test test/demo/parser.demo.mjs test/demo/walker.demo.mjs test/demo/context-tree.demo.mjs test/demo/blast-radius.demo.mjs test/demo/shadow.demo.mjs test/demo/propose-commit.demo.mjs test/demo/feature-hub.demo.mjs test/demo/static-analysis.demo.mjs`
Expected: All pass

**Step 4: Verify no Ollama references remain in source**

Run: `grep -ri "ollama" src/`
Expected: No output (zero matches)

**Step 5: Verify binary runs**

Run: `node build/index.js init claude`
Expected: Generates `.mcp.json` with `codecompass` config, no Ollama env vars

**Step 6: Final commit if any fixes needed**

```bash
git add -A
git commit -m "chore: final validation pass"
```
