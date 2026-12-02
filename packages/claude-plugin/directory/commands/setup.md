---
description: Install threadctx's full Claude Code plugin (memory as MCP tools and a status line at every session start) from threadctx's own marketplace.
---

# Full threadctx setup

This listing runs threadctx through commands you approve. The full plugin, installed from threadctx's own marketplace (github.com/threadctx-dev/claude-plugin), adds:

- memory as MCP tools (`memory_query`, `memory_write`, `memory_review`) that Claude calls without a command each time;
- a status line at the start of every session: context grade, tokens your instruction files cost, memory health.

It runs a SessionStart hook and a local MCP server (`npx threadctx`), which is why it is not part of this listing.

Explain this to the user in two sentences and ask whether to install it. Only if they agree, run `npx -y threadctx setup` with the Bash tool and show its output. Tell them to start a new session afterwards, and that they can then uninstall this listing's plugin, since the full plugin includes everything in it.
