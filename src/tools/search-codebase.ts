// Keyword search and file index over project headers and symbols
// FEATURE: Two-mode search — keyword matching or full project index for agent scanning

import { walkDirectory } from "../core/walker.js";
import { analyzeFile, flattenSymbols, isSupportedFile } from "../core/parser.js";
import { readFile } from "fs/promises";
import { extname } from "path";

export interface SearchCodebaseOptions {
  rootDir: string;
  query?: string;
  index?: boolean;
  maxTokens?: number;  // default: 15000
  topK?: number;       // default: 10
}

interface FileRecord {
  relativePath: string;
  header: string;
  symbolNames: string[];
  signatures: string[];
}

const TEXT_EXTENSIONS = new Set([
  ".md", ".txt", ".json", ".yaml", ".yml", ".toml",
  ".csv", ".xml", ".html", ".css", ".scss", ".less",
  ".env", ".ini", ".cfg", ".conf",
]);

/**
 * Split a camelCase or snake_case identifier into lowercase terms.
 * e.g. "flattenSymbols" -> ["flatten", "symbols"]
 *      "walk_directory" -> ["walk", "directory"]
 */
function splitIdentifier(name: string): string[] {
  // Split on underscores, hyphens, then camelCase boundaries
  return name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/[_\-./\\]/g, " ")
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 1);
}

/**
 * Estimate token count from a string (rough: ~4 chars per token).
 */
function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Gather file records (header + symbols) for all supported files in a directory.
 */
