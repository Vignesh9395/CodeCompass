# CodeCompass

Structural Intelligence for AI Agents.

CodeCompass is an MCP server that gives AI agents structural awareness of large codebases. It combines Tree-sitter AST parsing (43 file extensions), import graph analysis, and keyword search to expose symbols, dependencies, and call sites. The calling agent handles all semantic reasoning -- CodeCompass has zero external LLM dependencies.

https://github.com/user-attachments/assets/a97a451f-c9b4-468d-b036-15b65fc13e79

## Tools

### Discovery

| Tool | Description |
| --- | --- |
| `get_context_tree` | Structural AST tree with file headers and symbol ranges. Dynamic token-aware pruning. |
| `get_file_skeleton` | Function signatures and type definitions with line ranges. API surface only. |
| `search_codebase` | Keyword search over headers/symbols, or compact file index for agent scanning. |
| `search_identifiers` | Identifier-level keyword search with ranked call sites and line numbers. |
| `codebase_overview` | Directory structure + import graph + dependency insights (hub files, leaf files, clusters). |

### Analysis

| Tool | Description |
| --- | --- |
| `get_blast_radius` | Trace every file and line where a symbol is imported or used. |
| `run_static_analysis` | Run native linters/compilers. Supports TypeScript, Python, Rust, Go. |

### Code Ops

| Tool | Description |
| --- | --- |
| `propose_commit` | Validate and write code with strict formatting rules. Creates shadow restore point. |
| `get_feature_hub` | Obsidian-style hub navigator with `[[wikilinks]]`. |

### Version Control

| Tool | Description |
| --- | --- |
| `list_restore_points` | List shadow restore points created by `propose_commit`. |
| `undo_change` | Restore files to state before an AI change. Does not affect git. |

## Setup

### Quick Start (npx / bunx)

No installation needed. No environment variables required. Add CodeCompass to your IDE MCP config.

For Claude Code, Cursor, and Windsurf, use `mcpServers`:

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

For VS Code (`.vscode/mcp.json`), use `servers`:

```json
{
  "servers": {
    "codecompass": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "codecompass"]
    }
  }
}
```

You can substitute `bunx codecompass` for `npx -y codecompass` in any of the above.

Or generate the MCP config file directly in your current directory:

```bash
npx -y codecompass init claude
bunx codecompass init cursor
```

Supported agent names: `claude`, `cursor`, `vscode`, `windsurf`.

Config file locations:

| IDE | Config File |
| --- | --- |
| Claude Code | `.mcp.json` |
| Cursor | `.cursor/mcp.json` |
| VS Code | `.vscode/mcp.json` |
| Windsurf | `.windsurf/mcp.json` |

### From Source

```bash
npm install
npm run build
```

```bash
node build/index.js                      # analyze current directory
node build/index.js /path/to/my-project  # analyze a specific project
```

## Architecture

Three layers built with TypeScript over stdio using the Model Context Protocol SDK:

**Core** (`src/core/`) -- Multi-language AST parsing (Tree-sitter, 43 file extensions), import graph analysis (TS/JS, Python, Rust, Go), gitignore-aware file walker, keyword index.

**Tools** (`src/tools/`) -- 11 MCP tools exposing structural and operational capabilities.

**Git** (`src/git/`) -- Shadow restore point system for undo without touching git history.

No external LLM dependencies. Zero configuration.

## Test

```bash
npm test
npm run test:demo
npm run test:all
```
