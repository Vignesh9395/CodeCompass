#!/usr/bin/env node
// CodeCompass MCP - Structural intelligence for AI agents
// AST parsing, import graph, keyword search, blast radius, commit gatekeeper

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { mkdir, writeFile } from "fs/promises";
import { dirname, resolve } from "path";
import { z } from "zod";
import { getContextTree } from "./tools/context-tree.js";
import { getFileSkeleton } from "./tools/file-skeleton.js";
import { searchCodebase } from "./tools/search-codebase.js";
import { searchIdentifiers } from "./tools/search-identifiers.js";
import { getCodebaseOverview } from "./tools/codebase-overview.js";
import { getBlastRadius } from "./tools/blast-radius.js";
import { runStaticAnalysis } from "./tools/static-analysis.js";
import { proposeCommit } from "./tools/propose-commit.js";
import { listRestorePoints, restorePoint } from "./git/shadow.js";
import { getFeatureHub } from "./tools/feature-hub.js";

type AgentTarget = "claude" | "cursor" | "vscode" | "windsurf";

const AGENT_CONFIG_PATH: Record<AgentTarget, string> = {
  claude: ".mcp.json",
  cursor: ".cursor/mcp.json",
  vscode: ".vscode/mcp.json",
  windsurf: ".windsurf/mcp.json",
};

const passthroughArgs = process.argv.slice(2);
const ROOT_DIR = passthroughArgs[0] && passthroughArgs[0] !== "init"
  ? resolve(passthroughArgs[0])
  : process.cwd();

function parseAgentTarget(input?: string): AgentTarget {
  const normalized = (input ?? "claude").toLowerCase();
  if (normalized === "claude" || normalized === "claude-code") return "claude";
  if (normalized === "cursor") return "cursor";
  if (normalized === "vscode" || normalized === "vs-code" || normalized === "vs") return "vscode";
  if (normalized === "windsurf") return "windsurf";
  throw new Error(`Unsupported coding agent \"${input}\". Use one of: claude, cursor, vscode, windsurf.`);
}

function parseRunner(args: string[]): "npx" | "bunx" {
  const explicit = args.find((arg) => arg.startsWith("--runner="));
  if (explicit) {
    const value = explicit.split("=")[1];
    if (value === "npx" || value === "bunx") return value;
    throw new Error(`Unsupported runner \"${value}\". Use --runner=npx or --runner=bunx.`);
  }
  const runnerFlagIndex = args.findIndex((arg) => arg === "--runner");
  if (runnerFlagIndex >= 0) {
    const value = args[runnerFlagIndex + 1];
    if (value === "npx" || value === "bunx") return value;
    throw new Error(`Unsupported runner \"${value}\". Use --runner=npx or --runner=bunx.`);
  }
  const userAgent = (process.env.npm_config_user_agent ?? "").toLowerCase();
  const execPath = (process.env.npm_execpath ?? "").toLowerCase();
  if (userAgent.includes("bun/") || execPath.includes("bun")) return "bunx";
  return "npx";
}

function buildMcpConfig(runner: "npx" | "bunx") {
  const commandArgs = runner === "npx" ? ["-y", "codecompass"] : ["codecompass"];
  return JSON.stringify(
    {
      mcpServers: {
        codecompass: {
          command: runner,
          args: commandArgs,
        },
      },
    },
    null,
    2,
  );
}

