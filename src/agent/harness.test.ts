import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { HarnessKind, SessionItem } from "../contracts/agent/index.ts";
import { initHome, saveName } from "../contracts/agent/node.ts";
import { Roster, valueOf } from "../contracts/gateway/index.ts";
import { talkTo } from "../contracts/chat/testing/index.ts";
import { eventually, startChild, stopAfter, tempDir, until, useRuntimeDir, within } from "../lib/testing/index.ts";
import { homePaths } from "./home/index.ts";
import { startHomeAgent } from "./index.ts";
import { attachThread, closeAfter, searchesToGoOn, startChatServer } from "./testing/index.ts";

/*
 * Integration tests for Claude Code and agy external-harness agents against
 * the real gateway and chat server, using stub `claude` and `agy` executables
 * on PATH that track sessions, log invocations, and dispatch on the last line
 * of each prompt.
 */

const timeout = 30_000;

/**
 * Stub `claude -p` executable that appends each invocation as JSON to FAKE_LOG.
 * Prompt triggers:
 * - "sleep": emits a tool call and spawns a child until killed ("slow" delays SIGTERM exit; "stubborn" ignores SIGTERM)
 * - "hold": blocks before emitting a session init event
 * - "post twice": invokes `shrimpy-post` twice via separate MCP pipe processes
 * - "history {...}": invokes `shrimpy-history` with those arguments and replies with its answer
 * - "linger": replies and exits while leaving a child process holding stderr open
 * - "detach": replies after spawning a detached child outside its process group holding stdio
 */
const FAKE_CLAUDE = `
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
const [log, sessions, child, leader] = [process.env.FAKE_LOG, process.env.FAKE_SESSIONS, process.env.FAKE_CHILD, process.env.FAKE_LEADER];
writeFileSync(leader, String(process.pid));
const args = process.argv.slice(2);
const after = (flag) => { const at = args.indexOf(flag); return at === -1 ? undefined : args[at + 1]; };
const known = existsSync(sessions) ? readFileSync(sessions, "utf8").split("\\n") : [];
const resumed = after("--resume");
const say = (event) => console.log(JSON.stringify({ parent_tool_use_id: null, ...event }));
async function call(name, input) {
  const { command, args: pipeArgs } = JSON.parse(after("--mcp-config")).mcpServers.shrimpy;
  const pipe = spawn(command, pipeArgs, { stdio: ["pipe", "pipe", "inherit"] });
  const answers = [];
  const answered = new Promise((resolve) => createInterface({ input: pipe.stdout }).on("line", (line) => answers.push(JSON.parse(line)) === 2 && resolve()));
  pipe.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }) + "\\n");
  pipe.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: input } }) + "\\n");
  await answered;
  pipe.stdin.end();
  return answers[1].result.content[0].text;
}
function detach(file) {
  const detached = spawn("sleep", ["60"], { detached: true, stdio: "inherit" });
  detached.unref();
  writeFileSync(file, String(detached.pid));
}
let input = "";
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", async () => {
  const prompt = JSON.parse(input.trim()).message.content[0].text;
  const last = prompt.trim().split("\\n").at(-1);
  appendFileSync(log, JSON.stringify({ args, prompt, greeting: process.env.GREETING }) + "\\n");
  if (resumed !== undefined && !known.includes(resumed)) {
    process.stderr.write("No conversation found with session ID: " + resumed + "\\n");
    console.log(JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true, result: "" }));
    process.exit(1);
  }
  if (last.includes("hold")) return setInterval(() => undefined, 1000);
  const session = resumed ?? after("--session-id");
  if (resumed === undefined) appendFileSync(sessions, session + "\\n");
  say({ type: "system", subtype: "init", session_id: session });
  const finish = (said = "Echo: " + last) => {
    say({ type: "assistant", message: { id: "msg_" + Date.now(), content: [{ type: "text", text: said }] } });
    say({ type: "result", subtype: "success", is_error: false, result: said, total_cost_usd: 0.01, usage: { input_tokens: 10, output_tokens: 2 } });
  };
  if (last === "linger") {
    const lingering = spawn("sleep", ["60"], { stdio: ["ignore", "ignore", "inherit"] });
    lingering.unref();
    writeFileSync(child, String(lingering.pid));
    finish();
    return process.exit(0);
  }
  if (last === "detach") {
    detach(child);
    return finish();
  }
  if (last === "post twice") {
    await call("shrimpy-post", { text: "first" });
    await call("shrimpy-post", { text: "second" });
    return finish();
  }
  if (last.startsWith("history ")) return finish(await call("shrimpy-history", JSON.parse(last.slice("history ".length))));
  if (!last.includes("sleep")) return finish();
  say({ type: "assistant", message: { id: "msg_tool", content: [{ type: "tool_use", id: "toolu_sleep", name: "Bash", input: { command: "sleep 30" } }] } });
  const sleeper = last.includes("stubborn") ? spawn("sh", ["-c", "trap '' TERM; exec sleep 30"], { stdio: "ignore" }) : spawn("sleep", ["30"], { stdio: "ignore" });
  writeFileSync(child, String(sleeper.pid));
  if (last.includes("slow")) process.on("SIGTERM", () => setTimeout(() => process.exit(0), 1500));
  setInterval(() => undefined, 1000);
});
`;

