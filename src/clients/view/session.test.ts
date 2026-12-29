import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionItem } from "../../contracts/agent/index.ts";
import { agentMember, aListing, aMessage, aRoom, aThread, aThreadView, anAgent, aChatServer, onThread, sessionView, workingView, zach } from "../state/testing/index.ts";
import { sessionLevel, threadLevel } from "./index.ts";

const at = { now: Date.now(), self: "this test" };

const done = { how: "finished" as const, detail: null };
const called = { how: "called_tools" as const, detail: null };

test("the agent's view of a thread says where it is, what the session is doing with which model and at what cost, and whose views there are", () => {
  const [scout, lurker] = ["scout", "lurker"].map(agentMember);
  assert.ok(scout && lurker);
  const main = aThread("th_1", { pinned: 1, name: "general", channelId: "ch_2" });
  const room = { kind: "room" as const, id: "ch_2" };
  const busy = workingView([], { kind: "tool", name: "bash" });
  busy.status.queued.push({ when: "next_turn", text: "and the logs", source: null });
  busy.status.model = { provider: "local", id: "small" };
  busy.status.usage = { input: 48_210, output: 1_902, cost: 0 };
  const model = onThread("scout", main, aThreadView(main, []), {
    open: { list: { kind: "agent", id: scout.id }, item: { kind: "thread", place: room, thread: main.id, side: scout.id } },
    listing: aListing([anAgent("scout"), anAgent("lurker"), aChatServer()]),
    rooms: { ch_2: aRoom("ops", ["scout", "lurker"], [main]) },
    behind: { [scout.id]: busy, [lurker.id]: sessionView() },
  });

  const view = sessionLevel(model, at);
  assert.ok(view);
  for (const fact of ["#ops", "general"]) assert.ok(view.watching.includes(fact), fact);
  for (const fact of ["bash", "1 queued", "local/small", "48,210", "1,902"]) assert.ok(view.foot?.includes(fact), fact);
  assert.deepEqual(
    view.sides.map((side) => side.agent),
    [scout.id, lurker.id],
  );
  assert.ok(threadLevel(model, at)?.works[0]?.doing.includes("bash"), "the work beside the conversation says what the agent is doing too");
});

test("a message queued for two agents of a room is one input, and each command of an agent is one, even if the same command ran before", () => {
  const [scout, lurker] = ["scout", "lurker"].map(agentMember);
  assert.ok(scout && lurker);
  const main = aThread("th_1", { channelId: "ch_2" });
  const [one, two] = [workingView([], { kind: "working" }), workingView([], { kind: "working" })];
  const message = { when: "next_turn", text: "and the logs", source: { kind: "message" } } as const;
  const command = { when: "next_turn", text: "", source: { kind: "process", command: "make", state: "exited" } } as const;
  one.status.queued.push(message, command, command);
  // One agent takes it at its next step, and the other, which runs in an external harness, at its next turn.
  two.status.queued.push(command, { ...message, when: "next_step" });
  const model = onThread("scout", main, aThreadView(main, []), {
    open: { list: { kind: "agent", id: scout.id }, item: { kind: "thread", place: { kind: "room", id: "ch_2" }, thread: main.id, side: undefined } },
    rooms: { ch_2: aRoom("ops", ["scout", "lurker"], [main]) },
    behind: { [scout.id]: one, [lurker.id]: two },
  });
  assert.deepEqual(threadLevel(model, at)?.queued.map(({ what }) => what), ["and the logs", "$ make", "$ make", "$ make"]);
});

