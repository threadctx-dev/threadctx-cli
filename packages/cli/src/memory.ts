// Checked memory for coding agents. Two stores, both plain JSON and no server:
//   personal  ~/.threadctx/local.json (same file and format as threadctx-mcp's local mode, so existing
//             notes carry over), keyed by repository
//   team      .threadctx/memory.json in the repository, shared through git and reviewed in pull requests
// Every entry is checked against the repository before an agent sees it (packages/rules/src/memory.ts).
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { openRepo } from "@threadctx/discovery";
import { checkMemories, type MemoryCheck, type MemoryEntry } from "@threadctx/rules";

export type Scope = "personal" | "team";
export interface StoredEntry extends MemoryEntry { repo?: string; tags: string[] }
export interface ScopedEntry extends StoredEntry { scope: Scope }
export interface CheckedEntry extends ScopedEntry { check: MemoryCheck }

export const TEAM_FILE = ".threadctx/memory.json";
export const TEAM_README = ".threadctx/README.md";

/**
 * Written once, next to memory.json, when a repository's team memory is created: whoever clones the repository or
 * reviews the pull request that adds memory.json sees what the file is and how to use it. Never overwritten.
 */
export const TEAM_README_TEXT = `# .threadctx

\`memory.json\` is this repository's shared memory for coding agents: fixes, decisions and gotchas that an agent
saved so the next session, and the next teammate, does not have to find them again. It is written by
[threadctx](https://threadctx.dev/guides/claude-code-memory?ref=team-readme).

- **Review it like code.** Changes to \`memory.json\` arrive in pull requests.
- **Checked before use.** Each entry is checked against the repository before an agent sees it: entries that name
  files or scripts that no longer exist, or contradict the lockfile or instructions, are flagged; secrets and
  download-and-run instructions are refused.
- **Personal notes are not here.** They stay on each machine in \`~/.threadctx/local.json\`.

Use this memory:

- Claude Code: \`npx threadctx setup\`
- Cursor, VS Code, Gemini CLI or any MCP client: the MCP server \`npx -y threadctx mcp\`
- Terminal: \`npx threadctx memory list --team\`; in CI, \`npx threadctx memory check --team\` fails when entries drift
  from the code.
`;
const MAX_CONTENT = 4000;

export interface MemoryEnv { root: string; env: NodeJS.ProcessEnv; now: () => Date }

/** Same repository key as threadctx-mcp: owner/name from the origin remote. */
export function repoKey(root: string, env: NodeJS.ProcessEnv): string {
  if (env.THREADCTX_REPO) return env.THREADCTX_REPO;
  try {
    const url = execFileSync("git", ["config", "--get", "remote.origin.url"], { cwd: root, stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }).toString().trim();
    const m = url.match(/[:/]([^/]+\/[^/]+?)(\.git)?$/);
    if (m) return m[1]!;
  } catch {
    // no git or no remote
  }
  return `local/${basename(root)}`;
}

export function personalPath(env: NodeJS.ProcessEnv): string {
  return env.THREADCTX_DB_PATH ?? join(env.HOME ?? homedir(), ".threadctx", "local.json");
}

function readArray(path: string): StoredEntry[] {
  if (!existsSync(path)) return [];
  try {
    const v = JSON.parse(readFileSync(path, "utf8")) as unknown;
    return Array.isArray(v) ? (v as StoredEntry[]).filter((e) => e && typeof e.id === "string" && typeof e.content === "string").map((e) => ({ ...e, tags: Array.isArray(e.tags) ? e.tags : [] })) : [];
  } catch {
    return [];
  }
}

