---
description: Grade this repository's agent instructions (CLAUDE.md, AGENTS.md, Cursor, Copilot, Gemini, MCP configs) and list what is wrong.
---

# Check agent context

Run `npx -y threadctx@0.6.4 scan` in the repository root with the Bash tool and report the result:

- Lead with the grade, the number of blockers and warnings, and the tokens each agent loads every session.
- List each blocker and warning with its file and line, and what to change. Quote nothing you did not read.
- If findings are fixable, say that `npx threadctx fix` previews the fixes and `npx threadctx fix --apply` writes them (never commits).

If the user declines the command or Node 20+ is not available, say so, then read the instruction files yourself (CLAUDE.md, AGENTS.md, .cursor/rules/*.mdc, .github/copilot-instructions.md, GEMINI.md, .mcp.json) and point out paths that do not exist, scripts not defined in package.json, instructions that conflict or repeat across files, and anything that looks like a secret. Say that this manual review is less thorough than the scan.