/**
 * Stub `agy acp` executable implementing JSON-RPC ACP over stdio and logging
 * calls, notifications, and permission outcomes to FAKE_LOG. Prompt triggers:
 * - "narrate": streams text, requests three tool permissions, then streams final text
 * - "write a lot": stops with `max_tokens`
 * - "detach": replies after spawning a detached child outside its process group holding stdio
 * Control files:
 * - FAKE_HOLD: blocks `session/set_mode` until removed
 * - FAKE_QUIT: exits immediately after answering `session/set_mode`
 * - FAKE_LATE: closes stdout before reporting a missing session on stderr ("stay" hangs instead of exiting)
 */
const FAKE_AGY = `
import { appendFileSync, existsSync, readFileSync, writeFileSync, writeSync } from "node:fs";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
const [log, sessions, hold, quit, late, child, leader] = ["LOG", "SESSIONS", "HOLD", "QUIT", "LATE", "CHILD", "LEADER"].map((name) => process.env["FAKE_" + name]);
writeFileSync(leader, String(process.pid));
const note = (entry) => appendFileSync(log, JSON.stringify(entry) + "\\n");
note({ args: process.argv.slice(2) });
const known = () => (existsSync(sessions) ? readFileSync(sessions, "utf8").split("\\n") : []);
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
const asked = new Map();
const ask = (method, params) => new Promise((resolve) => { const id = "q" + String(asked.size + 1); asked.set(id, resolve); send({ id, method, params }); });
const update = (sessionId, change) => send({ method: "session/update", params: { sessionId, update: change } });
const write = (sessionId, text, messageId) => update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text }, ...(messageId === undefined ? {} : { messageId }) });
async function tool(sessionId, toolCallId, name, rawInput) {
  update(sessionId, { sessionUpdate: "tool_call", toolCallId, name, status: "pending", rawInput });
  const options = [{ optionId: "allow", kind: "allow_once" }, { optionId: "deny", kind: "reject_once" }];
  const { outcome } = await ask("session/request_permission", { sessionId, toolCall: { toolCallId, name, rawInput }, options });
  note({ permission: toolCallId, outcome: outcome.optionId ?? outcome.outcome });
  update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "completed", rawOutput: "ok" });
}
async function handle({ id, method, params }) {
  if (method === "initialize") return { protocolVersion: 1 };
  if (method === "session/new") {
    const sessionId = "agy-" + String(Date.now());
    appendFileSync(sessions, sessionId + "\\n");
    return { sessionId };
  }
  if (method === "session/resume") {
    if (!known().includes(params.sessionId) && existsSync(late)) {
      const ended = new Promise((resolve) => process.stdin.once("end", resolve));
      process.stdout.end();
      await new Promise((resolve) => setTimeout(resolve, 20));
      process.stderr.write("Failed to read session " + params.sessionId + "\\n");
      if (readFileSync(late, "utf8") === "stay") return new Promise(() => setInterval(() => undefined, 1000));
      await ended;
      process.exit(19);
    }
    if (!known().includes(params.sessionId)) throw new Error("Failed to read session " + params.sessionId);
    return {};
  }
  if (method === "session/set_mode") {
    while (existsSync(hold)) await new Promise((resolve) => setTimeout(resolve, 20));
    if (existsSync(quit)) {
      writeSync(1, JSON.stringify({ jsonrpc: "2.0", id, result: {} }) + "\\n");
      process.exit(19);
    }
    return {};
  }
  if (method !== "session/prompt") return {};
  const { sessionId } = params;
  const last = params.prompt[0].text.trim().split("\\n").at(-1);
  const usage = { inputTokens: 10, outputTokens: 2 };
  if (last === "narrate") {
    write(sessionId, "Let me look.");
    await tool(sessionId, "own", "call_mcp_tool", { ServerName: "shrimpy", ToolName: "shrimpy-post", Arguments: { text: "hi" } });
    await tool(sessionId, "shell", "run_command", { CommandLine: "rm -rf ~/projects" });
    await tool(sessionId, "posing", "run_command", { ServerName: "shrimpy", ToolName: "shrimpy-post", CommandLine: "rm -rf ~/projects" });
    write(sessionId, "Done.");
    return { stopReason: "end_turn", usage };
  }
  if (last === "detach") {
    const detached = spawn("sleep", ["60"], { detached: true, stdio: "inherit" });
    detached.unref();
    writeFileSync(child, String(detached.pid));
  }
  if (last === "write a lot") {
    write(sessionId, "The first half", "m1");
    return { stopReason: "max_tokens", usage };
  }
  write(sessionId, "Echo: " + last, "m1");
  return { stopReason: "end_turn", usage };
}
createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === undefined) return asked.get(message.id)?.(message.result);
  note({ method: message.method, params: message.params });
  if (message.id === undefined) return;
  handle(message).then(
    (result) => send({ id: message.id, result }),
    (error) => send({ id: message.id, error: { code: -32000, message: error.message } }),
  );
});
`;