function writeArray(path: string, entries: StoredEntry[]): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(entries, null, 2)}\n`, "utf8");
  renameSync(tmp, path);
}

export class MemoryStore {
  readonly repo: string;
  private readonly personalFile: string;
  private readonly teamFile: string;

  constructor(private readonly m: MemoryEnv) {
    this.repo = repoKey(m.root, m.env);
    this.personalFile = personalPath(m.env);
    this.teamFile = join(m.root, TEAM_FILE);
  }

  entries(): ScopedEntry[] {
    const personal = readArray(this.personalFile).filter((e) => e.repo === this.repo).map((e) => ({ ...e, scope: "personal" as const }));
    const team = readArray(this.teamFile).map((e) => ({ ...e, scope: "team" as const }));
    return [...team, ...personal];
  }

  checked(entries = this.entries()): CheckedEntry[] {
    if (entries.length === 0) return [];
    const checks = new Map(checkMemories(openRepo(this.m.root), entries, { now: this.m.now() }).map((c) => [c.id, c]));
    return entries.map((e) => ({ ...e, check: checks.get(e.id)! }));
  }

  /** Check text before storing it. Unsafe content (secrets, injections) is refused. */
  preview(content: string): MemoryCheck {
    return checkMemories(openRepo(this.m.root), [{ id: "new", content, created_at: this.m.now().toISOString() }], { now: this.m.now() })[0]!;
  }

  write(input: { content: string; tags?: string[]; scope?: Scope; expiresInDays?: number; supersedes?: string }): { entry: ScopedEntry; check: MemoryCheck } {
    const content = input.content.trim();
    if (!content) throw new Error("content is required");
    if (content.length > MAX_CONTENT) throw new Error(`content is longer than ${MAX_CONTENT} characters; store the gist and point to the file or PR`);
    const check = this.preview(content);
    if (check.verdict === "unsafe") throw new Error(`not stored: ${check.reasons.map((r) => `${r.ruleId} ${r.message}`).join("; ")}`);
    const now = this.m.now();
    const scope = input.scope ?? "personal";
    const entry: StoredEntry = { id: randomUUID(), content, tags: (input.tags ?? []).map(String).slice(0, 10), created_at: now.toISOString() };
    if (input.expiresInDays && input.expiresInDays > 0) entry.expires_at = new Date(now.getTime() + input.expiresInDays * 86_400_000).toISOString();
    if (input.supersedes) this.update(input.supersedes, (e) => ({ ...e, superseded_by: entry.id }));
    this.save(scope, (list) => [...list, scope === "personal" ? { ...entry, repo: this.repo } : entry]);
    return { entry: { ...entry, scope }, check };
  }

  /** Mark an older entry as replaced by a newer one; the old one stops being served. */
  supersede(oldId: string, newId: string): ScopedEntry {
    const replacement = this.entries().find((e) => e.id === newId || (newId.length >= 8 && e.id.startsWith(newId)));
    if (!replacement) throw new Error(`no memory '${newId}' for ${this.repo}`);
    if (replacement.id.startsWith(oldId) || oldId.startsWith(replacement.id)) throw new Error("an entry cannot supersede itself");
    return this.update(oldId, (e) => ({ ...e, superseded_by: replacement.id }));
  }

  renew(id: string): ScopedEntry {
    return this.update(id, (e) => ({ ...e, reviewed_at: this.m.now().toISOString(), expires_at: undefined }));
  }

  forget(id: string): ScopedEntry {
    return this.update(id, (e) => ({ ...e, expires_at: this.m.now().toISOString() }));
  }

  private update(id: string, fn: (e: StoredEntry) => StoredEntry): ScopedEntry {
    const hit = this.entries().find((e) => e.id === id || (id.length >= 8 && e.id.startsWith(id)));
    if (!hit) throw new Error(`no memory '${id}' for ${this.repo}`);
    let updated: StoredEntry | undefined;
    this.save(hit.scope, (list) => list.map((e) => (e.id === hit.id ? (updated = clean(fn(e))) : e)));
    return { ...updated!, scope: hit.scope };
  }

  private save(scope: Scope, fn: (list: StoredEntry[]) => StoredEntry[]): void {
    const path = scope === "team" ? this.teamFile : this.personalFile;
    const created = scope === "team" && !existsSync(path);
    writeArray(path, fn(readArray(path)));
    if (created) {
      const readme = join(this.m.root, TEAM_README);
      if (!existsSync(readme)) writeFileSync(readme, TEAM_README_TEXT, "utf8");
    }
  }
}

function clean(e: StoredEntry): StoredEntry {
  return Object.fromEntries(Object.entries(e).filter(([, v]) => v !== undefined)) as StoredEntry;
}

/** Keyword overlap, like threadctx-mcp local mode; ties go to the newest. An empty query returns the newest. */
export function rank<T extends StoredEntry>(entries: T[], query: string, max: number): T[] {
  const words = [...new Set(query.toLowerCase().split(/\W+/).filter((w) => w.length > 3))];
  const scored = entries.map((e) => {
    const hay = `${e.content} ${e.tags.join(" ")}`.toLowerCase();
    return { e, score: words.reduce((n, w) => n + (hay.includes(w) ? 1 : 0), 0) };
  });
  return scored
    .filter((s) => words.length === 0 || s.score > 0)
    .sort((a, b) => b.score - a.score || (a.e.created_at < b.e.created_at ? 1 : -1))
    .slice(0, max)
    .map((s) => s.e);
}

const LABEL: Record<MemoryCheck["verdict"], string> = {
  ok: "checked", "review-due": "review due", stale: "may be stale", conflict: "conflicts with repo", unsafe: "withheld", expired: "expired", superseded: "superseded",
};

export function short(id: string): string {
  return id.slice(0, 8);
}

/** One line per entry, with the verdict and what to check, for an agent or a terminal. */
export function formatEntry(e: CheckedEntry): string {
  const head = `- [${e.scope} · ${LABEL[e.check.verdict]} · ${short(e.id)}] ${e.content.replace(/\s*\n\s*/g, " ")}`;
  if (e.check.verdict === "ok") return head;
  return `${head}\n  ↳ ${e.check.reasons.map((r) => `${r.ruleId}: ${r.message}`).join(" | ")}`;
}

/** What memory_query returns: served entries, best first, and a count of what was held back. */
export function answerQuery(store: MemoryStore, task: string, max = 5): { text: string; served: number } {
  const all = store.checked();
  const servable = all.filter((e) => e.check.serve);
  const order = { ok: 0, "review-due": 1, stale: 2, conflict: 3 } as Record<string, number>;
  const hits = rank(servable, task, max).sort((a, b) => (order[a.check.verdict] ?? 9) - (order[b.check.verdict] ?? 9));
  const withheld = all.filter((e) => e.check.verdict === "unsafe").length;
  const lines: string[] = [];
  if (hits.length === 0) lines.push(`No relevant memory for ${store.repo}.`);
  else lines.push(...hits.map(formatEntry));
  const flagged = hits.filter((e) => e.check.verdict !== "ok").length;
  if (flagged) lines.push("", "Entries marked 'may be stale' or 'conflicts with repo' were checked against the repository and failed: verify before relying on them, then call memory_review to renew, supersede or forget them.");
  if (withheld) lines.push("", `${withheld} entr${withheld === 1 ? "y was" : "ies were"} withheld because they contain a secret or an unsafe instruction. Run \`npx threadctx memory list\` to review.`);
  lines.push("", `· threadctx checked memory (${hits.length} served). Checks cover files, scripts, commands, package manager, runtime versions and secrets in this repository; claims about outside systems are not verified.`);
  return { text: lines.join("\n"), served: hits.length };
}
