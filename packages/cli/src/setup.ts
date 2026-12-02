// `threadctx setup`: install the Claude Code plugin (checked memory, session-start line, skills) with the
// claude CLI the person already has. Two claude commands, run for them, so there is one thing to copy.
import { spawnSync, type SpawnSyncReturns } from "node:child_process";

export const MARKETPLACE = "threadctx-dev/claude-plugin";
export const PLUGIN = "threadctx@threadctx";

export interface SetupIo {
  env: NodeJS.ProcessEnv;
  stdout: (s: string) => void;
  stderr: (s: string) => void;
  /** Runs a command; injectable for tests. */
  run?: (cmd: string, args: string[]) => Pick<SpawnSyncReturns<string>, "status" | "stdout" | "stderr" | "error">;
}

const MANUAL = `  claude plugin marketplace add ${MARKETPLACE}\n  claude plugin install ${PLUGIN}\n`;

export function cmdSetup(io: SetupIo): number {
  const run = io.run ?? ((cmd, args) => spawnSync(cmd, args, { encoding: "utf8", env: io.env, timeout: 180_000 }));
  const claude = io.env.THREADCTX_CLAUDE_BIN ?? "claude";

  const version = run(claude, ["--version"]);
  if (version.error || version.status !== 0) {
    io.stderr(`Claude Code's 'claude' command was not found. Install Claude Code (https://claude.com/claude-code), then run:\n${MANUAL}`);
    return 1;
  }

  const steps: [string, string[], string][] = [
    ["Adding the threadctx marketplace", ["plugin", "marketplace", "add", MARKETPLACE], "already"],
    ["Installing the threadctx plugin", ["plugin", "install", PLUGIN], "already"],
  ];
  for (const [label, args, okIf] of steps) {
    io.stdout(`▸ ${label}…\n`);
    const r = run(claude, args);
    const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
    if (r.status !== 0 && !out.toLowerCase().includes(okIf)) {
      io.stderr(`${out.trim()}\n\nThat step failed. You can run the two commands yourself:\n${MANUAL}`);
      return 1;
    }
  }
  // Bring an existing install up to date; harmless when it is already current.
  run(claude, ["plugin", "marketplace", "update", "threadctx"]);
  run(claude, ["plugin", "update", PLUGIN]);

  io.stdout(
    [
      "",
      "✔ threadctx is installed in Claude Code.",
      "",
      "Start a new Claude Code session in any repository. It opens with a line like:",
      "  threadctx · context B (81/100) · 2,140 tokens/session, 600 duplicated → /context-check · 3 memories in use",
      "",
      "Then just work. Claude saves fixes and decisions with memory_write and recalls them next session",
      "with memory_query; every memory is checked against the code before Claude sees it.",
      "  /memory-review    review what Claude remembers",
      "  /context-check    grade this repository's agent instructions",
      "",
      "Turn the opening line off: add `sessionStart: { announce: false }` to .threadctx/config.yaml, or set THREADCTX_ANNOUNCE=0.",
      "",
    ].join("\n"),
  );
  return 0;
}
