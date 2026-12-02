// `threadctx memory …` and `threadctx session-start` (the Claude Code SessionStart hook).
import { realpathSync } from "node:fs";
import { getAdapter } from "@threadctx/adapters";
import { openRepo } from "@threadctx/discovery";
import { loadConfig, scan, type ScanResult } from "@threadctx/rules";
import { answerQuery, formatEntry, MemoryStore, short, TEAM_FILE, type CheckedEntry } from "./memory.js";
import { gitRoot } from "./git.js";

interface IoLike { cwd: string; env: NodeJS.ProcessEnv; stdout: (s: string) => void; now: () => Date }

export class MemoryUsageError extends Error {}

const MEMORY_HELP = `threadctx memory — checked memory for coding agents

  threadctx memory list [--all]       Entries for this repository with their check result
                                      (--all includes expired and superseded ones)
  threadctx memory check [--team]     Check every entry against the repository; exit 1 if any is
                                      stale, conflicting or unsafe (--team: only ${TEAM_FILE}, for CI)
  threadctx memory query <task>       The checked entries relevant to a task, best first
  threadctx memory add <text> [--team]  Save a memory (personal by default; --team writes ${TEAM_FILE})
  threadctx memory renew <id>         Confirm an entry is still true
  threadctx memory forget <id>        Stop serving an entry
  threadctx memory supersede <old-id> <new-id>
                                      The newer entry replaces the older one

Agents use the same store through the MCP server (threadctx mcp): memory_query, memory_write, memory_review.
Personal entries live in ~/.threadctx/local.json (shared with threadctx-mcp local mode).
`;

function rootOf(io: IoLike): string {
  return gitRoot(io.cwd) ?? realpathSync(io.cwd);
}

const store = (io: IoLike) => new MemoryStore({ root: rootOf(io), env: io.env, now: io.now });

function summary(entries: CheckedEntry[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of entries) out[e.check.verdict] = (out[e.check.verdict] ?? 0) + 1;
  return out;
}

export function cmdMemory(args: string[], flags: { team?: boolean; all?: boolean; json?: boolean }, io: IoLike): number {
  const [sub, ...rest] = args;
  const s = store(io);
  switch (sub) {
    case undefined:
    case "help":
      io.stdout(MEMORY_HELP);
      return 0;
    case "list":
    case "check": {
      let entries = s.checked();
      if (flags.team) entries = entries.filter((e) => e.scope === "team");
      const shown = sub === "list" && !flags.all ? entries.filter((e) => e.check.verdict !== "expired" && e.check.verdict !== "superseded") : entries;
      const bad = entries.filter((e) => ["stale", "conflict", "unsafe"].includes(e.check.verdict));
      if (flags.json) {
        io.stdout(`${JSON.stringify({ repo: s.repo, entries: shown.map((e) => ({ id: e.id, scope: e.scope, content: e.content, created_at: e.created_at, verdict: e.check.verdict, serve: e.check.serve, reasons: e.check.reasons })) }, null, 2)}\n`);
      } else {
        const c = summary(entries);
        io.stdout(`Memory for ${s.repo}: ${entries.length} entr${entries.length === 1 ? "y" : "ies"}${Object.keys(c).length ? ` (${Object.entries(c).map(([k, n]) => `${n} ${k}`).join(", ")})` : ""}\n`);
        for (const e of sub === "check" ? bad : shown) io.stdout(`${formatEntry(e)}\n`);
        if (sub === "check" && bad.length === 0) io.stdout("All entries match the repository.\n");
        if (bad.length) io.stdout(`\nFix with: threadctx memory renew <id> (still true) or threadctx memory forget <id> (wrong).\n`);
      }
      return sub === "check" && bad.length ? 1 : 0;
    }
    case "query": {
      const task = rest.join(" ").trim();
      if (!task) throw new MemoryUsageError("usage: threadctx memory query <what you are about to do>");
      io.stdout(`${answerQuery(s, task).text.trimEnd()}\n`);
      return 0;
    }
    case "add": {
      const text = rest.join(" ").trim();
      if (!text) throw new MemoryUsageError("usage: threadctx memory add <text> [--team]");
      const { entry, check } = s.write({ content: text, scope: flags.team ? "team" : "personal" });
      io.stdout(`Stored ${entry.scope} memory ${short(entry.id)}${entry.scope === "team" ? ` in ${TEAM_FILE}: commit .threadctx/ to share it` : ""}.\n`);
      if (check.reasons.length && check.verdict !== "review-due") io.stdout(`Warning: ${check.reasons.map((r) => `${r.ruleId}: ${r.message}`).join(" | ")}\n`);
      return 0;
    }
    case "supersede": {
      if (!rest[0] || !rest[1]) throw new MemoryUsageError("usage: threadctx memory supersede <old-id> <new-id>");
      const e = s.supersede(rest[0], rest[1]);
      io.stdout(`${short(e.id)} is now superseded by ${short(e.superseded_by!)} and will no longer be served.\n`);
      return 0;
    }
    case "renew":
    case "forget": {
      if (!rest[0]) throw new MemoryUsageError(`usage: threadctx memory ${sub} <id>`);
      const e = sub === "renew" ? s.renew(rest[0]) : s.forget(rest[0]);
      io.stdout(`${sub === "renew" ? "Renewed" : "Forgot"} ${short(e.id)}.\n`);
      return 0;
    }
    default:
      throw new MemoryUsageError(`unknown memory command '${sub}'. Run 'threadctx memory help'.`);
  }
}

const fmt = (n: number) => n.toLocaleString("en-US");