test("Watch view attaches an agent's reply pictures and files under its final text, without leaking mid-turn posts", () => {
  const scout = agentMember("scout");
  const place = { kind: "agent" as const, id: scout.id };
  const thread = aThread("th_1");
  const life = { id: "att_1", name: "life.png", mediaType: "image/png", size: 38_000, width: 400, height: 240 };
  const sheet = { id: "att_2", name: "driver-board-datasheet.pdf", mediaType: "application/pdf", size: 1_200_000, width: null, height: null };
  const interim = { id: "att_3", name: "interim.png", mediaType: "image/png", size: 12_000, width: 100, height: 100 };
  const lonely = { id: "att_4", name: "only.pdf", mediaType: "application/pdf", size: 4_000, width: null, height: null };

  const items: SessionItem[] = [
    // Turn 1: agent posts an interim message with a file via `post`, calls `attach` for its reply, and answers.
    { type: "user", entry: 1, at: 100, text: "check battery life", images: [] },
    { type: "assistant", entry: 2, at: 101, text: "", thinking: "", streaming: false, ended: called },
    { type: "tool", entry: 2, at: 101, id: "c1", name: "post", args: JSON.stringify({ text: "Working on it", attach: ["interim.png"] }), status: "done", output: "Posted.", images: [], notes: [] },
    { type: "tool", entry: 2, at: 102, id: "c2", name: "attach", args: JSON.stringify({ paths: ["vault/life.png", "datasheets/driver-board-datasheet.pdf"] }), status: "done", output: "Attached.", images: [], notes: [] },
    { type: "assistant", entry: 5, at: 105, text: "Fourteen months on two AA cells.", thinking: "", streaming: false, ended: done },
    // Turn 2: no `attach` call, plain text reply — must not pick up any attachments.
    { type: "user", entry: 6, at: 200, text: "thanks", images: [] },
    { type: "assistant", entry: 7, at: 201, text: "You're welcome.", thinking: "", streaming: false, ended: done },
    // Turn 3: `attach` followed by END (empty chat message carrying only the file).
    { type: "user", entry: 8, at: 300, text: "send the pdf alone", images: [] },
    { type: "assistant", entry: 9, at: 301, text: "", thinking: "", streaming: false, ended: called },
    { type: "tool", entry: 9, at: 301, id: "c3", name: "attach", args: JSON.stringify({ paths: ["only.pdf"] }), status: "done", output: "Attached.", images: [], notes: [] },
    { type: "assistant", entry: 11, at: 305, text: "END", thinking: "", streaming: false, ended: done },
  ];

  const messages = [
    aMessage("msg_1", zach, "check battery life", { sentAt: 100 }),
    aMessage("msg_2", scout, "Working on it", { sentAt: 101, attachments: [interim] }),
    aMessage("msg_3", scout, "Fourteen months on two AA cells.", { sentAt: 106, attachments: [life, sheet] }),
    aMessage("msg_4", zach, "thanks", { sentAt: 200 }),
    aMessage("msg_5", scout, "You're welcome.", { sentAt: 202 }),
    aMessage("msg_6", zach, "send the pdf alone", { sentAt: 300 }),
    aMessage("msg_7", scout, "", { sentAt: 306, attachments: [lonely] }),
  ];

  const model = onThread("scout", thread, aThreadView(thread, messages), {
    open: { list: place, item: { kind: "thread", place, thread: thread.id, side: scout.id } },
    behind: { [scout.id]: sessionView({ items }) },
  });

  const view = sessionLevel(model, at);
  assert.ok(view);
  const [first, second, third, ...rest] = view.steps.filter((step) => step.kind === "text");
  assert.ok(first && second && third);
  assert.deepEqual(rest, []);
  assert.deepEqual(
    first.pictures.map((each) => each.name),
    ["life.png"],
  );
  assert.deepEqual(
    first.files.map((each) => each.name),
    ["driver-board-datasheet.pdf"],
  );
  assert.deepEqual(second.pictures, []);
  assert.deepEqual(second.files, []);
  assert.equal(third.text, "END");
  assert.deepEqual(
    third.files.map((each) => each.name),
    ["only.pdf"],
  );
});

test("Watch view matches a reply's attachments by the text that was posted when its attach tool call predated the session window", () => {
  const scout = agentMember("scout");
  const place = { kind: "agent" as const, id: scout.id };
  const thread = aThread("th_1");
  const chart = { id: "att_9", name: "chart.png", mediaType: "image/png", size: 22_000, width: 320, height: 200 };
  const messages = [aMessage("msg_50", scout, "Here is the chart.", { sentAt: 501, attachments: [chart] })];

  for (const text of ["Here is the chart.", "Here is the chart.\n</think>", "A draft.\n</think>\n\nHere is the chart."]) {
    const items: SessionItem[] = [{ type: "assistant", entry: 50, at: 500, text, thinking: "", streaming: false, ended: done }];
    const model = onThread("scout", thread, aThreadView(thread, messages), {
      open: { list: place, item: { kind: "thread", place, thread: thread.id, side: scout.id } },
      behind: { [scout.id]: sessionView({ items, before: 49 }) },
    });

    const view = sessionLevel(model, at);
    assert.ok(view);
    const [reply] = view.steps.filter((step) => step.kind === "text");
    assert.deepEqual(
      reply?.pictures.map((each) => each.name),
      ["chart.png"],
      JSON.stringify(text),
    );
  }
});