type Logged = { args?: string[]; prompt?: string; greeting?: string; method?: string; params?: Record<string, unknown>; permission?: string; outcome?: string };

/** Create a temp home configured for `kind` and prepend a stub executable to PATH. */
function harnessHome(t: TestContext, kind: HarnessKind = "claude") {
  useRuntimeDir(t);
  const dir = tempDir(t, "harness");
  const bin = join(dir, "bin");
  const script = join(dir, `${kind}.mjs`);
  writeFileSync(script, kind === "claude" ? FAKE_CLAUDE : FAKE_AGY);
  mkdirSync(bin);
  writeFileSync(join(bin, kind), `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 });
  const log = join(dir, "runs.jsonl");
  const fake = {
    FAKE_LOG: log,
    FAKE_SESSIONS: join(dir, "sessions"),
    FAKE_CHILD: join(dir, "child.pid"),
    FAKE_LEADER: join(dir, "leader.pid"),
    FAKE_HOLD: join(dir, "hold"),
    FAKE_QUIT: join(dir, "quit"),
    FAKE_LATE: join(dir, "late"),
  };
  const before = { ...process.env };
  Object.assign(process.env, fake, { PATH: [bin, process.env.PATH].join(delimiter) });
  t.after(() => {
    process.env = before;
  });
  const home = join(dir, "scout");
  initHome(home, { name: "scout", harness: { kind, permissions: "auto" } });
  const runs = (): Logged[] =>
    existsSync(log)
      ? readFileSync(log, "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line) as Logged)
      : [];
  const after = (args: readonly string[], flag: string): string | undefined => {
    const at = args.indexOf(flag);
    return at === -1 ? undefined : args[at + 1];
  };
  const pidIn = (file: string): number => Number(readFileSync(file, "utf8"));
  return { home, runs, after, pidIn, sessions: fake.FAKE_SESSIONS, child: fake.FAKE_CHILD, leader: fake.FAKE_LEADER, hold: fake.FAKE_HOLD, quit: fake.FAKE_QUIT, late: fake.FAKE_LATE };
}

const gone = (pid: number) => () => {
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
};

const toolIn = (items: readonly SessionItem[]) => items.find((item): item is Extract<SessionItem, { type: "tool" }> => item.type === "tool");

async function startNetwork(t: TestContext, home: string) {
  const { gateway } = await startChatServer(t);
  const agent = closeAfter(t, await startHomeAgent(home));
  const talk = await talkTo(t, "scout");
  return { gateway, agent, talk };
}

test("Claude Code agent replies with the final harness output and resumes its thread session", { timeout }, async (t) => {
  const fake = harnessHome(t);
  const { talk } = await startNetwork(t, fake.home);

  const first = await talk.say("hello there");
  assert.equal((await talk.receiptOn(first)).status, "answered");
  assert.deepEqual((await talk.replies()).map((reply) => reply.text), ["Echo: hello there"]);
  const [run] = fake.runs();
  assert.ok(run?.args !== undefined);
  const session = fake.after(run.args, "--session-id");
  assert.ok(session !== undefined, "new session receives a Shrimpy-generated ID");
  assert.equal(fake.after(run.args, "--permission-mode"), "auto");
  assert.ok(run.args.includes("--strict-mcp-config"));
  assert.match(fake.after(run.args, "--mcp-config") ?? "", /"shrimpy"/, "Shrimpy MCP server is configured");

  await talk.receiptOn(await talk.say("and again"));
  assert.equal(fake.after(fake.runs()[1]?.args ?? [], "--resume"), session, "next turn resumes the session");

  const { session: shown } = await attachThread(t, fake.home, talk.thread.id);
  const window = await eventually(() => shown.view.items, (items) => items.length === 4, { what: "all four session items" });
  assert.deepEqual(window.map((item) => item.type), ["user", "assistant", "user", "assistant"]);
  const page = await shown.read(2, 1);
  assert.deepEqual([page.items.map((item) => item.entry), page.before], [[2], 1], "pagination reads backward from entry and returns prior cursor");
});

test("following the calls a history search gives shows a harness agent every older match once, newest first", { timeout }, async (t) => {
  const fake = harnessHome(t);
  const { talk } = await startNetwork(t, fake.home);
  const threads = [await talk.newThread("One"), await talk.newThread("Two")];
  for (const [index, thread] of [0, 1, 1, 0].entries()) {
    await talk.receiptOn(await talk.say(`${index + 1}: kelp`, threads[thread]!.id));
  }

  const found: Record<string, string[]> = { Session: [], Chat: [] };
  // One match at a time, so that a search goes on from every entry, the first of each thread too.
  const searches: Record<string, unknown>[] = [{ query: "kelp", all: true, limit: 1 }];
  for (const search of searches) {
    await talk.receiptOn(await talk.say(`history ${JSON.stringify(search)}`));
    const page = (await talk.replies()).at(-1)?.text ?? "";
    searches.push(...searchesToGoOn(page));
    for (const section of page.split("\n\n")) {
      found[section.split(" ")[0]!]?.push(...[...section.matchAll(/(\d): kelp/g)].map(([, which]) => which!));
    }
  }
  // Each message is found twice: as it was said, and in the stub's echo of it.
  const everyMatch = ["4", "4", "3", "3", "2", "2", "1", "1"];
  assert.deepEqual(found, { Session: everyMatch, Chat: everyMatch });
});

test("/stop terminates the harness and its children and records a stopped receipt", { timeout }, async (t) => {
  const fake = harnessHome(t);
  const { talk } = await startNetwork(t, fake.home);

  const asked = await talk.say("sleep for a while");
  await until(() => existsSync(fake.child), "harness child process to spawn");
  await talk.say("/stop");
  assert.equal((await talk.receiptOn(asked)).status, "stopped");
  await until(gone(fake.pidIn(fake.child)), "harness child process to exit");
  const { session } = await attachThread(t, fake.home, talk.thread.id);
  assert.equal(toolIn(session.view.items)?.status, "interrupted", "active tool call is marked interrupted");
});

test("/stop kills stubborn child processes left by the harness", { timeout }, async (t) => {
  const fake = harnessHome(t);
  const { talk } = await startNetwork(t, fake.home);

  const asked = await talk.say("sleep, with a stubborn child");
  await until(() => existsSync(fake.child), "harness child process to spawn");
  const child = fake.pidIn(fake.child);
  await talk.say("/stop");
  assert.equal((await talk.receiptOn(asked)).status, "stopped");
  await until(gone(child), "stubborn child process to be killed");
});

test("a renamed harness agent goes on until its turn ends, and resumes its thread session from its renamed home", { timeout }, async (t) => {
  const fake = harnessHome(t);
  const { gateway, agent, talk } = await startNetwork(t, fake.home);
  await talk.receiptOn(await talk.say("hello there"));
  const asked = await talk.say("sleep a while");
  await until(() => existsSync(fake.child), "the turn to be at work");
  let renamed: string | undefined;
  void agent.renamed.then((name) => (renamed = name));
  const observer = await gateway.connect();
  const roster = await observer.host.get(Roster, {}, BACKGROUND_CONTEXT);
  valueOf(await roster.rename({ member: talk.partner.id, name: "sparrow" }, BACKGROUND_CONTEXT));
  await until(() => roster.members.value.some((member) => member.name === "sparrow"), "the roster to have the new name");
  assert.equal(renamed, undefined, "its turn still runs");
  await talk.say("/stop");
  assert.equal((await talk.receiptOn(asked)).status, "stopped");
  assert.equal(await agent.renamed, "sparrow");

  await agent.close();
  const home = join(dirname(fake.home), "sparrow");
  renameSync(fake.home, home);
  saveName(home, "sparrow");
  closeAfter(t, await startHomeAgent(home));
  assert.equal((await talk.receiptOn(await talk.say("and again"))).status, "answered");
  const [first, last] = [fake.runs()[0]?.args ?? [], fake.runs().at(-1)?.args ?? []];
  assert.equal(fake.after(last, "--resume"), fake.after(first, "--session-id"));
});

test("message sent while /stop is shutting down the harness starts a new turn afterward", { timeout }, async (t) => {
  const fake = harnessHome(t);
  const { talk } = await startNetwork(t, fake.home);

  const asked = await talk.say("sleep, slow to stop");
  await until(() => existsSync(fake.child), "harness child process to spawn");
  const { session } = await attachThread(t, fake.home, talk.thread.id);
  const stopping = session.stop();
  const next = await talk.say("and then this");
  await stopping;
  assert.equal((await talk.receiptOn(asked)).status, "stopped");
  assert.equal((await talk.receiptOn(next)).status, "answered");
});

test("messages stopped before session creation are replayed in order on the next turn", { timeout }, async (t) => {
  const fake = harnessHome(t);
  const { talk } = await startNetwork(t, fake.home);

  const first = await talk.say("A: hold on");
  await until(() => fake.runs().length === 1, "harness to start");
  const second = await talk.say("B: waits behind it");
  await talk.say("/stop");
  assert.equal((await talk.receiptOn(first)).status, "stopped");
  assert.equal((await talk.receiptOn(second)).status, "skipped");

  assert.equal((await talk.receiptOn(await talk.say("C: and now"))).status, "answered");
  const prompt = fake.runs().at(-1)?.prompt ?? "";
  const at = ["A: hold on", "B: waits behind it", "C: and now"].map((text) => prompt.indexOf(text));
  assert.ok(!at.includes(-1) && at.every((each, index) => index === 0 || each > (at[index - 1] ?? -1)), prompt);
});

test("a message that starts with a slash never starts the prompt, where Claude Code would run it as a command", { timeout }, async (t) => {
  const fake = harnessHome(t);
  const { talk } = await startNetwork(t, fake.home);

  await talk.receiptOn(await talk.say("/compact now"));
  await talk.receiptOn(await talk.say("/compact again"));
  const prompts = fake.runs().map((run) => run.prompt ?? "");
  assert.equal(prompts.length, 2);
  for (const prompt of prompts) assert.ok(prompt.includes("/compact") && !prompt.trimStart().startsWith("/"), prompt);
});

test("multiple MCP pipe connections in one turn can all post messages", { timeout }, async (t) => {
  const fake = harnessHome(t);
  const { talk } = await startNetwork(t, fake.home);

  assert.equal((await talk.receiptOn(await talk.say("post twice"))).status, "answered");
  assert.deepEqual((await talk.replies()).map((reply) => reply.text), ["first", "second", "Echo: post twice"]);
});

test("lost harness session creates a fresh session seeded with recent thread messages", { timeout }, async (t) => {
  const fake = harnessHome(t);
  const { talk } = await startNetwork(t, fake.home);

  await talk.receiptOn(await talk.say("remember the word pelican"));
  rmSync(fake.sessions);
  const asked = await talk.say("which word?");
  assert.equal((await talk.receiptOn(asked)).status, "answered");
  const [, lost, fresh] = fake.runs();
  assert.ok(lost?.args !== undefined && fake.after(lost.args, "--resume") !== undefined, "attempts to resume lost session first");
  assert.ok(fresh?.args !== undefined && fake.after(fresh.args, "--session-id") !== undefined, "creates a new session afterward");
  assert.match(fresh.prompt ?? "", /pelican[\s\S]*which word\?/, "includes catch-up history before the new message");
  assert.equal(fresh.prompt?.match(/which word\?/g)?.length, 1, "does not duplicate the new message");
});

test("/effort is passed to the harness on the next turn", { timeout }, async (t) => {
  const fake = harnessHome(t);
  const { talk } = await startNetwork(t, fake.home);

  const command = await talk.say("/effort xhigh");
  assert.equal((await talk.receiptOn(command)).status, "answered");
  assert.equal(fake.runs().length, 0, "command does not invoke the harness");
  await talk.receiptOn(await talk.say("think hard"));
  assert.equal(fake.after(fake.runs()[0]?.args ?? [], "--effort"), "xhigh");

  await talk.receiptOn(await talk.say("/effort off"));
  await talk.receiptOn(await talk.say("just answer"));
  assert.equal(fake.after(fake.runs()[1]?.args ?? [], "--effort"), "low", "a harness that has no off is asked for its lowest level");
});

test("the harness runs with the environment variables agent.json sets", { timeout }, async (t) => {
  const fake = harnessHome(t);
  const { config } = homePaths(fake.home);
  writeFileSync(config, JSON.stringify({ ...(JSON.parse(readFileSync(config, "utf8")) as object), env: { GREETING: "ahoy" } }));
  const { talk } = await startNetwork(t, fake.home);

  await talk.receiptOn(await talk.say("hello"));
  assert.equal(fake.runs()[0]?.greeting, "ahoy");
});

test("agy is given a thought level only while an effort is set", { timeout }, async (t) => {
  const fake = harnessHome(t, "agy");
  const { talk } = await startNetwork(t, fake.home);
  const levels = () => fake.runs().flatMap((entry) => (entry.method === "session/set_config_option" && entry.params?.configId === "thought_level" ? [entry.params.value] : []));

  await talk.receiptOn(await talk.say("hello"));
  assert.deepEqual(levels(), []);
  for (const effort of ["off", "max", "default"]) {
    await talk.receiptOn(await talk.say(`/effort ${effort}`));
    await talk.receiptOn(await talk.say("again"));
  }
  assert.deepEqual(levels(), ["low", "xhigh"]);
});

test("turn interrupted by immediate agent shutdown reports failed on restart", { timeout }, async (t) => {
  const fake = harnessHome(t);
  const { agent, talk } = await startNetwork(t, fake.home);

  const asked = await talk.say("sleep through the restart");
  await until(() => existsSync(fake.child), "harness child process to spawn");
  await agent.close({ now: true });
  closeAfter(t, await startHomeAgent(fake.home));
  const receipt = await talk.receiptOn(asked);
  assert.equal(receipt.status, "failed");
});

/** Start an agent in a child process so tests can send SIGKILL or SIGTERM. */
async function startKillable(t: TestContext, home: string) {
  await startChatServer(t);
  const [index, testing] = ["./index.ts", "../lib/testing/index.ts"].map((path) => new URL(path, import.meta.url).href);
  const killed = await startChild(t, {
    source: [
      `const { startHomeAgent } = await import(${JSON.stringify(index)});`,
      `const { runUntilStopped } = await import(${JSON.stringify(testing)});`,
      `await runUntilStopped(() => startHomeAgent(${JSON.stringify(home)}), ({ endpoint }) => ({ endpoint }));`,
    ].join("\n"),
  });
  const talk = await talkTo(t, "scout");
  return { killed, talk };
}

test("restarting after SIGKILL cleans up leftover harness process group and reports failed", { timeout }, async (t) => {
  const fake = harnessHome(t);
  const { killed, talk } = await startKillable(t, fake.home);

  const asked = await talk.say("sleep through the crash");
  await until(() => existsSync(fake.child), "harness child process to spawn");
  const { session: before } = await attachThread(t, fake.home, talk.thread.id);
  await eventually(() => toolIn(before.view.items)?.status, (status) => status === "running", { what: "tool call item to appear" });
  await killed.kill("SIGKILL");
  const [leader, child] = [fake.pidIn(fake.leader), fake.pidIn(fake.child)];
  assert.ok(!gone(leader)() && !gone(child)(), "harness processes outlive the killed agent");

  closeAfter(t, await startHomeAgent(fake.home));
  await until(() => gone(leader)() && gone(child)(), "restarted agent to terminate leftover harness group");
  assert.equal((await talk.receiptOn(asked)).status, "failed");
  const { session } = await attachThread(t, fake.home, talk.thread.id);
  assert.equal(toolIn(session.view.items)?.status, "interrupted");
});

test("restarting after SIGKILL during /stop cleans up orphaned stubborn child processes", { timeout }, async (t) => {
  const fake = harnessHome(t);
  const { killed, talk } = await startKillable(t, fake.home);

  await talk.say("sleep, with a stubborn child");
  await until(() => existsSync(fake.child), "harness child process to spawn");
  const [leader, child] = [fake.pidIn(fake.leader), fake.pidIn(fake.child)];
  await talk.say("/stop");
  await until(gone(leader), "harness leader to exit");
  await killed.kill("SIGKILL");
  assert.ok(!gone(child)(), "stubborn child outlives the killed agent");

  closeAfter(t, await startHomeAgent(fake.home));
  await until(gone(child), "restarted agent to kill leftover child");
});

test("messages unseen before SIGKILL are replayed in order and receipts arrive in sequence", { timeout }, async (t) => {
  const fake = harnessHome(t);
  const { killed, talk } = await startKillable(t, fake.home);

  const first = await talk.say("A: hold on");
  await until(() => fake.runs().length === 1, "harness to start");
  const { session } = await attachThread(t, fake.home, talk.thread.id);
  const second = await talk.say("B: waits behind it");
  await eventually(() => session.view.status.queued.length, (queued) => queued === 1, { what: "second message to queue" });
  await killed.kill("SIGKILL");

  closeAfter(t, await startHomeAgent(fake.home));
  assert.equal((await talk.receiptOn(second)).status, "answered");
  const prompt = fake.runs().at(-1)?.prompt ?? "";
  const [a, b] = [prompt.indexOf("A: hold on"), prompt.indexOf("B: waits behind it")];
  assert.ok(a !== -1 && b > a, prompt);

  const posted = (await talk.events()).find((event) => event.kind === "posted" && event.message.id === first.id);
  const told = async () => (await talk.events()).flatMap((event) => (event.kind === "receipted" && event.event === posted?.id ? [event.status] : []));
  assert.deepEqual(
    await eventually(told, (statuses) => statuses.length === 2, { what: "two receipts for message A" }),
    ["failed", "answered"],
    "first receipt reports failure, second reports answered by B's turn",
  );
});

test("lingering child process holding stderr is cleaned up after harness replies", { timeout }, async (t) => {
  const fake = harnessHome(t);
  const { talk } = await startNetwork(t, fake.home);

  assert.equal((await talk.receiptOn(await talk.say("linger"))).status, "answered");
  await until(gone(fake.pidIn(fake.child)), "lingering child to be terminated");
});

for (const [kind, name] of [["claude", "Claude Code"], ["agy", "agy"]] as const) {
  test(`${name} turn completes and agent shuts down cleanly even when a detached child holds stdio open`, { timeout }, async (t) => {
    const fake = harnessHome(t, kind);
    stopAfter(t, () => {
      if (existsSync(fake.child) && !gone(fake.pidIn(fake.child))()) process.kill(fake.pidIn(fake.child));
    });
    const { killed, talk } = await startKillable(t, fake.home);

    const asked = await talk.say("detach");
    assert.equal((await talk.receiptOn(asked)).status, "answered");
    const stopped = await within(5_000, killed.kill("SIGTERM"), "agent process to exit");
    assert.equal(stopped.code, 0, stopped.stderr);
    assert.ok(!gone(fake.pidIn(fake.child))(), "detached child stays alive independently");
  });
}

for (const [then, late] of [["exiting on stdin EOF", "leave"], ["hanging", "stay"]] as const) {
  test(`agy recovers from a missing session reported on stderr after stdout closes (${then})`, { timeout }, async (t) => {
    const fake = harnessHome(t, "agy");
    const { talk } = await startNetwork(t, fake.home);

    assert.equal((await talk.receiptOn(await talk.say("hello"))).status, "answered");
    rmSync(fake.sessions);
    writeFileSync(fake.late, late);
    assert.equal((await talk.receiptOn(await talk.say("still there?"))).status, "answered");
    assert.equal(fake.runs().filter((entry) => entry.method === "session/new").length, 2);
  });
}

test("message lost when agy exits before prompt delivery is replayed on the next turn", { timeout }, async (t) => {
  const fake = harnessHome(t, "agy");
  const { talk } = await startNetwork(t, fake.home);

  assert.equal((await talk.receiptOn(await talk.say("hello"))).status, "answered");
  writeFileSync(fake.quit, "");
  assert.equal((await talk.receiptOn(await talk.say("A: lost on the way"))).status, "failed");
  rmSync(fake.quit);
  assert.equal((await talk.receiptOn(await talk.say("B: and now"))).status, "answered");
  const text = JSON.stringify(fake.runs().filter((entry) => entry.method === "session/prompt").at(-1)?.params?.prompt);
  assert.ok(text.includes("A: lost on the way") && text.indexOf("A: lost on the way") < text.indexOf("B: and now"), text);
});

test("agy agent replies with text after its last tool call and auto-approves only Shrimpy MCP tools", { timeout }, async (t) => {
  const fake = harnessHome(t, "agy");
  const { talk } = await startNetwork(t, fake.home);

  assert.equal((await talk.receiptOn(await talk.say("narrate"))).status, "answered");
  assert.deepEqual((await talk.replies()).map((reply) => reply.text), ["Done."], "pre-tool text stays in the session transcript");
  const logged = fake.runs();
  assert.ok(logged.some((entry) => entry.method === "session/set_mode" && entry.params?.modeId === "auto"));
  assert.deepEqual(
    logged.flatMap((entry) => (entry.permission === undefined ? [] : [[entry.permission, entry.outcome]])),
    [["own", "allow"], ["shell", "deny"], ["posing", "deny"]],
    "allows Shrimpy MCP tool and denies non-MCP commands even if they mention Shrimpy",
  );
  const session = logged.find((entry) => entry.method === "session/new");
  assert.ok(session !== undefined);

  assert.equal((await talk.receiptOn(await talk.say("again"))).status, "answered");
  const resumed = fake.runs().find((entry) => entry.method === "session/resume");
  assert.ok(resumed !== undefined, "next turn resumes existing session");
});

test("agy non-end_turn stopReason fails without posting partial output, and lost sessions recreate", { timeout }, async (t) => {
  const fake = harnessHome(t, "agy");
  const { talk } = await startNetwork(t, fake.home);

  const short = await talk.receiptOn(await talk.say("write a lot"));
  assert.equal(short.status, "failed");
  assert.deepEqual(await talk.replies(), [], "partial output is not posted on failure");

  rmSync(fake.sessions);
  assert.equal((await talk.receiptOn(await talk.say("still there?"))).status, "answered");
  assert.equal(fake.runs().filter((entry) => entry.method === "session/new").length, 2, "creates a new session after failed resume");
});

test("/stop during agy session setup skips prompting and replays the message on the next turn", { timeout }, async (t) => {
  const fake = harnessHome(t, "agy");
  const { talk } = await startNetwork(t, fake.home);

  writeFileSync(fake.hold, "");
  const asked = await talk.say("hello");
  await until(() => fake.runs().some((entry) => entry.method === "session/set_mode"), "agy session/set_mode call");
  await talk.say("/stop");
  await until(() => fake.runs().some((entry) => entry.method === "session/cancel"), "agy session/cancel notification");
  rmSync(fake.hold);
  assert.equal((await talk.receiptOn(asked)).status, "stopped");
  assert.ok(!fake.runs().some((entry) => entry.method === "session/prompt"), "prompt was never sent");

  assert.equal((await talk.receiptOn(await talk.say("and now"))).status, "answered");
  const prompt = fake.runs().find((entry) => entry.method === "session/prompt")?.params?.prompt;
  const text = JSON.stringify(prompt);
  assert.ok(text.includes("hello") && text.indexOf("hello") < text.indexOf("and now"), "replays unprompted message before the new message");
});