/** Short status for the start of a session: what the agent loads, what is wrong with it, and memory health. */
export function sessionStartText(root: string, result: ScanResult, entries: CheckedEntry[], repo: string, tool = "claude-code"): string {
  const label = getAdapter(tool)?.label.split(" (")[0] ?? tool;
  const t = result.tools.find((x) => x.id === tool);
  const open = result.findings.filter((f) => !f.suppressed);
  const loaded = new Set(t?.alwaysLoaded ?? []);
  const inLoaded = open.filter((f) => loaded.has(f.path) && f.severity !== "info");
  const wasted = open.filter((f) => loaded.has(f.path)).reduce((n, f) => n + (f.wasteTokens ?? 0), 0);
  const lines = [`threadctx: agent context grade ${result.grade} (${result.score}/100) for ${repo}.`];
  if (t && t.alwaysLoaded.length) {
    let s = `${label} loads ${t.alwaysLoaded.length} instruction file${t.alwaysLoaded.length === 1 ? "" : "s"} every session (≈${fmt(t.alwaysTokenEstimate)} tokens)`;
    if (wasted) s += `, ≈${fmt(wasted)} of them duplicated`;
    if (inLoaded.length) s += `; ${inLoaded.length} problem${inLoaded.length === 1 ? "" : "s"}: ${[...new Set(inLoaded.map((f) => f.title.toLowerCase()))].slice(0, 3).join("; ")}`;
    lines.push(`${s}.`);
  } else {
    lines.push(`${label} loads no instruction files here. \`npx threadctx init\` creates a starting AGENTS.md.`);
  }
  const blockers = open.filter((f) => f.severity === "blocker");
  if (blockers.length) lines.push(`${blockers.length} blocker${blockers.length === 1 ? "" : "s"} (${[...new Set(blockers.map((f) => f.ruleId))].join(", ")}): treat the affected instructions with care and suggest running \`npx threadctx scan\`.`);
  if (entries.length) {
    const c = summary(entries);
    const served = entries.filter((e) => e.check.serve).length;
    const parts = [`${served} served`];
    for (const [k, word] of [["stale", "may be stale"], ["conflict", "conflict with the repo"], ["review-due", "due for review"], ["unsafe", "withheld as unsafe"]] as const) if (c[k]) parts.push(`${c[k]} ${word}`);
    lines.push(`Checked memory: ${entries.length} entr${entries.length === 1 ? "y" : "ies"} (${parts.join(", ")}). Call memory_query before non-trivial work and memory_write after a non-obvious fix.`);
  } else {
    lines.push("Checked memory is empty for this repository. After a non-obvious fix or decision, call memory_write so the next session starts with it.");
  }
  void root;
  return `${lines.join("\n")}\n`;
}

/**
 * One line for the person: what the session-start text tells the model, in plain words, with the command to run
 * when something needs doing. Hidden entries (superseded, expired) are not counted: that is housekeeping, not news.
 */
export function sessionStartBanner(result: ScanResult, entries: CheckedEntry[], tool = "claude-code"): string {
  const t = result.tools.find((x) => x.id === tool);
  const open = result.findings.filter((f) => !f.suppressed);
  const loaded = new Set(t?.alwaysLoaded ?? []);
  const wasted = open.filter((f) => loaded.has(f.path)).reduce((n, f) => n + (f.wasteTokens ?? 0), 0);
  const blockers = open.filter((f) => f.severity === "blocker").length;
  const parts = [`threadctx · context ${result.grade} (${result.score}/100)`];
  if (t && t.alwaysLoaded.length) {
    let tokens = `${fmt(t.alwaysTokenEstimate)} tokens/session`;
    if (wasted) tokens += `, ${fmt(wasted)} duplicated`;
    if (wasted || blockers) tokens += ` → /context-check`;
    parts.push(tokens);
  }
  if (blockers) parts.push(`${blockers} blocker${blockers === 1 ? "" : "s"}`);
  const served = entries.filter((e) => e.check.serve);
  if (served.length) {
    const review = served.filter((e) => e.check.verdict !== "ok").length;
    parts.push(`${served.length} memor${served.length === 1 ? "y" : "ies"} in use${review ? `, ${review} to review → /memory-review` : ""}`);
  } else {
    parts.push("no memories yet");
  }
  return parts.join(" · ");
}

/**
 * Prints the session-start text. With --format hook (the Claude Code plugin), prints the hook JSON instead:
 * the text goes to the model as additionalContext, and a one-line banner goes to systemMessage. Some clients
 * (the Claude desktop app) do not display systemMessage, so unless announcing is turned off
 * (`sessionStart: { announce: false }` in .threadctx/config.yaml, or THREADCTX_ANNOUNCE=0), the model is
 * also asked to open its first reply with the banner, once.
 */
export function cmdSessionStart(flags: { tool?: string; format?: string }, io: IoLike): number {
  // A hook must never break the session: any failure prints nothing and exits 0.
  try {
    const root = rootOf(io);
    const result = scan(openRepo(root), { now: io.now() });
    const s = store(io);
    const tool = flags.tool ?? "claude-code";
    const entries = s.checked();
    const text = sessionStartText(root, result, entries, s.repo, tool);
    if (flags.format === "hook") {
      const banner = sessionStartBanner(result, entries, tool);
      let announce = io.env.THREADCTX_ANNOUNCE !== "0";
      try {
        announce &&= loadConfig(openRepo(root)).sessionStart.announce;
      } catch {
        // an invalid config is reported by scan; keep the default here
      }
      const context = announce
        ? `${text}Show the user this status line once, as the first line of your first reply in this session, then answer as usual:\n${banner}\n`
        : text;
      io.stdout(`${JSON.stringify({
        systemMessage: banner,
        hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: context },
      })}\n`);
    } else {
      io.stdout(text);
    }
  } catch {
    // stay silent
  }
  return 0;
}
