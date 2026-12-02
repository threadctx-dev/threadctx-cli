// Checked memory: before a remembered note reaches an agent, run it through the same checks as an
// instruction file. A memory is text an agent will act on, so it can go stale (dead paths, removed
// scripts), contradict the repository's instructions or lockfile (CTX-C005), carry an injection or
// a secret, or simply be old and unreviewed (CTX-G004). Pure and offline: the caller supplies the
// entries and the repository view.
import { parseArtifact, type ParsedArtifact } from "@threadctx/adapters";
import type { FsView } from "@threadctx/core";
import { BUILTIN_PACKS } from "./builtin-packs.js";
import { C001 } from "./checks/conflict.js";
import { D001, D002, D003, D004, D005 } from "./checks/drift.js";
import { X001, X002, X003, X005 } from "./checks/security.js";
import { prepare } from "./engine.js";
import { packCheck } from "./packs.js";
import type { Check, FindingInput, RuleContext } from "./types.js";

export interface MemoryEntry {
  id: string;
  content: string;
  created_at: string;
  tags?: string[];
  /** Set when someone confirms the entry is still true. */
  reviewed_at?: string;
  /** After this the entry is never served. */
  expires_at?: string;
  /** Id of the entry that replaced this one. */
  superseded_by?: string;
}

/** served: give it to the agent. flagged: give it, with the reason. withheld: do not give it to the agent. */
export type MemoryVerdict = "ok" | "review-due" | "stale" | "conflict" | "unsafe" | "expired" | "superseded";

export interface MemoryCheck {
  id: string;
  verdict: MemoryVerdict;
  /** Whether an agent should see the entry at all. */
  serve: boolean;
  reasons: { ruleId: string; message: string }[];
}

export interface MemoryCheckOptions {
  now?: Date;
  /** Entries older than this, counted from created_at or reviewed_at, need review (CTX-G004). */
  reviewAfterDays?: number;
}

export const DEFAULT_REVIEW_AFTER_DAYS = 90;

const DRIFT: Check[] = [D001, D002, D003, D004, D005];
const SECURITY: Check[] = [X001, X002, X003, X005, ...xFromPacks(["CTX-X004"])];

function xFromPacks(ids: string[]): Check[] {
  const out: Check[] = [];
  for (const pack of BUILTIN_PACKS) for (const rule of pack.rules) if (ids.includes(rule.id)) out.push(packCheck(pack, rule));
  return out;
}

/** Memories become virtual root-level files, so paths in them resolve from the repository root. */
const virtualPath = (id: string) => `.threadctx-memory-${id.replace(/[^A-Za-z0-9-]/g, "").slice(0, 36) || "entry"}.md`;

function overlay(fs: FsView, extra: Map<string, string>): FsView {
  return {
    root: fs.root,
    files: fs.files,
    dirs: fs.dirs,
    readFile: (p) => extra.get(p) ?? fs.readFile(p),
    exists: (p) => fs.exists(p),
    symlinkTarget: (p) => fs.symlinkTarget(p),
  };
}

const days = (ms: number) => ms / 86_400_000;

export function checkMemories(fs: FsView, entries: MemoryEntry[], opts: MemoryCheckOptions = {}): MemoryCheck[] {
  const now = opts.now ?? new Date();
  const reviewAfter = opts.reviewAfterDays ?? DEFAULT_REVIEW_AFTER_DAYS;
  const state = prepare(fs);
  const texts = new Map<string, string>();
  const byPath = new Map<string, MemoryEntry>();
  for (const e of entries) {
    const p = virtualPath(e.id);
    texts.set(p, e.content);
    byPath.set(p, e);
  }
  const view = overlay(fs, texts);
  const memArtifacts: ParsedArtifact[] = [];
  for (const p of texts.keys()) {
    const a = parseArtifact(view, { tool: "neutral", path: p, kind: "instructions", frontmatter: false, origin: "repo" });
    if (a) memArtifacts.push(a);
  }
  // Only instruction files every agent loads at session start count as "what the repository says".
  const loaded = new Set(state.rootContexts.flatMap((c) => c.layers.map((l) => l.path)));
  const instructions = state.catalog.artifacts.filter((a) => loaded.has(a.artifact.path));

  const reasons = new Map<string, { ruleId: string; message: string }[]>();
  const add = (path: string, ruleId: string, message: string) => {
    const e = byPath.get(path);
    if (e) reasons.set(e.id, [...(reasons.get(e.id) ?? []), { ruleId, message }]);
  };
  const base: Omit<RuleContext, "artifacts"> = { fs: view, catalog: state.catalog, facts: state.facts, mcp: [], config: state.config, rootContexts: state.rootContexts, now };
  const run = (checks: Check[], artifacts: ParsedArtifact[], as?: string) => {
    for (const check of checks) {
      try {
        check.run({ ...base, artifacts }, (f: FindingInput) => {
          if (byPath.has(f.path)) add(f.path, as ?? check.ruleId, f.message.replaceAll(f.path, "this memory"));
        });
      } catch {
        // One failing check must not hide the others.
      }
    }
  };
  run(SECURITY, memArtifacts);
  run(DRIFT, memArtifacts);
  // CTX-C005: a memory that states a different fact (package manager, runtime, commands) from the
  // instruction files. Compare each memory with the instructions alone, never memories with each other.
  for (const m of memArtifacts) {
    run([C001], [...instructions, m], "CTX-C005");
  }

  return entries.map((e) => {
    const r = reasons.get(e.id) ?? [];
    if (e.superseded_by) return { id: e.id, verdict: "superseded", serve: false, reasons: [{ ruleId: "CTX-G004", message: `Replaced by ${e.superseded_by}.` }] };
    if (e.expires_at && Date.parse(e.expires_at) <= now.getTime()) return { id: e.id, verdict: "expired", serve: false, reasons: [{ ruleId: "CTX-G004", message: `Expired on ${e.expires_at.slice(0, 10)}.` }] };
    if (r.some((x) => x.ruleId.startsWith("CTX-X"))) return { id: e.id, verdict: "unsafe", serve: false, reasons: r };
    if (r.some((x) => x.ruleId === "CTX-C005")) return { id: e.id, verdict: "conflict", serve: true, reasons: r };
    if (r.length) return { id: e.id, verdict: "stale", serve: true, reasons: r };
    const since = Date.parse(e.reviewed_at ?? e.created_at);
    if (Number.isFinite(since) && days(now.getTime() - since) > reviewAfter) {
      return { id: e.id, verdict: "review-due", serve: true, reasons: [{ ruleId: "CTX-G004", message: `Not reviewed for ${Math.floor(days(now.getTime() - since))} days.` }] };
    }
    return { id: e.id, verdict: "ok", serve: true, reasons: [] };
  });
}
