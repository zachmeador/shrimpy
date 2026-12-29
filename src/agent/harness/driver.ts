import { execFile, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import type { Effort, Permissions } from "../../contracts/agent/index.ts";
import type { Drafted, Usage } from "./store.ts";

/** Parameters for a single harness turn. */
export interface Turn {
  /** Harness session ID to resume, or undefined to start a new session. */
  readonly session: string | undefined;
  readonly prompt: string;
  readonly cwd: string;
  readonly model: string | undefined;
  readonly effort: Effort | undefined;
  readonly permissions: Permissions;
  /** Additional directories the harness may access (for example, downloaded chat attachments). */
  readonly folders: readonly string[];
  /** Command and arguments for the per-turn stdio MCP server exposing Shrimpy tools. */
  readonly tools: { readonly command: string; readonly args: readonly string[] };
  /** Shrimpy instructions appended to the harness's system prompt. */
  readonly instructions: string;
  readonly env: NodeJS.ProcessEnv;
}

/** Events emitted by a harness driver during a turn: process group leader PID, session ID, prompt delivery, session transcript items (keyed for upsert), and usage. */
export type Seen =
  | { kind: "process"; pid: number }
  | { kind: "session"; id: string }
  | { kind: "prompted" }
  | { kind: "item"; key: string; item: Drafted }
  | { kind: "usage"; usage: Usage };

/** Outcome of a harness turn: final reply text, failure reason, cancellation, or `gone` when the resumed session no longer exists. */
export type Ended = { kind: "answered"; text: string } | { kind: "failed"; reason: string } | { kind: "stopped" } | { kind: "gone" };

export interface Driver {
  run(turn: Turn, seen: (event: Seen) => void, signal: AbortSignal): Promise<Ended>;
}

/** Grace period after SIGTERM before sending SIGKILL to the harness process group. */
const GRACE_MS = 3_000;

/** Poll interval while waiting for processes in the harness group to exit. */
const LOOK_MS = 50;

/** Maximum time to drain stdio pipes after the harness process group exits (in case a detached child holds them open). */
const DRAIN_MS = 500;

/** Maximum number of trailing stderr characters kept for failure messages. */
const ERROR_TAIL = 2_000;

/**
 * Inline Node wrapper that acts as the harness's process-group leader. It
 * spawns the harness with inherited pipes, reports its exit status on stdout,
 * and stays alive until all child processes in its process group exit so the
 * leader PID remains identifiable by command-line arguments. Ignores SIGTERM
 * so signaling the group terminates the harness first.
 */
const SUPERVISOR = `
const { execFileSync, spawn } = require("node:child_process");
const { closeSync, writeSync } = require("node:fs");
const [, , command, ...args] = process.argv;
process.on("SIGTERM", () => undefined);
const say = (status) => { try { writeSync(1, JSON.stringify(status) + "\\n"); } catch {} };
const others = () => {
  try {
    return execFileSync("ps", ["-A", "-o", "pid=,ppid=,pgid="], { encoding: "utf8" }).split("\\n").some((line) => {
      const [pid, ppid, pgid] = line.trim().split(/\\s+/).map(Number);
      return pgid === process.pid && pid !== process.pid && ppid !== process.pid;
    });
  } catch {
    return false;
  }
};
const leave = () => (others() ? setTimeout(leave, ${String(LOOK_MS)}) : process.exit(0));
let said = false;
const ended = (status) => {
  if (said) return;
  said = true;
  say(status);
  leave();
};
const harness = spawn(command, args, { stdio: [3, 4, 5] });
for (const fd of [3, 4, 5]) closeSync(fd);
harness.on("error", (error) => ended({ code: null, error: error.message }));
harness.on("exit", (code) => ended({ code }));
`;

/** Handle to a harness running in its own process group so child processes terminate with it. */
export interface Running {
  /** Harness stdin. */
  readonly input: Writable;
  /** Async stream of stdout lines until the harness exits and pipes drain. */
  lines(): AsyncIterable<string>;
  /** Trailing stderr output (complete once `end` resolves). */
  errors(): string;
  /** Resolves with the harness exit code, or null if terminated by a signal. */
  readonly exited: Promise<number | null>;
  /** Terminate the harness process group (SIGTERM, then SIGKILL after grace period) and close pipes. */
  end(): Promise<void>;
}

/** Spawn a harness under the supervisor process-group leader, passing `turn.folders[0]` as an identifiable marker argument for crash cleanup. */
export function start(command: string, args: readonly string[], turn: Pick<Turn, "cwd" | "env" | "folders">, seen: (event: Seen) => void): Running {
  const leader = spawn(process.execPath, ["-e", SUPERVISOR, "--", turn.folders[0] ?? "", command, ...args], {
    cwd: turn.cwd,
    env: turn.env,
    detached: true,
    stdio: ["ignore", "pipe", "pipe", "pipe", "pipe", "pipe"],
  });
  const [, status, own, input, output, errors] = leader.stdio as unknown as [null, Readable, Readable, Writable, Readable, Readable];
  if (leader.pid !== undefined) seen({ kind: "process", pid: leader.pid });
  let stderr = "";
  const tail = (chunk: string): void => {
    stderr = (stderr + chunk).slice(-ERROR_TAIL);
  };
  for (const stream of [own, errors]) {
    stream.setEncoding("utf8");
    stream.on("data", tail);
  }
  const pipes = [output, own, errors];
  const drained = Promise.all(pipes.map((stream) => new Promise((resolve) => stream.once("close", resolve))));
  input.on("error", () => undefined);
  const exited = new Promise<number | null>((resolve) => {
    leader.once("error", (error) => {
      tail(error.message);
      resolve(null);
    });
    status.once("close", () => resolve(null));
    createInterface({ input: status, crlfDelay: Infinity }).once("line", (line) => {
      const said = parsed(line);
      if (typeof said?.error === "string") tail(said.error);
      resolve(typeof said?.code === "number" ? said.code : null);
    });
  });
  let ending: Promise<void> | undefined;
  const end = (): Promise<void> => {
    ending ??= (async () => {
      if (leader.pid !== undefined) await endGroup(leader.pid);
      await exited;
      await Promise.race([drained, new Promise((resolve) => setTimeout(resolve, DRAIN_MS))]);
      for (const stream of [input, ...pipes]) stream.destroy();
    })();
    return ending;
  };
  void exited.then(end);
  const lines = (): AsyncIterable<string> => {
    const reading = createInterface({ input: output, crlfDelay: Infinity });
    if (output.closed) reading.close();
    else output.once("close", () => reading.close());
    return reading;
  };
  return { input, lines, errors: () => stderr.trim(), exited, end };
}

/** Terminate a process group with SIGTERM, escalating to SIGKILL after `GRACE_MS`. */
async function endGroup(pid: number): Promise<void> {
  signalGroup(pid, "SIGTERM");
  for (const until = Date.now() + GRACE_MS; groupLives(pid) && Date.now() < until; ) await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
  if (groupLives(pid)) signalGroup(pid, "SIGKILL");
}

function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    return;
  }
}

function groupLives(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Terminate a leftover harness process group from a previous crashed agent run
 * if `pid` still exists and its command line contains `mark` (preventing PID
 * reuse from killing an unrelated process).
 */
export async function endLeftover(pid: number, mark: string): Promise<void> {
  const command = await new Promise<string>((resolve) => {
    execFile("ps", ["-ww", "-o", "command=", "-p", String(pid)], (error, out) => resolve(error === null ? out : ""));
  });
  if (command.includes(mark)) await endGroup(pid);
}

/** Parse a JSON object line emitted by a harness, returning undefined for non-objects or invalid JSON. */
export function parsed(line: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(line);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

export const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>)[key] : undefined;

export const textOf = (value: unknown): string => (typeof value === "string" ? value : value === undefined ? "" : JSON.stringify(value));

/** Build a failure message when a harness exits without reporting a turn result. */
export const exitedWithout = (running: Running, code: number | null): string =>
  running.errors() === "" ? `Harness exited with ${code === null ? "a signal" : `code ${String(code)}`} before finishing the turn.` : running.errors();
