import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { getCodebaseOverview } from "../../build/tools/codebase-overview.js";
import { writeFile, mkdir, rm } from "fs/promises";
import { join } from "path";

const FIXTURE_DIR = join(process.cwd(), "test", "_overview_fixtures");

describe("codebase-overview", () => {
  before(async () => {
    await rm(FIXTURE_DIR, { recursive: true, force: true });
    await mkdir(join(FIXTURE_DIR, "core"), { recursive: true });
    await mkdir(join(FIXTURE_DIR, "tools"), { recursive: true });

    // core/parser.ts — hub file (imported by search + blast)
    await writeFile(
      join(FIXTURE_DIR, "core", "parser.ts"),
      [
        "// Multi-language symbol extraction engine",
        "// FEATURE: Parse source files into symbol trees",
        "",
        "export function analyzeFile(path: string) { return {}; }",
        "export function formatSymbol(sym: any) { return ''; }",
        "export function flattenSymbols(syms: any[]) { return []; }",
      ].join("\n"),
    );

    // core/walker.ts — hub file (imported by search + blast)
    await writeFile(
      join(FIXTURE_DIR, "core", "walker.ts"),
      [
        "// Gitignore-aware recursive directory walker",
        "// FEATURE: Walk directories respecting ignore patterns",
        "",
        "export function walkDirectory(opts: any) { return []; }",
      ].join("\n"),
    );

    // tools/search.ts — leaf file (imports parser + walker)
    await writeFile(
      join(FIXTURE_DIR, "tools", "search.ts"),
      [
        "// Keyword search over project files",
        "// FEATURE: Full-text search with ranking",
        "",
        'import { analyzeFile } from "../core/parser.js";',
        'import { walkDirectory } from "../core/walker.js";',
        "",
        "export function search(query: string) { return []; }",
      ].join("\n"),
    );

    // tools/blast.ts — leaf file (imports walker only)
    await writeFile(
      join(FIXTURE_DIR, "tools", "blast.ts"),
      [
        "// Blast radius analyzer",
        "// FEATURE: Trace symbol usage across codebase",
        "",
        'import { walkDirectory } from "../core/walker.js";',
        "",
        "export function blast(symbol: string) { return ''; }",
      ].join("\n"),
    );
  });

  describe("getCodebaseOverview", () => {
    it("includes directory-grouped file listing", async () => {
      const result = await getCodebaseOverview({ rootDir: FIXTURE_DIR });
      // Should have directory headers like "core/" and "tools/"
      assert.ok(result.includes("core/"), "output should include core/ directory group");
      assert.ok(result.includes("tools/"), "output should include tools/ directory group");
      // Should list files
      assert.ok(result.includes("parser.ts"), "output should include parser.ts");
      assert.ok(result.includes("walker.ts"), "output should include walker.ts");
      assert.ok(result.includes("search.ts"), "output should include search.ts");
      assert.ok(result.includes("blast.ts"), "output should include blast.ts");
    });

    it("includes file headers", async () => {
      const result = await getCodebaseOverview({ rootDir: FIXTURE_DIR });
      // File headers extracted from the comment lines
      assert.ok(
        result.includes("Multi-language symbol extraction engine"),
        "output should include parser.ts header",
      );
      assert.ok(
        result.includes("Gitignore-aware recursive directory walker"),
        "output should include walker.ts header",
      );
    });

    it("includes import graph when showImports is true", async () => {
      const result = await getCodebaseOverview({
        rootDir: FIXTURE_DIR,
        showImports: true,
      });
      assert.ok(
        result.includes("Import Graph"),
        "output should include Import Graph section",
      );
      // search.ts should show it imports parser.ts and walker.ts
      assert.ok(
        result.includes("search.ts"),
        "import graph should reference search.ts",
      );
    });

    it("identifies hub files in insights", async () => {
      const result = await getCodebaseOverview({
        rootDir: FIXTURE_DIR,
        showInsights: true,
      });
      assert.ok(
        result.includes("Hub files"),
        "output should include Hub files section",
      );
      // walker.ts is imported by 2 files (search + blast)
      assert.ok(
        result.includes("walker.ts"),
        "walker.ts should appear as a hub file",
      );
    });

    it("identifies leaf files in insights", async () => {
      const result = await getCodebaseOverview({
        rootDir: FIXTURE_DIR,
        showInsights: true,
      });
      assert.ok(
        result.includes("Leaf files"),
        "output should include Leaf files section",
      );
      // search.ts and blast.ts are leaves (import others but not imported)
      assert.ok(
        result.includes("search.ts") || result.includes("blast.ts"),
        "leaf files should include search.ts or blast.ts",
      );
    });

    it("respects targetPath to scope subdirectory", async () => {
      const result = await getCodebaseOverview({
        rootDir: FIXTURE_DIR,
        targetPath: "core",
      });
      // Should include core files
      assert.ok(result.includes("parser.ts"), "scoped output should include parser.ts");
      assert.ok(result.includes("walker.ts"), "scoped output should include walker.ts");
      // Should not include tools files in the file listing section
      // The file index should only contain core/ files
      const lines = result.split("\n");
      const fileIndexLines = [];
      let inFileIndex = true;
      for (const line of lines) {
        if (line.startsWith("Import Graph") || line.startsWith("Insights")) {
          inFileIndex = false;
        }
        if (inFileIndex) {
          fileIndexLines.push(line);
        }
      }
      const fileIndexText = fileIndexLines.join("\n");
      assert.ok(!fileIndexText.includes("search.ts"), "scoped output file index should not include search.ts");
      assert.ok(!fileIndexText.includes("blast.ts"), "scoped output file index should not include blast.ts");
    });

    it("omits import graph when showImports is false", async () => {
      const result = await getCodebaseOverview({
        rootDir: FIXTURE_DIR,
        showImports: false,
      });
      assert.ok(
        !result.includes("Import Graph"),
        "output should not include Import Graph when disabled",
      );
    });

    it("omits insights when showInsights is false", async () => {
      const result = await getCodebaseOverview({
        rootDir: FIXTURE_DIR,
        showInsights: false,
      });
      assert.ok(
        !result.includes("Hub files"),
        "output should not include Hub files when insights disabled",
      );
      assert.ok(
        !result.includes("Leaf files"),
        "output should not include Leaf files when insights disabled",
      );
    });

    it("falls back to condensed format when maxTokens is very low", async () => {
      const result = await getCodebaseOverview({
        rootDir: FIXTURE_DIR,
        maxTokens: 50,
      });
      // Condensed format should still include file names but no graph
      assert.ok(result.includes("parser.ts"), "condensed output should include parser.ts");
      assert.ok(
        !result.includes("Import Graph"),
        "condensed output should not include Import Graph",
      );
    });

    it("shows file count in header", async () => {
      const result = await getCodebaseOverview({ rootDir: FIXTURE_DIR });
      assert.ok(
        result.includes("4 files"),
        "output should show total file count",
      );
    });
  });

  after(async () => {
    await rm(FIXTURE_DIR, { recursive: true, force: true });
  });
});
