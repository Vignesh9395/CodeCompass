# CodeCompass Design Doc

Forked from Context+ — strip Ollama, add import graph, let the agent handle semantics.

## Core Insight

The calling agent (Claude, GPT-4, etc.) IS the semantic engine. An MCP server should provide structured, token-efficient data — not duplicate semantic reasoning with an inferior local model. CodeCompass is a structural intelligence layer: AST parsing, import graph topology, symbol indexing, and compact data formatting. Zero LLM dependency.

## What Changes from Context+

### Removed

- `ollama` npm dependency
- `ml-matrix` npm dependency
- `src/core/embeddings.ts` — Ollama embedding engine
- `src/core/embedding-tracker.ts` — file watcher for embedding refresh
- `src/core/clustering.ts` — spectral clustering on vectors
- `src/tools/semantic-navigate.ts` — replaced by `codebase-overview.ts`
- `src/tools/semantic-search.ts` — replaced by `search-codebase.ts`
- `src/tools/semantic-identifiers.ts` — replaced by `search-identifiers.ts`
- All `OLLAMA_*` and `CONTEXTPLUS_EMBED_*` environment variables
- `.mcp_data/` embedding caches

### Added

- `src/core/imports.ts` — import graph parser (regex-based, multi-language)
- `src/tools/search-codebase.ts` — keyword search + file index
- `src/tools/search-identifiers.ts` — keyword identifier search + call-site tracer
- `src/tools/codebase-overview.ts` — directory + import graph navigator

### Kept Unchanged

- `src/core/parser.ts` — AST parsing (tree-sitter + regex fallback)
- `src/core/tree-sitter.ts` — WASM grammar loader
- `src/core/walker.ts` — gitignore-aware traversal
- `src/core/hub.ts` — wikilink parser
- `src/tools/context-tree.ts` — structural AST tree
- `src/tools/file-skeleton.ts` — function signatures
- `src/tools/blast-radius.ts` — symbol usage tracer
- `src/tools/static-analysis.ts` — linter/compiler runner
- `src/tools/propose-commit.ts` — code gatekeeper
- `src/tools/feature-hub.ts` — Obsidian-style navigator
- `src/git/shadow.ts` — shadow restore points

## Tool Designs

### search_codebase (replaces semantic_code_search)

Two modes in one tool.

**Mode 1 — Keyword search** (when `query` is provided):
- Grep-style search across file headers, symbol names, signatures, file paths
- CamelCase/snake_case splitting for fuzzy term matching
- Returns matched files with: path, header, matched symbols + line ranges
- Fast, precise, no ranking ambiguity

**Mode 2 — File index** (when `query` is omitted or `index: true`):
- Compact one-line-per-file index: `path | header | top 3 symbols`
- Token-aware: auto-truncates to fit within `max_tokens` budget
- The agent scans this and decides what's relevant semantically

Schema:
```
search_codebase(
  query?: string,
  index?: boolean,
  max_tokens?: number,  // default: 15000
  top_k?: number        // default: 10, keyword mode only
)
```

### search_identifiers (replaces semantic_identifier_search)

Find function/class/variable definitions and their call sites by keyword matching.

1. Build identifier index via AST parsing (analyzeFile + flattenSymbols)
2. Match query terms against identifier names, signatures, parent names
3. For each match, run regex call-site tracer (ported from existing code, lines 257-345)
4. Rank call sites by keyword relevance

Schema:
```
search_identifiers(
  query: string,
  top_k?: number,                     // default: 5
  top_calls_per_identifier?: number,  // default: 10
  include_kinds?: string[]            // e.g. ["function", "class"]
)
```

### codebase_overview (replaces semantic_navigate)

Three layers of information combined into one output.

**Layer 1 — Directory-grouped file index:**
- Files grouped by directory, each showing: path | header | top 3 symbols
- Uses existing walkDirectory + analyzeFile + extractHeader

**Layer 2 — Import graph:**
- Parse import/require/use statements from every file (regex-based, per language)
- Resolve relative paths to project files, ignore external packages
- Output as adjacency list: `file → [files it imports]`
- Supported languages: TS/JS, Python, Rust, Go

**Layer 3 — Dependency insights:**
- Hub files: most imported (core infrastructure)
- Leaf files: import others but nothing imports them (entry points)
- Tight clusters: groups of files that heavily import each other

Schema:
```
codebase_overview(
  target_path?: string,
  max_tokens?: number,     // default: 20000
  show_imports?: boolean,  // default: true
  show_insights?: boolean  // default: true
)
```

## New Module: src/core/imports.ts

Regex-based import parser for multiple languages:

- **TS/JS:** `import ... from "..."` / `require("...")`
- **Python:** `from ... import` / `import ...`
- **Rust:** `use ...` / `mod ...`
- **Go:** `import "..."`

Resolves relative paths to actual project files. Ignores external packages (node_modules, stdlib, crate registry).

Exports:
- `buildImportGraph(rootDir)` → `Map<string, string[]>` adjacency list
- `getHubFiles(graph, threshold)` → files imported by many others
- `getLeafFiles(graph)` → files nothing imports
- `getClusteredFiles(graph)` → groups of tightly coupled files

## Renamed Artifacts

- npm package: `codecompass`
- Binary: `codecompass`
- MCP server name: `codecompass`
- Config key: `codecompass`

## Updated Tool Table (11 tools)

### Discovery
| Tool | Description |
|---|---|
| `get_context_tree` | Structural AST tree with file headers and symbol ranges. Dynamic pruning. |
| `get_file_skeleton` | Function signatures and type definitions with line ranges. |
| `search_codebase` | Keyword search over headers/symbols, or full file index for agent scanning. |
| `search_identifiers` | Identifier-level keyword search with ranked call sites and line numbers. |
| `codebase_overview` | Directory structure + import graph + dependency insights. |

### Analysis
| Tool | Description |
|---|---|
| `get_blast_radius` | Trace every file and line where a symbol is imported or used. |
| `run_static_analysis` | Run native linters/compilers. Supports TypeScript, Python, Rust, Go. |

### Code Ops
| Tool | Description |
|---|---|
| `propose_commit` | Validate and write code with strict formatting rules. Shadow restore point. |
| `get_feature_hub` | Obsidian-style hub navigator with wikilinks. |

### Version Control
| Tool | Description |
|---|---|
| `list_restore_points` | List shadow restore points created by propose_commit. |
| `undo_change` | Restore files to state before an AI change. Does not affect git. |

## Setup (simplified)

```json
{
  "mcpServers": {
    "codecompass": {
      "command": "npx",
      "args": ["-y", "codecompass"]
    }
  }
}
```

Zero configuration. No Ollama. No API keys. No GPU.
