import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { AGENT_HOME_VARIABLE } from "../contracts/agent/index.ts";
import { loadHome, saveMembership } from "../contracts/agent/node.ts";
import { memberNamed } from "../contracts/chat/testing/index.ts";
import { newToken } from "../contracts/gateway/node.ts";
import { linkTestAgent, startTestGateway } from "../contracts/gateway/testing/index.ts";
import { useRuntimeDir } from "../lib/testing/index.ts";
import {
  declareLocalModel,
  serve,
  setAdmin,
  shrimpy,
  shrimpyInBackground,
  startAgentShell,
  startModelServer,
  untilLinked,
  useShrimpyDir,
} from "./testing/index.ts";

/*
 * What a command does when it runs in the shell of one agent and is about another. Every `shrimpy` is its own
 * process, and so are the gateway and the agents.
 */

const timeout = 90_000;

/** The administrator there is when no agent is one: the person who runs the gateway. */
const person = userInfo().username;

test("in an agent's shell, a sessions command about another agent takes an admin and the gateway", { timeout }, async (t) => {
  useRuntimeDir(t);
  const model = await startModelServer(t);
  const gateway = await startTestGateway(t);
  const served: Record<string, Awaited<ReturnType<typeof serve>>> = {};
  for (const name of ["scout", "rex"]) {
    assert.equal((await shrimpy(["agent", "init", name, "--model", "local/test-model"])).code, 0);
    const home = join(useShrimpyDir(t), "agents", name);
    declareLocalModel(home, { url: model.url, model: "test-model" });
    served[name] = await serve(t, home);
    await untilLinked("agent", name);
  }
  const scout = served.scout?.listening.home ?? "";
  const rex = served.rex?.listening.home ?? "";
  const inScoutsShell = { env: { [AGENT_HOME_VARIABLE]: scout } };
  // The first agent a roster has is an admin, so scout is made an ordinary agent first.
  await setAdmin(t, (await memberNamed(t, "scout")).id, false);

  // About itself, which is what it is with no --agent, it goes by the home's path, as ever. About rex, by its name, it goes through the gateway as scout, and rex refuses.
  const own = await shrimpy(["sessions", "list"], inScoutsShell);
  assert.equal(own.code, 0, own.stderr);
  const refused = await shrimpy(["sessions", "list", "--agent", "rex"], inScoutsShell);
  assert.equal(refused.code, 1, refused.stdout);
  assert.ok(refused.stderr.includes(person), `it says who to ask:\n${refused.stderr}`);
  assert.equal((await shrimpy(["agent", "status", "--agent", "rex"], inScoutsShell)).code, 1, "and so does asking whether it is running");
  assert.equal((await shrimpy(["sessions", "list", "--agent", "rex"])).code, 0, "while the person who runs the gateway is told");

  // Promoted at the gateway, scout may, at once.
  await setAdmin(t, (await memberNamed(t, "scout")).id, true);
  const admitted = await shrimpy(["sessions", "list", "--agent", "rex"], inScoutsShell);
  assert.equal(admitted.code, 0, admitted.stderr);
  const status = await shrimpy(["agent", "status", "--agent", "rex"], inScoutsShell);
  assert.equal((JSON.parse(status.stdout) as { running: boolean }).running, true);
  const byPath = await shrimpy(["agent", "status", "--agent", rex], inScoutsShell);
  assert.equal((JSON.parse(byPath.stdout) as { pid: number }).pid, served.rex?.listening.pid, "and by its home's path, through the gateway all the same");

  // With no gateway, no agent is found by its name, nor another agent from an agent's shell, and the commands that go by the home's path still work.
  await gateway.outage();
  assert.equal((await shrimpy(["sessions", "list", "--agent", "rex"], inScoutsShell)).code, 1);
  assert.equal((await shrimpy(["sessions", "list", "--agent", rex], inScoutsShell)).code, 1);
  assert.equal((await shrimpy(["sessions", "list", "--agent", "rex"])).code, 1);
  assert.equal((await shrimpy(["sessions", "list"], inScoutsShell)).code, 0, "its own agent does not need it");
  assert.equal((await shrimpy(["sessions", "list", "--agent", scout], inScoutsShell)).code, 0, "even when its home is named");
  assert.equal((await shrimpy(["sessions", "list", "--agent", rex])).code, 0, "and neither does a person, by the home's path");
});

