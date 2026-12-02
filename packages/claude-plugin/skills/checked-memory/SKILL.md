---
name: checked-memory
description: Remember fixes, decisions and gotchas for this repository across sessions, and only trust memories that still match the code. Use before starting non-trivial work, after resolving a non-obvious bug or making a decision, when the user says "remember this" or "last time we", and when a memory looks out of date.
---

# Checked memory

threadctx keeps memory for each repository and checks every entry against the code before you see it.

## Before non-trivial work

Call `memory_query` with a short description of the task. Each entry is labelled:

- **checked**: its files, scripts, commands, package manager and runtime versions match the repository. Claims about outside systems (deployments, accounts, people) are not verified, so treat those as hints.
- **may be stale**: it names a file or script that no longer exists. Verify before relying on it.
- **conflicts with repo**: it contradicts the instruction files or the lockfile. The repository wins; tell the user.
- **review due**: older than 90 days without review.

Entries with secrets or unsafe instructions are withheld, and expired or superseded entries are hidden.

## After a non-obvious fix or decision

Call `memory_write`. Write what happened, why, and which files are involved, so a future session can act on it and threadctx can check it later. One fact per entry. Never store secrets; they are refused.

- `scope: "team"` writes `.threadctx/memory.json` in the repository. Use it only for facts every teammate needs, and remind the user to commit it so it is reviewed like code.
- `expires_in_days` for temporary facts, such as a workaround until a fix ships.
- `supersedes: <id>` when the new entry corrects an older one.

## Keeping memory true

When you confirm a flagged entry is still right, call `memory_review` with `renew`. When it is wrong, call `memory_write` with `supersedes`, or `memory_review` with `forget`. Do not leave known-wrong entries in place.
