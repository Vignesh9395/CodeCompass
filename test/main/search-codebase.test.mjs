import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { searchCodebase } from "../../build/tools/search-codebase.js";
import { writeFile, mkdir, rm } from "fs/promises";
import { join } from "path";

const FIXTURE_DIR = join(process.cwd(), "test", "_search_fixtures");

async function setup() {
  await rm(FIXTURE_DIR, { recursive: true, force: true });
  await mkdir(join(FIXTURE_DIR, "core"), { recursive: true });
  await mkdir(join(FIXTURE_DIR, "tools"), { recursive: true });

  // core/walker.ts - has a header and functions
  await writeFile(
    join(FIXTURE_DIR, "core", "walker.ts"),
    [
      "// Directory walker with depth control",
      "// Walks the filesystem respecting gitignore",
      "",
      "export interface WalkOptions {",
      "  rootDir: string;",
      "  depthLimit?: number;",
      "}",
      "",
      "export async function walkDirectory(options: WalkOptions): Promise<string[]> {",
      "  return [];",
      "}",
      "",
      "export function groupByDirectory(entries: string[]): Map<string, string[]> {",
      "  return new Map();",
      "}",
      "",
    ].join("\n"),
  );

  // core/parser.ts - has camelCase symbols
  await writeFile(
    join(FIXTURE_DIR, "core", "parser.ts"),
    [
      "// Multi-language symbol extraction with AST parsing",
      "// Extracts functions, classes, and types from source files",
      "",
      "export async function analyzeFile(filePath: string): Promise<void> {}",
      "",
      "export function flattenSymbols(symbols: any[]): any[] {",
      "  return [];",
      "}",
      "",
      "export function isSupportedFile(path: string): boolean {",
      "  return true;",
      "}",
      "",
    ].join("\n"),
  );

  // tools/blast-radius.ts
  await writeFile(
    join(FIXTURE_DIR, "tools", "blast-radius.ts"),
    [
      "// Dependency graph analyzer for symbol usage tracking",
      "// Finds files and lines where symbols are referenced",
      "",
      "export async function getBlastRadius(options: any): Promise<string> {",
      "  return '';",
      "}",
      "",
      "function escapeRegex(str: string): string {",
      "  return str;",
      "}",
      "",
    ].join("\n"),
  );

  // tools/context-tree.ts - has snake_case-like and camelCase symbols
  await writeFile(
    join(FIXTURE_DIR, "tools", "context-tree.ts"),
    [
      "// Context tree builder for codebase overview",
      "// Generates hierarchical project structure with symbols",
      "",
      "export async function buildContextTree(rootDir: string): Promise<string> {",
      "  return '';",
      "}",
      "",
      "export function formatTreeOutput(tree: any): string {",
      "  return '';",
      "}",
      "",
    ].join("\n"),
  );
}

describe("search-codebase", async () => {
  await setup();

  describe("keyword mode", () => {
    it("finds files matching query terms", async () => {
      const result = await searchCodebase({
        rootDir: FIXTURE_DIR,
        query: "walker directory",
      });
      assert.ok(result.includes("walker.ts"), "should find walker.ts");
      assert.ok(result.includes("walkDirectory") || result.includes("walker"), "should match relevant symbols or path");
    });

    it("matches camelCase split terms", async () => {
      const result = await searchCodebase({
        rootDir: FIXTURE_DIR,
        query: "flatten symbols",
      });
      assert.ok(result.includes("parser.ts"), "should find parser.ts via camelCase split of flattenSymbols");
      assert.ok(result.includes("flattenSymbols"), "should include the matched symbol");
    });

    it("returns no results for unrelated query", async () => {
      const result = await searchCodebase({
        rootDir: FIXTURE_DIR,
        query: "quantum entanglement photon",
      });
      // Should either say "no results" or have empty/minimal output
      assert.ok(
        result.includes("No results") || result.includes("0 results") || !result.includes("score"),
        "should return no results for unrelated query",
      );
    });

    it("respects topK parameter", async () => {
      const result = await searchCodebase({
        rootDir: FIXTURE_DIR,
        query: "function",
        topK: 2,
      });
      // Count how many file results appear - should be at most 2
      const scoreMatches = result.match(/score:/gi) || [];
      assert.ok(scoreMatches.length <= 2, `should return at most 2 results, got ${scoreMatches.length}`);
    });
  });

  describe("index mode", () => {
    it("returns all files when no query", async () => {
      const result = await searchCodebase({
        rootDir: FIXTURE_DIR,
      });
      assert.ok(result.includes("walker.ts"), "should include walker.ts");
      assert.ok(result.includes("parser.ts"), "should include parser.ts");
      assert.ok(result.includes("blast-radius.ts"), "should include blast-radius.ts");
      assert.ok(result.includes("context-tree.ts"), "should include context-tree.ts");
    });

    it("includes file headers", async () => {
      const result = await searchCodebase({
        rootDir: FIXTURE_DIR,
        index: true,
      });
      assert.ok(
        result.includes("Directory walker") || result.includes("depth control"),
        "should include walker header content",
      );
      assert.ok(
        result.includes("symbol extraction") || result.includes("AST parsing"),
        "should include parser header content",
      );
    });

    it("includes symbol names", async () => {
      const result = await searchCodebase({
        rootDir: FIXTURE_DIR,
        index: true,
      });
      assert.ok(result.includes("walkDirectory"), "should include walkDirectory symbol");
      assert.ok(result.includes("analyzeFile"), "should include analyzeFile symbol");
      assert.ok(
        result.includes("getBlastRadius") || result.includes("buildContextTree"),
        "should include tool symbols",
      );
    });
  });

  after(async () => {
    await rm(FIXTURE_DIR, { recursive: true, force: true });
  });
});