test("in an agent's shell, changing another agent's files or reading what it is told takes an admin", { timeout }, async (t) => {
  await startTestGateway(t);
  const scout = await startAgentShell(t, "scout");
  assert.equal((await shrimpy(["agent", "init", "rex", "--model", "local/test-model"])).code, 0);
  const rexHome = join(useShrimpyDir(t), "agents", "rex");
  // Rex is on the roster, with its member ID in its home, as an agent that has run is, and nothing runs there.
  const token = newToken();
  const joined = await linkTestAgent(t, "rex", { token });
  await joined.stop();
  saveMembership(rexHome, { token, memberId: joined.you.id });
  const trigger = join(rexHome, "triggers", "nightly.md");
  const addToRex = ["triggers", "add", "nightly", "--every", "1h", "--thread", "th_aaaaaaaaaaaa", "Tidy.", "--agent", "rex"];

  const refused = await scout.run(addToRex);
  const wakeRefused = await scout.run(["wake", "ops", "all", "--agent", "rex"]);
  const contextRefused = await scout.run(["agent", "context", "--agent", "rex"]);

  assert.deepEqual([refused.code, wakeRefused.code, contextRefused.code], [1, 1, 1]);
  assert.ok(refused.stderr.includes(person), `it says who to ask:\n${refused.stderr}`);
  assert.equal(existsSync(trigger), false, "nothing was written");
  assert.deepEqual(loadHome(rexHome).wake, {});

  // The agent's own triggers are its to change, and once the person has made it an admin so are another's.
  const own = await scout.run(["triggers", "add", "nightly", "--every", "1h", "--thread", "th_aaaaaaaaaaaa", "Tidy."]);
  assert.equal(own.code, 0, own.stderr);
  assert.ok(existsSync(join(scout.home, "triggers", "nightly.md")));
  await setAdmin(t, scout.member.id, true);
  const allowed = await scout.run(addToRex);
  assert.equal(allowed.code, 0, allowed.stderr);
  assert.ok(existsSync(trigger));

  // A name nobody on the roster has changes no home, not even one in the folder that has never joined and keeps no member ID.
  assert.equal((await shrimpy(["agent", "init", "maya", "--model", "local/test-model"])).code, 0);
  assert.equal((await scout.run(["triggers", "add", "nightly", "--every", "1h", "--thread", "th_aaaaaaaaaaaa", "Tidy.", "--agent", "mya"])).code, 1);
  assert.equal(existsSync(join(useShrimpyDir(t), "agents", "maya", "triggers", "nightly.md")), false);
});

test("in an agent's shell, agent init, agent serve and up take an admin", { timeout }, async (t) => {
  const gateway = await startTestGateway(t);
  const model = await startModelServer(t);
  const scout = await startAgentShell(t, "scout");
  const folder = useShrimpyDir(t);

  // Ordinary agent: init, serve and up are all refused and name who to ask.
  const initRefused = await scout.run(["agent", "init", "rex", "--model", "local/test-model"]);
  assert.equal(initRefused.code, 1, initRefused.stdout);
  assert.ok(initRefused.stderr.includes(person), `init says who to ask:\n${initRefused.stderr}`);
  assert.equal(existsSync(join(folder, "agents", "rex")), false, "no home was created");

  assert.equal((await shrimpy(["agent", "init", "rex", "--model", "local/test-model"])).code, 0);
  const rexHome = join(folder, "agents", "rex");
  declareLocalModel(rexHome, { url: model.url, model: "test-model" });
  const serveRefused = await scout.run(["agent", "serve", "rex"]);
  const upRefused = await scout.run(["up", "rex"]);
  assert.deepEqual([serveRefused.code, upRefused.code], [1, 1]);
  assert.ok(serveRefused.stderr.includes(person), `serve says who to ask:\n${serveRefused.stderr}`);
  assert.ok(upRefused.stderr.includes(person), `up says who to ask:\n${upRefused.stderr}`);

  // Promoted to admin: all three work, and up strips SHRIMPY_AGENT_HOME from the programs it starts.
  await setAdmin(t, scout.member.id, true);
  const initAllowed = await scout.run(["agent", "init", "maya", "--model", "local/test-model"]);
  assert.equal(initAllowed.code, 0, initAllowed.stderr);
  assert.equal(existsSync(join(folder, "agents", "maya", "agent.json")), true);

  const inScoutsShell = { env: { [AGENT_HOME_VARIABLE]: scout.home } };
  const served = await serve(t, rexHome, [], inScoutsShell);
  await untilLinked("agent", "rex");
  await served.stop();

  const up = shrimpyInBackground(t, ["up", "rex"], { ...inScoutsShell, untilStopped: true });
  await untilLinked("agent", "rex");
  up.kill("SIGTERM");
  assert.equal((await up.finished).code, 0, up.output().stderr);

  // Without the gateway, an agent's shell can't verify admin status, so init is refused.
  await gateway.outage();
  const offline = await scout.run(["agent", "init", "kelp", "--model", "local/test-model"]);
  assert.equal(offline.code, 1, offline.stdout);
  assert.equal(existsSync(join(folder, "agents", "kelp")), false);
});
