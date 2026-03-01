import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { searchIdentifiers } from "../../build/tools/search-identifiers.js";
import { writeFile, mkdir, rm } from "fs/promises";
import { join } from "path";

const FIXTURE_DIR = join(process.cwd(), "test", "_ident_fixtures");

async function setup() {
  await rm(FIXTURE_DIR, { recursive: true, force: true });
  await mkdir(FIXTURE_DIR, { recursive: true });

  // math.ts — defines computeScore and normalizeWeight
  await writeFile(
    join(FIXTURE_DIR, "math.ts"),
    [
      "// Math utilities for scoring",
      "",
      "export function computeScore(a: number, b: number): number {",
      "  return a + b;",
      "}",
      "",
      "export function normalizeWeight(w: number): number {",
      "  return w / 100;",
      "}",
      "",
    ].join("\n"),
  );

  // app.ts — imports and calls computeScore
  await writeFile(
    join(FIXTURE_DIR, "app.ts"),
    [
      '// Application entry point',
      'import { computeScore } from "./math";',
      "",
      "const result = computeScore(1, 2);",
      "console.log(result);",
      "",
    ].join("\n"),
  );
}

describe("search-identifiers", async () => {
  await setup();

  it("finds identifiers matching query", async () => {
    const result = await searchIdentifiers({
      rootDir: FIXTURE_DIR,
      query: "compute score",
    });
    assert.ok(result.includes("computeScore"), "should find computeScore identifier");
    assert.ok(result.includes("math.ts"), "should reference defining file");
    assert.ok(result.includes("identifier match"), "should show match count header");
  });

  it("shows call sites for matched identifiers", async () => {
    const result = await searchIdentifiers({
      rootDir: FIXTURE_DIR,
      query: "compute score",
    });
    assert.ok(
      result.includes("Call") || result.includes("call"),
      "should include call site section",
    );
    assert.ok(result.includes("app.ts"), "should find call site in app.ts");
  });

  it("respects includeKinds filter", async () => {
    const result = await searchIdentifiers({
      rootDir: FIXTURE_DIR,
      query: "compute score",
      includeKinds: ["class"],
    });
    // computeScore is a function, not a class — so no matches
    assert.ok(
      result.includes("No identifier match") || result.includes("0 identifier match"),
      "should find no results when filtering to classes only",
    );
  });

  it("respects topK parameter", async () => {
    const result = await searchIdentifiers({
      rootDir: FIXTURE_DIR,
      query: "compute normalize",
      topK: 1,
    });
    assert.ok(
      result.includes("1 identifier match"),
      "should limit to 1 match",
    );
  });

  it("returns message when no identifiers match", async () => {
    const result = await searchIdentifiers({
      rootDir: FIXTURE_DIR,
      query: "quantum entanglement",
    });
    assert.ok(
      result.includes("No identifier match"),
      "should show no-match message",
    );
  });

  after(async () => {
    await rm(FIXTURE_DIR, { recursive: true, force: true });
  });
});
