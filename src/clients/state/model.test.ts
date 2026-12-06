import assert from "node:assert/strict";
import { test } from "node:test";
import { type AgentView, stillFlagsIn } from "./agents.ts";
import { agentEntries, type Model, nextSide } from "./model.ts";
import { aChatServer, agentMember, agentView, aListing, aModel, anAgent, aSession, sessionView } from "./testing/index.ts";

test("each agent's view of the session behind a thread comes on show in turn, the list's agent first, then the conversation", () => {
  const [scout, lurker, mechanic] = ["scout", "lurker", "mechanic"].map(agentMember);
  assert.ok(scout && lurker && mechanic);
  const room = { kind: "room" as const, id: "ch_2" };
  const on = (side: string | undefined): Model =>
    aModel({
      listing: aListing([anAgent("scout"), anAgent("lurker"), anAgent("mechanic"), aChatServer()]),
      open: { list: { kind: "agent", id: scout.id }, item: { kind: "thread", place: room, thread: "th_1", side } },
      behind: { [mechanic.id]: sessionView(), [scout.id]: sessionView(), [lurker.id]: sessionView() },
    });
  const sides: (string | undefined)[] = [];
  let side: string | undefined;
  for (let turn = 0; turn < 4; turn += 1) {
    side = nextSide(on(side));
    sides.push(side);
  }

  assert.deepEqual(sides, [scout.id, lurker.id, mechanic.id, undefined]);
  assert.equal(nextSide({ ...on(undefined), behind: {} }), undefined, "with no session behind the thread, the conversation stays");
  assert.equal(nextSide({ ...on(lurker.id), behind: { [scout.id]: sessionView() } }), undefined, "and a view whose session went gives way to it");
});

test("what an agent runs counts only while its Agent object is live, whatever its link waits on, and its standing triggers stay", () => {
  const scout = agentMember("scout");
  const said: Partial<AgentView> = {
    sessions: [aSession("th_2", { working: true })],
    processes: [{ id: "proc_1", threadId: "th_1", command: "sleep 60", startedAt: 0 }],
    watches: [{ id: "w_1", fromThread: "th_1", toThread: "th_3", onAgent: agentMember("mechanic").id, onAgentName: "mechanic", startedAt: 0 }],
    onceTriggers: [{ id: "once_1", threadId: "th_1", askedAt: 0, due: 1, prompt: "Check the deploy" }],
    triggers: [{ name: "nightly", schedule: { every: "1h" }, thread: "th_1", on: true, next: 1, last: null, lastCheck: null }],
  };
  const withScout = (view: AgentView): Model => aModel({ listing: aListing([anAgent("scout"), aChatServer()]), agents: { [scout.id]: view } });
  const going = (model: Model) => ({ ...stillFlagsIn(model, "th_1"), working: agentEntries(model)[0]?.working });

  const all = { kill: true, drop: true, cancel: true, pause: true, resume: false, working: true };
  assert.deepEqual(going(withScout(agentView(said))), all);
  const sessionWaits = agentView({ ...said, link: { state: "down", why: { kind: "other-version" } }, live: true });
  assert.deepEqual(going(withScout(sessionWaits)), all, "its session waits on another version, and its Agent object is live");
  const lost = agentView({ ...said, link: { state: "down", why: { kind: "lost" } } });
  assert.deepEqual(going(withScout(lost)), { kill: false, drop: false, cancel: false, pause: true, resume: false, working: false });
});
