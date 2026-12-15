import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_WAKE_POLICY, type WakePolicy } from "../../contracts/agent/index.ts";
import type { ChatEvent, Member, Receipt } from "../../contracts/chat/index.ts";
import { wakingOf } from "./wake.ts";

// IDs mean nothing, so any will do for members who only have to be told apart.
const zach: Member = { id: "mem_a", kind: "person", name: "zach" };
const scout: Member = { id: "mem_b", kind: "agent", name: "scout" };
const helper: Member = { id: "mem_c", kind: "agent", name: "helper" };

interface Parts {
  kind?: ChatEvent["kind"];
  /** Who did it. */
  actor?: Member;
  /** Who wrote the message it names. */
  author?: Member;
  mentions?: string[];
  deleted?: boolean;
  receipts?: Receipt[];
  /** What a receipt says: silent, unless it is an answer, which points at a reply. */
  answered?: boolean;
}

function anEvent({
  kind = "posted",
  actor = zach,
  author = actor,
  mentions = [scout.id],
  deleted = false,
  receipts = [],
  answered = false,
}: Parts = {}): ChatEvent {
  const base = {
    id: "evt_1",
    seq: 7,
    at: 2000,
    channelId: "ch_1",
    threadId: "th_1",
    actor,
    receipts,
  };
  const message = { id: "msg_1", channelId: "ch_1", threadId: "th_1", author, sentAt: 1000, mentions, deleted, preview: "Shall I deploy it now?", attachments: [] };
  switch (kind) {
    case "posted":
      return { ...base, message, kind, text: "hello", mentions, attachments: [] };
    case "edited":
      return { ...base, message, kind, text: "hello", mentions };
    case "deleted":
      return { ...base, message, kind };
    case "reacted":
    case "unreacted":
      return { ...base, message, kind, emoji: "👍" };
    case "receipted":
      return answered
        ? { ...base, message, kind, event: "evt_0", status: "answered", reply: "msg_2", detail: null }
        : { ...base, message, kind, event: "evt_0", status: "silent", reply: null, detail: null };
    case "fired":
      return { ...base, wakeId: "wake_1", kind, wake: { kind: "trigger", name: "groceries", firedAt: 2000, prompt: "Make the week's list.", output: null } };
  }
}

/** Whether an event in a room wakes the agent. */
const wakes = (event: ChatEvent, policy: WakePolicy = DEFAULT_WAKE_POLICY): boolean => wakingOf(scout, event, policy, "room") !== undefined;

test("what wakes the agent in a room is the room's policy, and the default is people", () => {
  // What each policy does with one kind of message: the agent is mentioned, someone else is, nobody is, by a person or an agent.
  const messages = {
    "a person mentions the agent": anEvent({ mentions: [scout.id] }),
    "a person mentions someone else": anEvent({ mentions: ["mem_d"] }),
    "a person mentions nobody": anEvent({ mentions: [] }),
    "a person edits a message that mentions nobody": anEvent({ kind: "edited", mentions: [] }),
    "an agent mentions the agent": anEvent({ actor: helper, mentions: [scout.id] }),
    "an agent mentions someone else": anEvent({ actor: helper, mentions: ["mem_d"] }),
    "an agent mentions nobody": anEvent({ actor: helper, mentions: [] }),
    "an agent edits a message that mentions nobody": anEvent({ kind: "edited", actor: helper, mentions: [] }),
    "a person reacts to a message of the agent's": anEvent({ kind: "reacted", author: scout, mentions: [helper.id] }),
  };
  const woken = (policy: WakePolicy): string[] => Object.entries(messages).filter(([, event]) => wakes(event, policy)).map(([what]) => what);

  assert.deepEqual(woken("none"), [], "nothing, a reaction included");
  assert.deepEqual(woken("mentions"), [
    "a person mentions the agent",
    "an agent mentions the agent",
    "a person reacts to a message of the agent's",
  ]);
  // A person who names someone else is talking to them, and a person who names nobody is talking to the room.
  assert.deepEqual(woken("people"), [
    "a person mentions the agent",
    "a person mentions nobody",
    "a person edits a message that mentions nobody",
    "an agent mentions the agent",
    "a person reacts to a message of the agent's",
  ]);
  assert.deepEqual(woken("all"), Object.keys(messages));
  assert.deepEqual(woken(DEFAULT_WAKE_POLICY), woken("people"));

  // Whatever the policy but none, a reaction to someone else's message, taking a reaction back, a delete and a trigger's line wake nobody.
  for (const policy of ["mentions", "people", "all"] as const) {
    assert.equal(wakes(anEvent({ kind: "fired", actor: helper }), policy), false);
    assert.equal(wakes(anEvent({ kind: "reacted", author: zach }), policy), false);
    assert.equal(wakes(anEvent({ kind: "reacted", author: helper, mentions: [zach.id] }), policy), false);
    assert.equal(wakes(anEvent({ kind: "unreacted", author: scout, mentions: [zach.id] }), policy), false);
    assert.equal(wakes(anEvent({ kind: "deleted" }), policy), false);
    // What the agent does itself never wakes it: its own reply comes back in its feed, and answering it would never end.
    assert.equal(wakes(anEvent({ kind: "posted", actor: scout, mentions: [zach.id] }), policy), false);
    assert.equal(wakes(anEvent({ kind: "reacted", actor: scout, author: scout, mentions: [zach.id] }), policy), false);
    // Nor does an event of a message that was deleted since, or one the agent already left a receipt on.
    for (const kind of ["posted", "edited", "reacted"] as const) {
      assert.equal(wakes(anEvent({ kind, author: kind === "reacted" ? scout : zach, deleted: true }), policy), false, kind);
    }
    const receipt = { memberId: scout.id, event: "evt_1", status: "skipped" as const, reply: null, detail: null };
    assert.equal(wakes(anEvent({ receipts: [receipt] }), policy), false);
    assert.equal(wakes(anEvent({ receipts: [{ ...receipt, memberId: helper.id }] }), policy), true);
  }

  // A receipt wakes nobody, except one that says another member answered a message of the agent's own that mentioned them,
  // whose reply the agent will ask for, under every policy but none.
  assert.equal(wakes(anEvent({ kind: "receipted", actor: helper, author: scout, mentions: [helper.id] })), false, "silent");
  assert.equal(wakes(anEvent({ kind: "receipted", actor: helper, author: zach })), false);
  const answer = anEvent({ kind: "receipted", actor: helper, author: scout, mentions: [helper.id], answered: true });
  for (const policy of ["mentions", "people", "all"] as const) assert.equal(wakingOf(scout, answer, policy, "room")?.kind, "answer", policy);
  assert.equal(wakes(answer, "none"), false);
  assert.equal(wakes(anEvent({ kind: "receipted", actor: helper, author: scout, mentions: [zach.id], answered: true })), false, "it did not mention them");
  assert.equal(wakes(anEvent({ kind: "receipted", actor: helper, author: zach, mentions: [helper.id], answered: true })), false, "it is not the agent's message");
  assert.equal(wakes(anEvent({ kind: "receipted", actor: helper, author: scout, mentions: [helper.id], answered: true, deleted: true })), false);
});
