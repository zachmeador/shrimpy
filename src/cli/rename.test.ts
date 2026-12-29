import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { basename, join } from "node:path";
import { test, type TestContext } from "node:test";
import { AGENT_HOME_VARIABLE, AGENT_SHELL_VARIABLE } from "../contracts/agent/index.ts";
import { initHome, loadHome, readMembership, shellMark, takeOwnerLock } from "../contracts/agent/node.ts";
import { startTestGateway } from "../contracts/gateway/testing/index.ts";
import { eventually, tempDir, until } from "../lib/testing/index.ts";
import {
  agentHome,
  declareLocalModel,
  launchUp,
  onTheRoster,
  serve,
  shrimpy,
  shrimpyInBackground,
  startModelServer,
  untilLinked,
  useShrimpyDir,
} from "./testing/index.ts";

/*
 * Renaming an agent renames its home's folder, so that the folders in `agents/`
 * are the agents by name. The process that runs the agent moves its own home.
 * The command moves the home of an agent that isn't running.
 */

const timeout = 90_000;

async function scoutInFolder(t: TestContext) {
  const model = await startModelServer(t);
  const agents = join(useShrimpyDir(t), "agents");
  assert.equal((await shrimpy(["agent", "init", "scout", "--model", "local/test-model"])).code, 0);
  declareLocalModel(join(agents, "scout"), { url: model.url, model: "test-model" });
  return { model, agents, homes: () => readdirSync(agents).sort() };
}

async function rename(from: string, to: string): Promise<string> {
  const renamed = await shrimpy(["members", "rename", from, to]);
  assert.equal(renamed.code, 0, renamed.stderr);
  return renamed.stdout;
}

test("an agent renamed during a turn finishes it, moves its home, and goes on under up as the same process and member", { timeout }, async (t) => {
  const { model, agents, homes } = await scoutInFolder(t);
  const up = launchUp(t, []);
  const before = await up.until(untilLinked("agent", "scout"));
  const [running] = (await up.programs()).filter((program) => program.kind === "agent");
  // A trigger that waits must not keep the agent from moving.
  assert.equal((await shrimpy(["run", "scout", "check back"])).code, 0);

  const asked = model.requests.length;
  const turn = shrimpyInBackground(t, ["run", "scout", "answer in a moment"]);
  await until(() => model.requests.length > asked, "the model to start answering");
  await rename("scout", "sparrow");
  assert.deepEqual(homes(), ["scout"], "the home stays while the turn runs");
  const answered = await turn.finished;
  assert.equal(answered.code, 0, answered.stderr);
  assert.match(answered.stdout, /word20/, "the whole answer");

  await until(() => homes().join() === "sparrow", "the home to move");
  const after = await up.until(untilLinked("agent", "sparrow"));
  assert.deepEqual([after.member, loadHome(join(agents, "sparrow")).name], [before.member, "sparrow"]);
  const [thread] = /th_\w+/.exec(answered.stderr) ?? [];
  assert.ok(thread !== undefined, answered.stderr);
  const answer = await shrimpy(["run", "sparrow", "hello again", "--thread", thread]);
  assert.equal(answer.code, 0, answer.stderr);
  const said = JSON.stringify(model.requests.at(-1)?.body.messages);
  assert.ok(said.includes("You are sparrow, an agent in Shrimpy.") && said.includes("answer in a moment"), "it has its new name and its history");

  const programs = (await up.programs()).filter((program) => program.kind === "agent");
  assert.deepEqual(programs.map((program) => program.pid), [running?.pid], "the same process runs it, and no other");
  assert.equal(up.output().stderr, "");
});

test("up keeps an agent that was renamed, and starts a new one made at once in its old folder", { timeout }, async (t) => {
  const { model, agents, homes } = await scoutInFolder(t);
  // It looks seldom enough that the new home is there by the time it does.
  const up = launchUp(t, [], { pace: { lookMs: 4_000, pauseMs: 200, longestPauseMs: 1_000, stableMs: 60_000 } });
  await up.until(untilLinked("agent", "scout"));
  const [first] = (await up.programs()).filter((program) => program.kind === "agent");

  const next = join(tempDir(t, "next"), "scout");
  initHome(next, { name: "scout", model: { provider: "local", id: "test-model" } });
  declareLocalModel(next, { url: model.url, model: "test-model" });
  await rename("scout", "sparrow");
  await until(() => homes().join() === "sparrow", "the home to move");
  renameSync(next, join(agents, "scout"));

  await up.until(untilLinked("agent", "scout"));
  await up.until(untilLinked("agent", "sparrow"));
  const pids = (await up.programs()).filter((program) => program.kind === "agent").map((program) => program.pid);
  assert.equal(pids.length, 2);
  assert.ok(first !== undefined && pids.includes(first.pid), "the renamed agent is the process it was");

  // up still follows both: a home that is taken away has its own agent stopped, and not the other's.
  renameSync(join(agents, "scout"), join(tempDir(t, "away"), "scout"));
  const left = await eventually(
    async () => (await up.programs()).filter((program) => program.kind === "agent").map((program) => program.pid),
    (running) => running.length === 1,
    { what: "the new agent to stop", timeoutMs: 30_000 },
  );
  assert.deepEqual(left, [first.pid]);
});

