// Directory-grouped file index with import graph and dependency insights
// FEATURE: Codebase navigator showing structure, connections, and topology

import { resolve, relative, basename } from "path";
import { walkDirectory } from "../core/walker.js";
import {
  analyzeFile,
  flattenSymbols,
  isSupportedFile,
} from "../core/parser.js";
import {
  buildImportGraph,
  getHubFiles,
  getLeafFiles,
  getClusters,
} from "../core/imports.js";

// ── Options interface ───────────────────────────────────────────────────────

export interface CodebaseOverviewOptions {
  rootDir: string;
  targetPath?: string;
  maxTokens?: number; // default: 20000
  showImports?: boolean; // default: true
  showInsights?: boolean; // default: true
}

// ── Token estimation ────────────────────────────────────────────────────────

function estimateTokens(text: string): number {
  // Rough approximation: ~4 characters per token
  return Math.ceil(text.length / 4);
}

// ── Main function ───────────────────────────────────────────────────────────

export async function getCodebaseOverview(
  options: CodebaseOverviewOptions,
): Promise<string> {
  const rootDir = resolve(options.rootDir);
  const maxTokens = options.maxTokens ?? 20000;
  const showImports = options.showImports ?? true;
  const showInsights = options.showInsights ?? true;

  // Walk directory to find all supported source files
  const entries = await walkDirectory({
    rootDir,
    targetPath: options.targetPath,
  });
  const sourceFiles = entries.filter(
    (e) => !e.isDirectory && isSupportedFile(e.path),
  );

  // Sort files by relative path for consistent output
  sourceFiles.sort((a, b) => a.relativePath.localeCompare(b.relativePath));

  // ── Layer 1: Directory-grouped file index ───────────────────────────────

  // Analyze all files to get headers and symbols
  const analyses = await Promise.all(
    sourceFiles.map(async (entry) => {
      try {
        const analysis = await analyzeFile(entry.path);
        return { entry, analysis };
      } catch {
        return {
          entry,
          analysis: { path: entry.path, header: "", symbols: [], lineCount: 0 },
        };
      }
    }),
  );

  // Group by directory
  const dirGroups = new Map<string, typeof analyses>();
  for (const item of analyses) {
    const relPath = item.entry.relativePath;
    const dirName = relPath.includes("/")
      ? relPath.substring(0, relPath.lastIndexOf("/"))
      : ".";
    const existing = dirGroups.get(dirName) ?? [];
    existing.push(item);
    dirGroups.set(dirName, existing);
  }

  // Sort directory keys
  const sortedDirs = [...dirGroups.keys()].sort();

  // Build Layer 1 output
  const layer1Lines: string[] = [
    `Codebase Overview: ${sourceFiles.length} files`,
    "",
  ];

  for (const dir of sortedDirs) {
    const items = dirGroups.get(dir)!;
    layer1Lines.push(`${dir === "." ? "./" : dir + "/"}`);

    for (const { entry, analysis } of items) {
      const fileName = basename(entry.relativePath);
      const header = analysis.header || "";
      const flat = flattenSymbols(analysis.symbols);
      const top3 = flat
        .slice(0, 3)
        .map((s) => s.name)
        .join(", ");

      if (top3) {
        layer1Lines.push(`  ${fileName} | ${header} | ${top3}`);
      } else {
        layer1Lines.push(`  ${fileName} | ${header}`);
      }
    }

    layer1Lines.push("");
  }

  // ── Layer 2: Import graph ───────────────────────────────────────────────

  let layer2Lines: string[] = [];
  let graph: Map<string, string[]> | null = null;

  if (showImports) {
    graph = await buildImportGraph(rootDir);
    const graphEntries: { from: string; to: string[] }[] = [];

    for (const [filePath, imports] of graph) {
      if (imports.length === 0) continue;
      const fromRel = relative(rootDir, filePath);
      const toRel = imports.map((p) => relative(rootDir, p));
      graphEntries.push({ from: fromRel, to: toRel });
    }

    // Sort by source file
    graphEntries.sort((a, b) => a.from.localeCompare(b.from));

    if (graphEntries.length > 0) {
      layer2Lines.push("Import Graph:");
      for (const { from, to } of graphEntries) {
        layer2Lines.push(`  ${from} → ${to.join(", ")}`);
      }
      layer2Lines.push("");
    }
  }

  // ── Layer 3: Dependency insights ────────────────────────────────────────

  let layer3Lines: string[] = [];

  if (showInsights) {
    if (!graph) {
      graph = await buildImportGraph(rootDir);
    }

    const hubs = getHubFiles(graph);
    const leaves = getLeafFiles(graph);
    const clusters = getClusters(graph);

    layer3Lines.push("Insights:");

    // Hub files (most imported, top 5)
    const topHubs = hubs.slice(0, 5);
    if (topHubs.length > 0) {
      const hubStr = topHubs
        .map((h) => `${relative(rootDir, h.path)} (${h.importedBy})`)
        .join(", ");
      layer3Lines.push(`  Hub files (most imported): ${hubStr}`);
    } else {
      layer3Lines.push("  Hub files (most imported): (none)");
    }

    // Leaf files (entry points, top 10)
    const topLeaves = leaves.slice(0, 10);
    if (topLeaves.length > 0) {
      const leafStr = topLeaves
        .map((l) => relative(rootDir, l))
        .join(", ");
      layer3Lines.push(`  Leaf files (entry points): ${leafStr}`);
    } else {
      layer3Lines.push("  Leaf files (entry points): (none)");
    }

    // Connected clusters (top 5)
    const topClusters = clusters.slice(0, 5);
    if (topClusters.length > 0) {
      layer3Lines.push("  Connected clusters:");
      for (const cluster of topClusters) {
        const clusterPaths = cluster
          .map((p) => relative(rootDir, p))
          .sort();
        layer3Lines.push(`    [${clusterPaths.join(", ")}]`);
      }
    }

    layer3Lines.push("");
  }

  // ── Combine and check token limit ──────────────────────────────────────

  const fullOutput = [
    ...layer1Lines,
    ...layer2Lines,
    ...layer3Lines,
  ]
    .join("\n")
    .trimEnd();

  if (estimateTokens(fullOutput) <= maxTokens) {
    return fullOutput;
  }

  // ── Condensed fallback: path | header only, no graph ───────────────────

  const condensedLines: string[] = [
    `Codebase Overview: ${sourceFiles.length} files (condensed)`,
    "",
  ];

  for (const dir of sortedDirs) {
    const items = dirGroups.get(dir)!;
    condensedLines.push(`${dir === "." ? "./" : dir + "/"}`);

    for (const { entry, analysis } of items) {
      const fileName = basename(entry.relativePath);
      const header = analysis.header || "";
      condensedLines.push(`  ${fileName} | ${header}`);
    }

    condensedLines.push("");
  }

  return condensedLines.join("\n").trimEnd();
}
