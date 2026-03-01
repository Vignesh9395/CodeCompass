// Keyword-based identifier search with regex call-site tracing
// FEATURE: Symbol search over definitions and usages without embeddings

import { readFile } from "fs/promises";
import { walkDirectory } from "../core/walker.js";
import { analyzeFile, flattenSymbols, isSupportedFile } from "../core/parser.js";

export interface SearchIdentifiersOptions {
  rootDir: string;
  query: string;
  topK?: number;                     // default: 5
  topCallsPerIdentifier?: number;    // default: 10
  includeKinds?: string[];           // e.g. ["function", "class"]
}

interface IdentifierDoc {
  name: string;
  kind: string;
  line: number;
  endLine: number;
  signature: string;
  parentName?: string;
  relativePath: string;
}

interface CallSite {
  relativePath: string;
  lineNumber: number;
  lineText: string;
}

/**
 * Split a camelCase or snake_case identifier into lowercase terms.
 * e.g. "computeScore" -> ["compute", "score"]
 *      "normalize_weight" -> ["normalize", "weight"]
 */
function splitTerms(text: string): string[] {
  return text
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/[_\-./\\]/g, " ")
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 1);
}

/**
 * Escape regex special characters in a string.
 */
function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Detect if a line is a definition rather than a call site.
 * Matches common definition patterns: function, class, const, let, var, type, interface, export, import.
 */
function isDefinitionLine(line: string, symbolName: string): boolean {
  const trimmed = line.trimStart();
  const defPatterns = [
    new RegExp(`^(?:export\\s+)?(?:async\\s+)?function\\s+${escapeRegex(symbolName)}\\b`),
    new RegExp(`^(?:export\\s+)?(?:abstract\\s+)?class\\s+${escapeRegex(symbolName)}\\b`),
    new RegExp(`^(?:export\\s+)?(?:const|let|var)\\s+${escapeRegex(symbolName)}\\s*[=:]`),
    new RegExp(`^(?:export\\s+)?type\\s+${escapeRegex(symbolName)}\\b`),
    new RegExp(`^(?:export\\s+)?interface\\s+${escapeRegex(symbolName)}\\b`),
    new RegExp(`^(?:export\\s+)?enum\\s+${escapeRegex(symbolName)}\\b`),
    new RegExp(`^import\\b.*\\b${escapeRegex(symbolName)}\\b`),
    // method definition inside a class
    new RegExp(`^(?:public|private|protected|static|async|readonly|\\s)*${escapeRegex(symbolName)}\\s*[(<]`),
  ];
  return defPatterns.some((p) => p.test(trimmed));
}

/**
 * Compute a weighted keyword score for an identifier doc against query terms.
 * Weights: name matches 0.6, signature matches 0.3, path matches 0.1
 */
function scoreIdentifier(queryTerms: string[], doc: IdentifierDoc): number {
  if (queryTerms.length === 0) return 0;

  const nameTerms = splitTerms(doc.name);
  const parentTerms = doc.parentName ? splitTerms(doc.parentName) : [];
  const allNameTerms = [...nameTerms, ...parentTerms];
  const sigTerms = splitTerms(doc.signature);
  const pathTerms = splitTerms(doc.relativePath);

  let nameScore = 0;
  let sigScore = 0;
  let pathScore = 0;

  for (const qt of queryTerms) {
    // Name matching (includes parent name)
    if (allNameTerms.some((nt) => nt.includes(qt) || qt.includes(nt))) {
      nameScore++;
    } else if (doc.name.toLowerCase().includes(qt)) {
      nameScore += 0.5;
    }

    // Signature matching
    if (sigTerms.some((st) => st.includes(qt) || qt.includes(st))) {
      sigScore++;
    }

    // Path matching
    if (pathTerms.some((pt) => pt.includes(qt) || qt.includes(pt))) {
      pathScore++;
    }
  }

  const n = queryTerms.length;
  return (nameScore / n) * 0.6 + (sigScore / n) * 0.3 + (pathScore / n) * 0.1;
}

/**
 * Find call sites for a symbol by scanning all file lines with a regex.
 * Skips the definition file+line and import lines.
 */