async function runInitCommand(args: string[]) {
  const nonFlags = args.filter((arg) => !arg.startsWith("--"));
  const target = parseAgentTarget(nonFlags[0]);
  const runner = parseRunner(args);
  const outputPath = resolve(process.cwd(), AGENT_CONFIG_PATH[target]);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${buildMcpConfig(runner)}\n`, "utf8");
  console.error(`CodeCompass initialized for ${target} using ${runner}.`);
  console.error(`Wrote MCP config: ${outputPath}`);
}

const server = new McpServer({
  name: "codecompass",
  version: "0.1.0",
}, {
  capabilities: { logging: {} },
});

server.tool(
  "get_context_tree",
  "Get the structural tree of the project with file headers, function names, classes, enums, and line ranges. " +
  "Automatically reads 2-line headers for file purpose. Dynamic token-aware pruning: " +
  "Level 2 (deep symbols) -> Level 1 (headers only) -> Level 0 (file names only) based on project size.",
  {
    target_path: z.string().optional().describe("Specific directory or file to analyze (relative to project root). Defaults to root."),
    depth_limit: z.number().optional().describe("How many folder levels deep to scan. Use 1-2 for large projects."),
    include_symbols: z.boolean().optional().describe("Include function/class/enum names in the tree. Defaults to true."),
    max_tokens: z.number().optional().describe("Maximum tokens for output. Auto-prunes if exceeded. Default: 20000."),
  },
  async ({ target_path, depth_limit, include_symbols, max_tokens }) => ({
    content: [{
      type: "text" as const,
      text: await getContextTree({
        rootDir: ROOT_DIR,
        targetPath: target_path,
        depthLimit: depth_limit,
        includeSymbols: include_symbols,
        maxTokens: max_tokens,
      }),
    }],
  }),
);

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
    content: [{
      type: "text" as const,
      text: await searchCodebase({ rootDir: ROOT_DIR, query, index, maxTokens: max_tokens, topK: top_k }),
    }],
  }),
);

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
    content: [{
      type: "text" as const,
      text: await searchIdentifiers({ rootDir: ROOT_DIR, query, topK: top_k, topCallsPerIdentifier: top_calls_per_identifier, includeKinds: include_kinds }),
    }],
  }),
);

server.tool(
  "get_file_skeleton",
  "Get detailed function signatures, class methods, and type definitions of a specific file WITHOUT reading the full body. " +
  "Shows the API surface: function names, parameters, return types, and line ranges. Perfect for understanding how to use code without loading it all.",
  {
    file_path: z.string().describe("Path to the file to inspect (relative to project root)."),
  },
  async ({ file_path }) => ({
    content: [{
      type: "text" as const,
      text: await getFileSkeleton({ rootDir: ROOT_DIR, filePath: file_path }),
    }],
  }),
);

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
    content: [{
      type: "text" as const,
      text: await getCodebaseOverview({ rootDir: ROOT_DIR, targetPath: target_path, maxTokens: max_tokens, showImports: show_imports, showInsights: show_insights }),
    }],
  }),
);

server.tool(
  "get_blast_radius",
  "Before deleting or modifying code, check the BLAST RADIUS. Traces every file and line where a specific symbol " +
  "(function, class, variable) is imported or used. Prevents orphaned code. Also warns if usage count is low (candidate for inlining).",
  {
    symbol_name: z.string().describe("The function, class, or variable name to trace across the codebase."),
    file_context: z.string().optional().describe("The file where the symbol is defined. Excludes the definition line from results."),
  },
  async ({ symbol_name, file_context }) => ({
    content: [{
      type: "text" as const,
      text: await getBlastRadius({ rootDir: ROOT_DIR, symbolName: symbol_name, fileContext: file_context }),
    }],
  }),
);

server.tool(
  "run_static_analysis",
  "Run the project's native linter/compiler to find unused variables, dead code, type errors, and syntax issues. " +
  "Delegates detection to deterministic tools instead of LLM guessing. Supports TypeScript, Python, Rust, Go.",
  {
    target_path: z.string().optional().describe("Specific file or folder to lint (relative to root). Omit for full project."),
  },
  async ({ target_path }) => ({
    content: [{
      type: "text" as const,
      text: await runStaticAnalysis({ rootDir: ROOT_DIR, targetPath: target_path }),
    }],
  }),
);

server.tool(
  "propose_commit",
  "The ONLY way to write code. Validates the code against strict rules before saving: " +
  "2-line header comments, no inline comments, max nesting depth, max file length. " +
  "Creates a shadow restore point before writing. REJECTS code that violates formatting rules.",
  {
    file_path: z.string().describe("Where to save the file (relative to project root)."),
    new_content: z.string().describe("The complete file content to save."),
  },
  async ({ file_path, new_content }) => ({
    content: [{
      type: "text" as const,
      text: await proposeCommit({ rootDir: ROOT_DIR, filePath: file_path, newContent: new_content }),
    }],
  }),
);

server.tool(
  "list_restore_points",
  "List all shadow restore points created by propose_commit. Each point captures the file state before the AI made changes. " +
  "Use this to find a restore point ID for undoing a bad change.",
  {},
  async () => {
    const points = await listRestorePoints(ROOT_DIR);
    if (points.length === 0) return { content: [{ type: "text" as const, text: "No restore points found." }] };

    const lines = points.map((p) =>
      `${p.id} | ${new Date(p.timestamp).toISOString()} | ${p.files.join(", ")} | ${p.message}`,
    );
    return { content: [{ type: "text" as const, text: `Restore Points (${points.length}):\n\n${lines.join("\n")}` }] };
  },
);

server.tool(
  "undo_change",
  "Restore files to their state before a specific AI change. Uses the shadow restore point system. " +
  "Does NOT affect git history. Call list_restore_points first to find the point ID.",
  {
    point_id: z.string().describe("The restore point ID (format: rp-timestamp-hash). Get from list_restore_points."),
  },
  async ({ point_id }) => {
    const restored = await restorePoint(ROOT_DIR, point_id);
    return {
      content: [{
        type: "text" as const,
        text: restored.length > 0
          ? `Restored ${restored.length} file(s):\n${restored.join("\n")}`
          : "No files were restored. The backup may be empty.",
      }],
    };
  },
);

server.tool(
  "get_feature_hub",
  "Obsidian-style feature hub navigator. Hub files are .md files containing [[path/to/file]] wikilinks that act as a Map of Content. " +
  "Modes: (1) No args = list all hubs, (2) hub_path or feature_name = show hub with bundled skeletons of all linked files, " +
  "(3) show_orphans = find files not linked to any hub. Prevents orphaned code and enables graph-based codebase navigation.",
  {
    hub_path: z.string().optional().describe("Path to a specific hub .md file (relative to root)."),
    feature_name: z.string().optional().describe("Feature name to search for. Finds matching hub file automatically."),
    show_orphans: z.boolean().optional().describe("If true, lists all source files not linked to any feature hub."),
  },
  async ({ hub_path, feature_name, show_orphans }) => ({
    content: [{
      type: "text" as const,
      text: await getFeatureHub({
        rootDir: ROOT_DIR,
        hubPath: hub_path,
        featureName: feature_name,
        showOrphans: show_orphans,
      }),
    }],
  }),
);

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

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
