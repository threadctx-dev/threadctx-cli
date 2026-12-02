---
description: "Review this repository's memory, show entries that no longer match the code, and fix them with the user."
allowed-tools: mcp__threadctx__memory_query, mcp__threadctx__memory_review, mcp__threadctx__memory_write, Bash(npx -y threadctx@0.6.3 memory list:*), Bash(npx -y threadctx@0.6.3 memory check:*)
---

# Review memory

1. Run `npx -y threadctx@0.6.3 memory check` and show the result: entries that may be stale, conflict with the repository, or were withheld as unsafe.
2. For each one, read the files it mentions and say whether it is still true.
3. Ask the user before changing anything. Then use `memory_review` (`renew` if still true, `forget` if wrong) or `memory_write` with `supersedes` to correct it.
4. Finish with `npx -y threadctx@0.6.3 memory list` so the user sees the result.