function findCallSites(
  symbolName: string,
  symbolPath: string,
  symbolLine: number,
  fileLines: Map<string, string[]>,
  limit: number,
): CallSite[] {
  const pattern = new RegExp(`\\b${escapeRegex(symbolName)}\\b`);
  const results: CallSite[] = [];

  for (const [relPath, lines] of fileLines) {
    for (let i = 0; i < lines.length; i++) {
      if (results.length >= limit) return results;

      const line = lines[i];
      if (!pattern.test(line)) continue;

      // Skip definition line in defining file
      if (relPath === symbolPath && i + 1 === symbolLine) continue;

      // Skip definition-style lines
      if (isDefinitionLine(line, symbolName)) continue;

      results.push({
        relativePath: relPath,
        lineNumber: i + 1,
        lineText: line.trim(),
      });
    }
  }

  return results;
}

/**
 * Format a line range as "L5-L10" or "L5".
 */
function formatLineRange(line: number, endLine: number): string {
  if (endLine > line) return `L${line}-L${endLine}`;
  return `L${line}`;
}

/**
 * Search identifiers across a project by keyword matching,
 * then trace call sites via regex scanning.
 */
export async function searchIdentifiers(options: SearchIdentifiersOptions): Promise<string> {
  const topK = options.topK ?? 5;
  const topCallsPerIdentifier = options.topCallsPerIdentifier ?? 10;
  const rootDir = options.rootDir;

  // 1. Walk project, analyze each file
  const entries = await walkDirectory({ rootDir, depthLimit: 0 });
  const files = entries.filter((e) => !e.isDirectory && isSupportedFile(e.path));

  const allDocs: IdentifierDoc[] = [];
  const fileLines = new Map<string, string[]>();

  for (const file of files) {
    try {
      // Read file contents for call-site scanning
      const content = await readFile(file.path, "utf-8");
      const lines = content.split("\n");
      fileLines.set(file.relativePath, lines);

      // Analyze symbols
      const analysis = await analyzeFile(file.path);
      const flat = flattenSymbols(analysis.symbols);

      for (const sym of flat) {
        allDocs.push({
          name: sym.name,
          kind: sym.kind,
          line: sym.line,
          endLine: sym.endLine,
          signature: sym.signature,
          parentName: sym.parentName,
          relativePath: file.relativePath,
        });
      }
    } catch {
      // Skip files that fail to parse or read
    }
  }

  // 2. Filter by includeKinds if specified
  let candidates = allDocs;
  if (options.includeKinds && options.includeKinds.length > 0) {
    const kindsSet = new Set(options.includeKinds.map((k) => k.toLowerCase()));
    candidates = allDocs.filter((d) => kindsSet.has(d.kind.toLowerCase()));
  }

  // 3. Split query and score
  const queryTerms = Array.from(new Set([
    ...splitTerms(options.query),
    ...options.query.toLowerCase().split(/\s+/).filter((t) => t.length > 1),
  ]));

  const scored = candidates
    .map((doc) => ({ doc, score: scoreIdentifier(queryTerms, doc) }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  // 4. Format output
  if (scored.length === 0) {
    return `No identifier matches for: "${options.query}"`;
  }

  const lines: string[] = [];
  lines.push(`${scored.length} identifier match${scored.length !== 1 ? "es" : ""} for: "${options.query}"\n`);

  for (let i = 0; i < scored.length; i++) {
    const { doc, score } = scored[i];
    const pct = Math.round(score * 100);
    const lineRange = formatLineRange(doc.line, doc.endLine);

    lines.push(`${i + 1}. ${doc.kind} ${doc.name} — ${doc.relativePath} (${lineRange})`);
    lines.push(`   Score: ${pct}%`);
    lines.push(`   Signature: ${doc.signature}`);

    // Find call sites
    const calls = findCallSites(
      doc.name,
      doc.relativePath,
      doc.line,
      fileLines,
      topCallsPerIdentifier,
    );

    if (calls.length > 0) {
      lines.push(`   Calls (${calls.length}):`);
      for (let j = 0; j < calls.length; j++) {
        const cs = calls[j];
        lines.push(`     ${j + 1}. ${cs.relativePath}:L${cs.lineNumber} ${cs.lineText}`);
      }
    } else {
      lines.push(`   Calls: none found`);
    }
    lines.push("");
  }

  return lines.join("\n");
}
