---
name: checked-memory
description: Remember fixes, decisions and gotchas for this repository across sessions, and only trust memories that still match the code. Use before starting non-trivial work, after resolving a non-obvious bug or making a decision, when the user says "remember this" or "last time we", and when a memory looks out of date.
---

# Checked memory

threadctx keeps a memory for each repository and checks every entry against the code before you read it. It runs on the user's machine through `npx threadctx` (Node 20+). Run these commands with the Bash tool from the repository root; the user approves them like any other command.

## Before non-trivial work

```bash
npx -y threadctx@0.6.4 memory query "<what you are about to do>"
```

Each entry is labelled:

- **checked**: its files, scripts, commands, package manager and runtime versions match the repository. Claims about outside systems (deployments, accounts, people) are not verified, so treat those as hints.
- **may be stale**: it names a file or script that no longer exists. Verify before relying on it.
- **conflicts with repo**: it contradicts the instruction files or the lockfile. The repository wins; tell the user.
- **review due**: older than 90 days without review.

Entries with secrets or unsafe instructions are withheld; expired and superseded entries are hidden.

## After a non-obvious fix or decision

```bash
npx -y threadctx@0.6.4 memory add "<what happened, why, and which files are involved>"
```

One fact per entry, written so a future session can act on it and threadctx can check it later. Never store secrets; they are refused. Add `--team` only for facts every teammate needs: it writes `.threadctx/memory.json` in the repository, which the user should commit so it is reviewed like code.

## Keeping memory true

When a flagged entry is confirmed, run `npx -y threadctx@0.6.4 memory renew <id>`. When it is wrong, run `npx -y threadctx@0.6.4 memory forget <id>` and add a corrected entry. Do not leave known-wrong entries in place.

## If the user wants this automatic

`/threadctx:setup` installs threadctx's full Claude Code plugin from its own marketplace: the same memory as MCP tools, and a status line at the start of every session.
