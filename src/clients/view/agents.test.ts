import assert from "node:assert/strict";
import { test } from "node:test";
import { CONNECTING } from "../network/index.ts";
import type { Model } from "../state/index.ts";
import { aChatServer, aDm, agentMember, aListing, aModel, anAgent, aThread, startRig } from "../state/testing/index.ts";
import { type AgentsLevel, agentsLevel, searchLevel } from "./index.ts";

/*
 * Which agents are listed when there are many of them, and finding one by its name.
 */

const at = { now: Date.now(), self: "this test" };

/** `count` agents' names, in the order they are listed. */
const names = (count: number): string[] => Array.from({ length: count }, (_, index) => `agent-${String(index + 1).padStart(2, "0")}`);

/** The person's DMs with the agents they wrote to, the one they wrote to last at the end, and 2 new messages in each DM. */
const wroteTo = (agents: string[]): Model["dms"] =>
  Object.fromEntries(agents.map((name, index) => [agentMember(name).id, { ...aDm(name, [aThread("th_1")], index + 1), unread: { th_1: 2 } }]));

/** A model with these agents and a chat server, all linked. */
const withAgents = (agents: string[], parts: Partial<Model> = {}): Model => aModel({ listing: aListing([...agents.map((name) => anAgent(name)), aChatServer()]), ...parts });

const named = (rows: AgentsLevel["rows"] | undefined): string[] | undefined => rows?.map((row) => row.name);

test("up to 12 agents are all listed, and of more the 8 the person last wrote to, by name, with every agent under them", () => {
  const twelve = agentsLevel(withAgents(names(12), { dms: wroteTo(["agent-03"]) }), at);
  assert.deepEqual([named(twelve.listed), twelve.all], [names(12), undefined]);

  // They wrote to 10 of 14, and first to agent-02 and agent-14, which are left out.
  const written = ["agent-02", "agent-14", "agent-13", "agent-01", "agent-09", "agent-04", "agent-12", "agent-07", "agent-05", "agent-10"];
  const fourteen = agentsLevel(withAgents(names(14), { dms: wroteTo(written) }), at);
  assert.deepEqual(named(fourteen.listed), ["agent-01", "agent-04", "agent-05", "agent-07", "agent-09", "agent-10", "agent-12", "agent-13"]);
  assert.deepEqual(named(fourteen.all?.rows), names(14), "a listed agent is among all of them too");
  assert.deepEqual([fourteen.all?.unlisted, fourteen.all?.unread, fourteen.unread], [6, 4, 20], "what is new with the agents that aren't listed is counted apart");

  const few = agentsLevel(withAgents(names(13), { dms: wroteTo(["agent-11", "agent-03"]) }), at);
  assert.deepEqual([named(few.listed), few.all?.unlisted], [["agent-03", "agent-11"], 11], "no agent they never wrote to fills the list up");
});

test("with more than 12 agents none are listed until chat has said whom the person wrote to, and all of them are there when it can't", () => {
  const connecting = agentsLevel(withAgents(names(13), { chat: CONNECTING }), at);
  assert.deepEqual([connecting.rows, connecting.all, connecting.empty], [[], undefined, undefined]);
  const away = agentsLevel(withAgents(names(13), { chat: { state: "down", why: { kind: "not-linked" } } }), at);
  assert.deepEqual([away.listed, named(away.all?.rows)], [[], names(13)]);
});

test("an agent the person writes to in its DM is listed at once, and one that writes to them or is named in a room isn't", { timeout: 60_000 }, async (t) => {
  const rig = await startRig(t, { agents: names(13) });
  const listed = (model: Model): string[] | undefined => named(agentsLevel(model, at).listed);
  await rig.thread("agent-13", "how full is the disk");
  await rig.until((model) => listed(model)?.join() === "agent-13", "the agent they wrote to");

  const you = await rig.person();
  const asFirst = await rig.asAgent("agent-01");
  const started = await asFirst.createThread((await asFirst.openDm(you.me.id)).id, null);
  await asFirst.post(started.id, "the build failed");
  const room = await you.createRoom("ops", [(await rig.member("agent-03")).id]);
  const [pinned] = await you.threads(room.id);
  await you.post(pinned?.id ?? "", "@agent-03 can you look at the build?");
  await rig.thread("agent-02", "any news");
  const next = await rig.until((model) => listed(model)?.includes("agent-02") === true, "the next agent they wrote to");
  assert.deepEqual(listed(next), ["agent-02", "agent-13"]);
});

test("a search finds agents by the start of their name or of a word in it, before it has searched the messages", () => {
  const agents = ["harbor", "night-harvest", "orchard", "Haru"];
  const found = (query: string): string[] | undefined => named(searchLevel(withAgents(agents, { search: { query, hits: undefined, problem: undefined } }), at)?.agents);
  assert.deepEqual(found("har"), ["harbor", "Haru", "night-harvest"], "those whose name starts with it first");
  assert.deepEqual(found("HARV nig"), ["night-harvest"], "every word typed has to fit");
  assert.deepEqual([found("har x"), found("")], [[], []]);
});