async function gatherFileRecords(rootDir: string): Promise<FileRecord[]> {
  const entries = await walkDirectory({ rootDir, depthLimit: 0 });
  const files = entries.filter((e) => !e.isDirectory);
  const records: FileRecord[] = [];

  for (const file of files) {
    const ext = extname(file.path).toLowerCase();

    if (isSupportedFile(file.path)) {
      try {
        const analysis = await analyzeFile(file.path);
        const flat = flattenSymbols(analysis.symbols);
        records.push({
          relativePath: file.relativePath,
          header: analysis.header,
          symbolNames: flat.map((s) => s.name),
          signatures: flat.map((s) => s.signature),
        });
      } catch {
        // Skip files that fail to parse
      }
    } else if (TEXT_EXTENSIONS.has(ext)) {
      try {
        const content = await readFile(file.path, "utf-8");
        const lines = content.split("\n");
        const headerLines: string[] = [];
        for (const line of lines.slice(0, 5)) {
          const stripped = line.replace(/^#+\s*/, "").trim();
          if (stripped && stripped.length > 0) {
            headerLines.push(stripped);
            if (headerLines.length >= 2) break;
          }
        }
        records.push({
          relativePath: file.relativePath,
          header: headerLines.join(" | "),
          symbolNames: [],
          signatures: [],
        });
      } catch {
        // Skip unreadable files
      }
    }
  }

  return records;
}

/**
 * Score a file record against a set of query terms.
 * Weights: symbol matches 0.5, header matches 0.35, path matches 0.15
 */
function scoreRecord(record: FileRecord, queryTerms: string[]): number {
  if (queryTerms.length === 0) return 0;

  // Split all record fields into searchable terms
  const pathTerms = splitIdentifier(record.relativePath);
  const headerTerms = record.header.toLowerCase().split(/\s+/).filter((t) => t.length > 1);
  const symbolTermSet: string[] = [];
  for (const name of record.symbolNames) {
    symbolTermSet.push(...splitIdentifier(name));
  }
  for (const sig of record.signatures) {
    // Just add keyword-level terms from signatures
    symbolTermSet.push(...sig.toLowerCase().split(/\s+/).filter((t) => t.length > 1));
  }

  let symbolScore = 0;
  let headerScore = 0;
  let pathScore = 0;

  for (const qt of queryTerms) {
    const qtLower = qt.toLowerCase();

    // Symbol matching
    const symbolMatch = symbolTermSet.some((st) => st.includes(qtLower) || qtLower.includes(st));
    if (symbolMatch) symbolScore++;

    // Also check exact symbol name containment
    const exactSymbolMatch = record.symbolNames.some(
      (name) => name.toLowerCase().includes(qtLower),
    );
    if (exactSymbolMatch) symbolScore += 0.5;

    // Header matching
    const headerMatch = headerTerms.some((ht) => ht.includes(qtLower) || qtLower.includes(ht));
    if (headerMatch) headerScore++;

    // Also check full header containment
    if (record.header.toLowerCase().includes(qtLower)) headerScore += 0.5;

    // Path matching
    const pathMatch = pathTerms.some((pt) => pt.includes(qtLower) || qtLower.includes(pt));
    if (pathMatch) pathScore++;

    // Also check full path containment
    if (record.relativePath.toLowerCase().includes(qtLower)) pathScore += 0.5;
  }

  // Normalize by number of query terms
  const n = queryTerms.length;
  const normalizedSymbol = symbolScore / n;
  const normalizedHeader = headerScore / n;
  const normalizedPath = pathScore / n;

  // Weighted combination
  return normalizedSymbol * 0.5 + normalizedHeader * 0.35 + normalizedPath * 0.15;
}

/**
 * Find symbols that matched the query for display purposes.
 */
function findMatchedSymbols(record: FileRecord, queryTerms: string[]): string[] {
  const matched: string[] = [];
  for (const name of record.symbolNames) {
    const nameParts = splitIdentifier(name);
    const nameLC = name.toLowerCase();
    for (const qt of queryTerms) {
      const qtLower = qt.toLowerCase();
      if (nameLC.includes(qtLower) || nameParts.some((p) => p.includes(qtLower) || qtLower.includes(p))) {
        matched.push(name);
        break;
      }
    }
  }
  return matched;
}

/**
 * Mode 1 — Keyword search: search across file headers, symbol names, signatures, file paths.
 */
function formatKeywordResults(
  records: FileRecord[],
  queryTerms: string[],
  topK: number,
): string {
  // Score and rank
  const scored = records
    .map((r) => ({ record: r, score: scoreRecord(r, queryTerms) }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  if (scored.length === 0) {
    return `No results found for: "${queryTerms.join(" ")}"`;
  }

  const lines: string[] = [];
  lines.push(`Search: "${queryTerms.join(" ")}" — ${scored.length} results\n`);

  for (const { record, score } of scored) {
    const pct = Math.round(score * 100);
    const matchedSyms = findMatchedSymbols(record, queryTerms);
    lines.push(`  ${record.relativePath}  (score: ${pct}%)`);
    if (record.header) {
      lines.push(`    header: ${record.header}`);
    }
    if (matchedSyms.length > 0) {
      lines.push(`    matched: ${matchedSyms.join(", ")}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

/**
 * Mode 2 — File index: compact one-line-per-file index grouped by directory.
 */
function formatFileIndex(
  records: FileRecord[],
  maxTokens: number,
): string {
  // Group by directory
  const groups = new Map<string, FileRecord[]>();
  for (const rec of records) {
    const dir = rec.relativePath.includes("/")
      ? rec.relativePath.substring(0, rec.relativePath.lastIndexOf("/"))
      : ".";
    const existing = groups.get(dir) ?? [];
    existing.push(rec);
    groups.set(dir, existing);
  }

  // Sort directories
  const sortedDirs = Array.from(groups.keys()).sort();

  // Try full format: name | header | top 3 symbols
  const fullLines: string[] = [];
  for (const dir of sortedDirs) {
    fullLines.push(`${dir}/`);
    for (const rec of groups.get(dir)!) {
      const fileName = rec.relativePath.includes("/")
        ? rec.relativePath.substring(rec.relativePath.lastIndexOf("/") + 1)
        : rec.relativePath;
      const topSymbols = rec.symbolNames.slice(0, 3).join(", ");
      const parts = [fileName];
      if (rec.header) parts.push(rec.header);
      if (topSymbols) parts.push(topSymbols);
      fullLines.push(`  ${parts.join(" | ")}`);
    }
    fullLines.push("");
  }

  const fullOutput = fullLines.join("\n");
  if (estimateTokens(fullOutput) <= maxTokens) {
    return fullOutput;
  }

  // Condensed fallback: path | header only
  const condensedLines: string[] = [];
  for (const dir of sortedDirs) {
    condensedLines.push(`${dir}/`);
    for (const rec of groups.get(dir)!) {
      const fileName = rec.relativePath.includes("/")
        ? rec.relativePath.substring(rec.relativePath.lastIndexOf("/") + 1)
        : rec.relativePath;
      const parts = [fileName];
      if (rec.header) parts.push(rec.header);
      condensedLines.push(`  ${parts.join(" | ")}`);
    }
    condensedLines.push("");
  }

  const condensedOutput = condensedLines.join("\n");
  if (estimateTokens(condensedOutput) <= maxTokens) {
    return condensedOutput;
  }

  // Ultra-condensed: truncate to fit
  const truncatedLines: string[] = [];
  let tokenCount = 0;
  for (const line of condensedLines) {
    const lineTokens = estimateTokens(line + "\n");
    if (tokenCount + lineTokens > maxTokens) {
      truncatedLines.push("... (truncated to fit token budget)");
      break;
    }
    truncatedLines.push(line);
    tokenCount += lineTokens;
  }

  return truncatedLines.join("\n");
}

/**
 * Main entry: keyword search or file index over project headers and symbols.
 */
export async function searchCodebase(options: SearchCodebaseOptions): Promise<string> {
  const maxTokens = options.maxTokens ?? 15000;
  const topK = options.topK ?? 10;

  const records = await gatherFileRecords(options.rootDir);

  // Mode 2 — File index (when query is omitted or index: true)
  if (!options.query || options.index) {
    return formatFileIndex(records, maxTokens);
  }

  // Mode 1 — Keyword search (when query is provided)
  const queryTerms = splitIdentifier(options.query)
    .concat(options.query.toLowerCase().split(/\s+/).filter((t) => t.length > 1));
  // Deduplicate
  const uniqueTerms = Array.from(new Set(queryTerms));

  return formatKeywordResults(records, uniqueTerms, topK);
}