test("renaming an agent that isn't running moves its home at once, and is refused where another home has that name", { timeout }, async (t) => {
  const { agents, homes } = await scoutInFolder(t);
  await startTestGateway(t);
  const roster = await onTheRoster(t);
  const running = await serve(t, join(agents, "scout"));
  const { member } = await untilLinked("agent", "scout");
  await running.stop();

  mkdirSync(join(agents, "heron"));
  symlinkSync(join(agents, "nowhere"), join(agents, "egret"));
  for (const taken of ["heron", "egret"]) {
    const refused = await shrimpy(["members", "rename", "scout", taken]);
    assert.equal(refused.code, 1);
    assert.ok(refused.stderr.includes(join(agents, taken)), refused.stderr);
    assert.ok((await roster.members()).some((each) => each.name === "scout"), "it keeps its name");
  }
  rmSync(join(agents, "egret"));

  assert.ok((await rename("scout", "sparrow")).includes(join(agents, "sparrow")));
  assert.deepEqual(homes(), ["heron", "sparrow"]);
  assert.equal(readMembership(join(agents, "sparrow"))?.memberId, member);
  assert.equal(loadHome(join(agents, "sparrow")).name, "sparrow");
});

test("a rename that couldn't move the home says so, and is finished by running it again", { timeout, skip: process.getuid?.() === 0 && "root can write anywhere" }, async (t) => {
  const { agents, homes } = await scoutInFolder(t);
  await startTestGateway(t);
  const running = await serve(t, join(agents, "scout"));
  await untilLinked("agent", "scout");
  await running.stop();

  chmodSync(agents, 0o500);
  const cut = await shrimpy(["members", "rename", "scout", "sparrow"]).finally(() => chmodSync(agents, 0o700));
  assert.equal(cut.code, 1);
  assert.ok(cut.stderr.includes("shrimpy members rename sparrow sparrow"), cut.stderr);
  assert.deepEqual(homes(), ["scout"]);
  assert.ok((await rename("sparrow", "sparrow")).includes(join(agents, "sparrow")));
  assert.deepEqual([homes(), loadHome(join(agents, "sparrow")).name], [["sparrow"], "sparrow"]);
});

test("a command left over from before a rename acts as nobody, whoever has the old folder now", { timeout }, async (t) => {
  const { agents } = await scoutInFolder(t);
  await startTestGateway(t);
  const home = join(agents, "scout");
  const running = await serve(t, home);
  await untilLinked("agent", "scout");
  await running.stop();

  // As the launcher in the home runs it, and as another shrimpy on the PATH is run once the launcher is gone.
  const mark = { [AGENT_SHELL_VARIABLE]: shellMark(home) };
  const shells = [{ ...mark, [AGENT_HOME_VARIABLE]: home }, mark];
  for (const env of shells) assert.equal((await shrimpy(["members"], { env })).code, 0);
  await rename("scout", "sparrow");
  for (const env of shells) assert.equal((await shrimpy(["members"], { env })).code, 1, "with nothing at the old path");
  assert.equal((await shrimpy(["agent", "init", "scout", "--model", "local/test-model"])).code, 0);
  for (const env of shells) assert.equal((await shrimpy(["agent", "status"], { env })).stdout, "", "with another agent there");
});

test("a start that finds its home gone doesn't make it again", (t) => {
  const home = join(tempDir(t, "agents"), "scout");
  assert.throws(() => takeOwnerLock(home));
  assert.equal(existsSync(home), false);
});

test("an agent renamed while it was stopped elsewhere moves its home when it starts, unless another home has that name", { timeout }, async (t) => {
  const { agents, homes } = await scoutInFolder(t);
  await startTestGateway(t);
  const roster = await onTheRoster(t);
  const first = await serve(t, join(agents, "scout"));
  const member = (await untilLinked("agent", "scout")).member ?? "";
  await first.stop();

  await roster.rename(member, "sparrow");
  const second = await serve(t, join(agents, "scout"));
  await until(() => homes().join() === "sparrow", "the home to move");
  await untilLinked("agent", "sparrow");

  mkdirSync(join(agents, "heron"));
  await roster.rename(member, "heron");
  await until(() => second.output().stderr.includes(join(agents, "heron")), "it to say why its home stays");
  assert.deepEqual(homes(), ["heron", "sparrow"]);
  await until(() => loadHome(join(agents, "sparrow")).name === "heron", "its agent.json to have the name");
});

test("a home outside agents/ keeps its folder when its agent is renamed", { timeout }, async (t) => {
  const home = await agentHome(t, await startModelServer(t));
  await startTestGateway(t);
  const running = await serve(t, home);
  await untilLinked("agent", "scout");
  await rename("scout", "sparrow");
  await until(() => loadHome(home).name === "sparrow", "its agent.json to have the name");
  assert.ok(existsSync(home), `${basename(home)} stays`);
  await running.stop();
});
