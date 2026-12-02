import { describe, expect, it } from "vitest";
import { cmdSetup, MARKETPLACE, PLUGIN } from "./setup.js";

function harness(results: Record<string, { status: number; stdout?: string; stderr?: string; error?: Error }>) {
  const calls: string[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const io = {
    env: {},
    stdout: (s: string) => out.push(s),
    stderr: (s: string) => err.push(s),
    run: (cmd: string, args: string[]) => {
      const key = [cmd, ...args].join(" ");
      calls.push(key);
      const r = results[key] ?? { status: 0 };
      return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "", error: r.error };
    },
  };
  return { io, calls, out, err };
}

describe("setup", () => {
  it("adds the marketplace, installs and updates the plugin with the claude CLI", () => {
    const h = harness({});
    expect(cmdSetup(h.io)).toBe(0);
    expect(h.calls).toEqual([
      "claude --version",
      `claude plugin marketplace add ${MARKETPLACE}`,
      `claude plugin install ${PLUGIN}`,
      "claude plugin marketplace update threadctx",
      `claude plugin update ${PLUGIN}`,
    ]);
    expect(h.out.join("")).toMatch(/threadctx is installed in Claude Code/);
  });

  it("treats an existing marketplace or install as success", () => {
    const h = harness({ [`claude plugin marketplace add ${MARKETPLACE}`]: { status: 1, stderr: "Marketplace 'threadctx' is already installed" } });
    expect(cmdSetup(h.io)).toBe(0);
  });

  it("explains what to do when claude is missing or a step fails", () => {
    const missing = harness({ "claude --version": { status: 1, error: new Error("ENOENT") } });
    expect(cmdSetup(missing.io)).toBe(1);
    expect(missing.err.join("")).toMatch(/not found[\s\S]*claude plugin install threadctx@threadctx/);
    const failed = harness({ [`claude plugin install ${PLUGIN}`]: { status: 1, stderr: "network error" } });
    expect(cmdSetup(failed.io)).toBe(1);
    expect(failed.err.join("")).toMatch(/network error[\s\S]*run the two commands yourself/);
  });
});
