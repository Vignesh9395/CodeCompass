import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import {
  buildImportGraph,
  getHubFiles,
  getLeafFiles,
  getClusters,
} from "../../build/core/imports.js";
import { writeFile, mkdir, rm } from "fs/promises";
import { join } from "path";

const FIXTURE_DIR = join(process.cwd(), "test", "_import_fixtures");

describe("imports", () => {
  before(async () => {
    await rm(FIXTURE_DIR, { recursive: true, force: true });
    // Create directory structure
    await mkdir(join(FIXTURE_DIR, "src", "utils"), { recursive: true });
    await mkdir(join(FIXTURE_DIR, "src", "models"), { recursive: true });

    // index.ts imports from ./src/app and ./src/utils/helpers
    await writeFile(
      join(FIXTURE_DIR, "src", "index.ts"),
      [
        '// Entry point',
        'import { App } from "./app.js";',
        'import { helper } from "./utils/helpers.js";',
        '',
        'const app = new App();',
      ].join("\n"),
    );

    // app.ts imports from ./utils/helpers (shared dependency)
    await writeFile(
      join(FIXTURE_DIR, "src", "app.ts"),
      [
        '// App module',
        'import { helper } from "./utils/helpers.js";',
        '',
        'export class App {',
        '  run() { return helper(); }',
        '}',
      ].join("\n"),
    );

    // helpers.ts — a leaf import target, imports from ../models/user
    await writeFile(
      join(FIXTURE_DIR, "src", "utils", "helpers.ts"),
      [
        '// Helper utilities',
        'import { User } from "../models/user.js";',
        '',
        'export function helper() { return new User(); }',
      ].join("\n"),
    );

    // user.ts — a hub file imported by multiple others
    await writeFile(
      join(FIXTURE_DIR, "src", "models", "user.ts"),
      [
        '// User model',
        'export class User { name: string = ""; }',
      ].join("\n"),
    );

    // standalone.ts — no imports, nothing imports it
    await writeFile(
      join(FIXTURE_DIR, "src", "standalone.ts"),
      [
        '// Standalone module',
        'export const VERSION = "1.0.0";',
      ].join("\n"),
    );

    // external-only.ts — only imports external packages (should be ignored)
    await writeFile(
      join(FIXTURE_DIR, "src", "external-only.ts"),
      [
        '// External imports only',
        'import express from "express";',
        'import { readFile } from "fs/promises";',
        'const path = require("path");',
        '',
        'export default express;',
      ].join("\n"),
    );
  });

  describe("buildImportGraph", () => {
    it("returns a Map", async () => {
      const graph = await buildImportGraph(FIXTURE_DIR);
      assert.ok(graph instanceof Map);
    });

    it("resolves TS relative imports correctly", async () => {
      const graph = await buildImportGraph(FIXTURE_DIR);
      // index.ts should import app.ts and helpers.ts
      const indexKey = [...graph.keys()].find((k) => k.endsWith("index.ts"));
      assert.ok(indexKey, "index.ts should be in graph");
      const indexImports = graph.get(indexKey);
      assert.ok(indexImports, "index.ts should have imports");
      assert.ok(
        indexImports.some((p) => p.endsWith("app.ts")),
        "index.ts should import app.ts",
      );
      assert.ok(
        indexImports.some((p) => p.endsWith("helpers.ts")),
        "index.ts should import helpers.ts",
      );
    });

    it("ignores external packages", async () => {
      const graph = await buildImportGraph(FIXTURE_DIR);
      // external-only.ts should have no resolved imports (all external)
      const extKey = [...graph.keys()].find((k) =>
        k.endsWith("external-only.ts"),
      );
      if (extKey) {
        const imports = graph.get(extKey);
        assert.ok(
          !imports || imports.length === 0,
          "external-only.ts should have no resolved imports",
        );
      }
    });

    it("returns empty map for empty project", async () => {
      const emptyDir = join(FIXTURE_DIR, "_empty");
      await mkdir(emptyDir, { recursive: true });
      const graph = await buildImportGraph(emptyDir);
      assert.ok(graph instanceof Map);
      assert.equal(graph.size, 0);
      await rm(emptyDir, { recursive: true, force: true });
    });
  });

  describe("buildImportGraph - Python", () => {
    before(async () => {
      await mkdir(join(FIXTURE_DIR, "pyproject", "models"), { recursive: true });
      await writeFile(
        join(FIXTURE_DIR, "pyproject", "main.py"),
        [
          "# Main entry",
          "from .utils import helper",
          "from .models.user import User",
          "import os",
          "",
          "def main():",
          "    pass",
        ].join("\n"),
      );
      await writeFile(
        join(FIXTURE_DIR, "pyproject", "utils.py"),
        [
          "# Utils",
          "def helper():",
          "    pass",
        ].join("\n"),
      );
      await writeFile(
        join(FIXTURE_DIR, "pyproject", "models", "user.py"),
        [
          "# User model",
          "class User:",
          "    pass",
        ].join("\n"),
      );
    });

    it("resolves Python relative imports", async () => {
      const graph = await buildImportGraph(join(FIXTURE_DIR, "pyproject"));
      const mainKey = [...graph.keys()].find((k) => k.endsWith("main.py"));
      assert.ok(mainKey, "main.py should be in graph");
      const mainImports = graph.get(mainKey);
      assert.ok(mainImports, "main.py should have imports");
      assert.ok(
        mainImports.some((p) => p.endsWith("utils.py")),
        "main.py should import utils.py",
      );
    });
  });

  describe("getHubFiles", () => {
    it("returns an array", async () => {
      const graph = await buildImportGraph(FIXTURE_DIR);
      const hubs = getHubFiles(graph);
      assert.ok(Array.isArray(hubs));
    });

    it("returns objects with path and importedBy", async () => {
      const graph = await buildImportGraph(FIXTURE_DIR);
      const hubs = getHubFiles(graph);
      if (hubs.length > 0) {
        assert.ok("path" in hubs[0]);
        assert.ok("importedBy" in hubs[0]);
      }
    });

    it("sorts by importedBy descending", async () => {
      const graph = await buildImportGraph(FIXTURE_DIR);
      const hubs = getHubFiles(graph);
      for (let i = 1; i < hubs.length; i++) {
        assert.ok(
          hubs[i - 1].importedBy >= hubs[i].importedBy,
          "hubs should be sorted descending by importedBy count",
        );
      }
    });
  });

  describe("getLeafFiles", () => {
    it("returns an array", async () => {
      const graph = await buildImportGraph(FIXTURE_DIR);
      const leaves = getLeafFiles(graph);
      assert.ok(Array.isArray(leaves));
    });

    it("leaf files import others but nothing imports them", async () => {
      const graph = await buildImportGraph(FIXTURE_DIR);
      const leaves = getLeafFiles(graph);
      // index.ts imports others but (in our fixture) nothing imports index.ts
      const indexLeaf = leaves.find((p) => p.endsWith("index.ts"));
      assert.ok(indexLeaf, "index.ts should be a leaf file");
    });
  });

  describe("getClusters", () => {
    it("returns an array of arrays", async () => {
      const graph = await buildImportGraph(FIXTURE_DIR);
      const clusters = getClusters(graph);
      assert.ok(Array.isArray(clusters));
      if (clusters.length > 0) {
        assert.ok(Array.isArray(clusters[0]));
      }
    });

    it("each file appears in exactly one cluster", async () => {
      const graph = await buildImportGraph(FIXTURE_DIR);
      const clusters = getClusters(graph);
      const allFiles = clusters.flat();
      const uniqueFiles = new Set(allFiles);
      assert.equal(allFiles.length, uniqueFiles.size, "no duplicates across clusters");
    });
  });

  after(async () => {
    await rm(FIXTURE_DIR, { recursive: true, force: true });
  });
});
