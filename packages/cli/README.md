# threadctx

**Claude Code that remembers, and knows what changed.** A memory per repository, recalled only when relevant and
checked against your code before use, plus a grade for what every coding agent is told.

```bash
npx threadctx setup   # installs the Claude Code plugin: checked memory + a status line at every session start
npx threadctx scan    # or just grade this repository's agent instructions
```

Cursor or VS Code (Copilot)? The same memory as an MCP server, in one click:

[![Add to Cursor](https://cursor.com/deeplink/mcp-install-dark.svg)](https://cursor.com/install-mcp?name=threadctx&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsInRocmVhZGN0eCIsIm1jcCIsIiR7d29ya3NwYWNlRm9sZGVyfSJdfQ%3D%3D)
[![Install in VS Code](https://img.shields.io/badge/VS_Code-Install_threadctx-0098FF?logo=visualstudiocode&logoColor=white)](https://insiders.vscode.dev/redirect/mcp/install?name=threadctx&config=%7B%22type%22%3A%22stdio%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22threadctx%22%2C%22mcp%22%2C%22%24%7BworkspaceFolder%7D%22%5D%7D)

**Your coding agents' instructions are stale, and copied across tools. See exactly what each agent is told, and fix it.**

Claude Code, Cursor, Copilot, Gemini CLI and Codex each read different files. In a benchmark of 210
public repositories, 48% of those with agent context keep instructions in the formats of two or more
tools (28% in two or more tool-specific formats). Those copies drift: they point at files that no
longer exist, repeat each other, and grow past what is worth loading on every session.

`threadctx` finds every agent context file in a repository (AGENTS.md, CLAUDE.md, Cursor rules,
Copilot instructions, GEMINI.md, skills, MCP configs), shows what each agent actually loads, and grades it A–F:

- **Drift:** dead paths, undefined scripts, the wrong package manager, outdated versions.
- **Duplication and waste:** the same instructions in several files, bloated always-loaded context.
- **Isolated copies:** tool-specific files that never see your shared AGENTS.md.
- **Conflicts:** AGENTS.md says `pnpm`, CLAUDE.md says `npm`.
- **Injection risks:** hidden Unicode, curl-pipe-to-shell, secrets in context, unpinned MCP servers.

It runs locally and offline. No account, and your code never leaves your machine.

```bash
npx threadctx scan
```

```text
CLAUDE.md
   2: blocker Conflicting package manager: CLAUDE.md says npm, AGENTS.md:2 says pnpm. Agents reading different files will do different things. CTX-C001
   2: warning `npm install` uses npm, but pnpm-lock.yaml says this repository uses pnpm. CTX-D003 [fixable]
   3: warning `npm run build` uses npm, but pnpm-lock.yaml says this repository uses pnpm. CTX-D003 [fixable]
   4: blocker Contains 1 invisible or bidirectional character (U+200B). Reviewers cannot see what the agent reads. CTX-X001 [fixable]

Grade F (40/100)  2 blockers, 2 warnings, 0 info
3 findings can be fixed automatically: threadctx fix
```

## What each agent loads

```bash
npx threadctx explain src/payments/refund.ts          # every tool, in precedence order
npx threadctx diff --path src/payments                 # where the agents disagree
```

## Fix

```bash
npx threadctx fix            # print safe fixes as a patch
npx threadctx fix --apply    # write them (never commits)
npx threadctx fix --pr       # open a pull request with them (uses your git and gh)
```

## Checked memory

Agents forget everything between sessions, and the notes they keep go stale. threadctx gives them a
memory per repository and **checks every entry against the code before the agent sees it**:

- an entry naming a file or script that no longer exists is marked *may be stale*;
- an entry that contradicts the instruction files or the lockfile is marked *conflicts with repo*;
- an entry with a secret or an unsafe instruction is withheld (and refused when written);
- expired, superseded and unreviewed entries are hidden or flagged.

```bash
npx threadctx setup                                 # Claude Code: plugin with memory tools, session-start line, /memory-review
npx -y threadctx mcp                                # any other MCP client: memory_query, memory_write, memory_review + checks
npx threadctx memory list                           # what is stored, with each check result
npx threadctx memory check --team                   # CI: fail if team memory no longer matches the code
```

Personal memory stays on your machine (`~/.threadctx/local.json`, the same file threadctx-mcp's local
mode uses, so existing notes carry over). Team memory is `.threadctx/memory.json` in the repository:
shared through git and reviewed in pull requests, with no server. Checks cover files, scripts, commands,
package manager, runtime versions and secrets in the repository; claims about outside systems are not verified.

The Claude Code plugin opens each session with one line: your grade, the tokens your instruction files cost
every session and how many are duplicated, and memory health. Turn it off with `sessionStart: { announce: false }`
in `.threadctx/config.yaml` or `THREADCTX_ANNOUNCE=0`.

## Keep it fixed

```bash
npx threadctx init --pr      # pull request adding the GitHub Action check and a live README badge
```

## Audit a whole organisation, with compliance evidence

```bash
npx threadctx audit --org your-org
```

Free: the fleet grade, headline findings and how many AI-governance controls are met. With a
[licence](https://threadctx.dev/pricing): a full report, CSV and JSON, and an evidence pack for security
and auditors, with 8 controls cross-referenced to SOC 2, ISO/IEC 27001, ISO/IEC 42001 and NIST AI RMF, and an
inventory of every agent instruction file and MCP server. Everything is generated on your machine.
[See the controls](https://threadctx.dev/security).

## In CI

```bash
npx threadctx scan --format sarif --output threadctx.sarif   # upload to GitHub code scanning
npx threadctx scan --fail-on warning                         # exit 1 on warnings or worse
```

Exit codes: `0` passed · `1` findings at or above the threshold · `2` usage or config error.

## Configure

`.threadctx/config.yaml`:

```yaml
failOn: blocker
budgets: { default: 5000, claude-code: 8000 }   # estimated always-loaded tokens per tool
rules:
  CTX-B003: off
suppress:
  - rule: CTX-D001
    path: "docs/**"
    reason: docs describe a sibling repository
    expires: 2026-12-31
```

Inline: `<!-- ctx-ignore CTX-D001: generated at build time -->` (a reason is required).

Add your own rules with YAML [rule packs](docs/extending.md).

## Principles

- **Precision over recall.** A false positive is a bug. Each rule's false-positive rate is
  measured on a public benchmark corpus.
- **Remove, don't add.** threadctx never writes context with an LLM; it shrinks and corrects it.
- **Declared, not observed.** `explain` shows what a correctly behaving tool loads, according
  to its docs as of the verification date in `threadctx tools`. The Claude Code adapter is also
  checked against the real tool (`fixtures/oracle`).
- **Offline by default.** No network access, no telemetry.

Rules: `npx threadctx rules` · Adapters: `npx threadctx tools` · Licence: Apache-2.0
