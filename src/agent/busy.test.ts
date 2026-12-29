import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { createNodePhotonImages } from "@earendil-works/pi-durable/images/node";
import type { ImageProcessor } from "@earendil-works/pi-durable/tools";
import type { QueuedInput } from "../contracts/agent/index.ts";
import type { Message, Receipt } from "../contracts/chat/index.ts";
import { speakingAs } from "../contracts/chat/testing/index.ts";
import { until, waitForView } from "../lib/testing/index.ts";
import { localTime } from "../lib/time/index.ts";
import {
  type AgentRig,
  aPng,
  pngs,
  releaseGate,
  roomWith,
  SCOUT,
  type Script,
  type SessionView,
  shownSinceLastAnswer,
  startAgentRig,
  untilReleased,
} from "./testing/index.ts";

/*
 * An agent whose turn is running when a message comes in: which messages the
 * turn reads before it ends, which wait for the next one, and when the turn's
 * reply is posted. The real engine is under it, with the real chat server, and
 * the model is scripted.
 */

const timeout = 30_000;

/**
 * A model whose turn has two steps: the first runs a shell command, once the
 * test lets it go, and the second answers. `asked` is what each request showed
 * it that it had not been shown before, oldest first.
 */
function twoSteps(): { script: Script; asked: string[] } {
  const asked: string[] = [];
  const script: Script = async (messages, home) => {
    asked.push(shownSinceLastAnswer(messages));
    const last = messages.findLast((message) => message.role === "assistant");
    if (last?.role === "assistant" && last.stopReason === "toolUse") return fauxAssistantMessage("Done.");
    await untilReleased(home);
    const call = fauxToolCall("bash", { command: "true" }, { id: `call-${String(asked.length)}` });
    return fauxAssistantMessage([call], { stopReason: "toolUse" });
  };
  return { script, asked };
}

/**
 * Waits that end only when the test lets them, in the order they began.
 * `begun` is how many have begun. `release` ends every wait from then on, so
 * that a test that fails leaves nothing held.
 */
function holds(): { wait: () => Promise<void>; begun: () => number; next: () => void; release: () => void } {
  const held: (() => void)[] = [];
  let ended = 0;
  let released = false;
  return {
    wait: () => (released ? Promise.resolve() : new Promise<void>((resolve) => held.push(resolve))),
    begun: () => held.length,
    next: () => {
      held[ended]?.();
      ended += 1;
    },
    release: () => {
      released = true;
      for (const end of held) end();
    },
  };
}

/**
 * A model that answers a request only when the test lets it, the requests in
 * the order they came. `asked` is how many have come. `release` lets every
 * request through from then on, so that a test that fails leaves no turn held.
 */
function heldAnswers(): { script: Script; asked(): number; answer(): void; release(): void } {
  const answers = holds();
  const script: Script = async () => {
    await answers.wait();
    return fauxAssistantMessage("Done.");
  };
  return { script, asked: answers.begun, answer: answers.next, release: answers.release };
}

/** Where the person talks to the agent, which is the thread of a DM or of a room, and how they mention it there: by name, or to everyone. */
const PLACES: { name: string; mention: string; open(t: TestContext, rig: AgentRig): Promise<string> }[] = [
  { name: "a DM", mention: `@${SCOUT}`, open: (_t, rig) => Promise.resolve(rig.thread.id) },
  { name: "a room", mention: "@all", open: async (t, rig) => (await roomWith(t, rig.chat, "Ops", [rig.partner])).pinned.id },
];

/**
 * Start a turn in a thread with a first message, and hold it before its first
 * step is over. Say what `say` says meanwhile, see it wait in the session, then
 * let the turn go and wait for every message to get its receipt.
 */
async function sayWhileTurnRuns(
  rig: AgentRig,
  asked: string[],
  threadId: string,
  say: () => Promise<Message[]>,
): Promise<{ first: Message; later: Message[]; queued: QueuedInput[]; receipts: Receipt[]; replies: Message[] }> {
  const first = await rig.say("first", threadId);
  await until(() => asked.length === 1, "the model to be asked for the first step of the turn");
  const { session } = await rig.attach(threadId);
  const later = await say();
  const { status } = await waitForView(session, (view) => view.status.queued.length === later.length);
  releaseGate(rig.home);
  const receipts = await Promise.all([first, ...later].map((message) => rig.receiptOn(message)));
  return { first, later, queued: status.queued, receipts, replies: await rig.replies(threadId) };
}

/** What happened when the message said meanwhile waited for the next turn: its own turn, its own reply and its own receipt. */
function assertWaitedForNextTurn(
  rig: AgentRig,
  asked: string[],
  { first, later, receipts, replies }: Awaited<ReturnType<typeof sayWhileTurnRuns>>,
): void {
  const [second] = later;
  assert.ok(second);
  assert.ok(!asked[1]?.includes(second.text), "the first turn's second step did not read it");
  assert.ok(asked.slice(2).some((shown) => shown.includes(second.text)), "the next turn did");
  assert.equal(replies.length, 2, "and answered it with a reply of its own");
  assert.deepEqual(
    receipts,
    [first, second].map((message, index) => ({
      memberId: rig.partner.id,
      event: message.event,
      status: "answered",
      reply: replies[index]?.id,
      detail: null,
    })),
  );
  assert.deepEqual(rig.reports, []);
}

test("a person's messages sent while a turn runs are read at its next step, and its reply answers them", { timeout }, async (t) => {
  for (const place of PLACES) {
    await t.test(place.name, async (inner) => {
      const { script, asked } = twoSteps();
      const rig = await startAgentRig(inner, { script });
      const threadId = await place.open(inner, rig);

      const { first, later, queued, receipts, replies } = await sayWhileTurnRuns(rig, asked, threadId, async () => [
        await rig.say("one more thing", threadId),
        await rig.say(`${place.mention}, and another`, threadId),
      ]);

      assert.deepEqual(
        queued.map(({ text, source }) => ({ text, source })),
        later.map(({ text }) => ({ text, source: { kind: "message" } })),
        "each waited as a message, in its own words",
      );
      assert.equal(asked.length, 2, "one turn, of two steps");
      for (const message of later) assert.ok(asked[1]?.includes(message.text), `its second step read ${message.text}`);
      const [reply, ...others] = replies;
      assert.deepEqual(others, [], "and it answered all of them with one reply");
      assert.deepEqual(
        receipts,
        [first, ...later].map((message) => ({ memberId: rig.partner.id, event: message.event, status: "answered", reply: reply?.id, detail: null })),
        "each message has a receipt of its own",
      );
      assert.deepEqual(rig.reports, []);
    });
  }
});

test("turn starting while the agent is active in another thread includes a note naming it", { timeout }, async (t) => {
  const { script, asked } = twoSteps();
  const rig = await startAgentRig(t, { script });
  await rig.say("start on the long one");
  await until(() => asked.length === 1, "first thread turn to start");
  const side = await rig.newThread("side");
  await rig.say("and this", side.id);
  await until(() => asked.length === 2, "side thread turn to start");
  assert.match(asked[1] ?? "", new RegExp(`working in ${rig.thread.id}\\b`), "side thread input names the active thread");
  assert.doesNotMatch(asked[0] ?? "", /also working/, "first thread has no active-elsewhere note");
  releaseGate(rig.home);
});

test("an agent's message that mentions the agent, sent while a turn runs, waits for the next turn", { timeout }, async (t) => {
  const { script, asked } = twoSteps();
  const rig = await startAgentRig(t, { script });
  const bob = await speakingAs(t, await rig.chat.agent("bob"));
  const { pinned } = await roomWith(t, rig.chat, "Ops", [rig.partner, bob.me]);

  const waited = await sayWhileTurnRuns(rig, asked, pinned.id, async () => [await bob.post(pinned.id, `@${SCOUT}, one more thing`, "bob-1")]);

  assert.deepEqual(waited.queued.map((input) => input.source), [{ kind: "message" }], "it waited as a message");
  assertWaitedForNextTurn(rig, asked, waited);
});

test("a turn's reply is posted when the turn ends, while the next turn of its session still runs", { timeout }, async (t) => {
  const model = heldAnswers();
  const rig = await startAgentRig(t, { script: model.script });
  try {
    const first = await rig.say("first");
    await until(() => model.asked() === 1, "the model to be asked for the first turn");
    const { session } = await rig.attach();
    const second = await rig.say("and one more thing");
    await waitForView(session, (view) => view.status.queued.length === 1);
    model.answer();
    await until(() => model.asked() === 2, "the model to be asked for the next turn");

    const receipt = await rig.receiptOn(first);
    const [reply, ...others] = await rig.replies();
    assert.deepEqual(others, [], "the next turn has not answered yet");
    assert.deepEqual(receipt, { memberId: rig.partner.id, event: first.event, status: "answered", reply: reply?.id, detail: null });

    model.answer();
    assert.equal((await rig.receiptOn(second)).status, "answered");
    assert.deepEqual(rig.reports, []);
  } finally {
    model.release();
  }
});

/**
 * Two-step room turn like `twoSteps()`, except DM sync markers answer at once
 * without touching the gate so tests can wait for the feed to catch up. The
 * first step waits for `hold`, which is the gate unless the test gives another.
 */
function twoStepsWithSync(
  roomThreadId: string,
  hold: (home: string) => Promise<void> = untilReleased,
): { script: Script; roomAsked: string[]; roomShown: Parameters<Script>[0][] } {
  const roomAsked: string[] = [];
  const roomShown: Parameters<Script>[0][] = [];
  const inRoom = (messages: Parameters<Script>[0]): boolean =>
    messages.some((m) => m.role === "user" && JSON.stringify(m.content).includes(`Thread ${roomThreadId} in channel`));
  const script: Script = async (messages, home) => {
    if (!inRoom(messages)) return fauxAssistantMessage("synced");
    roomAsked.push(shownSinceLastAnswer(messages));
    roomShown.push(messages);
    const last = messages.findLast((message) => message.role === "assistant");
    if (last?.role === "assistant" && last.stopReason === "toolUse") return fauxAssistantMessage("Done.");
    await hold(home);
    const call = fauxToolCall("bash", { command: "true" }, { id: `call-${String(roomAsked.length)}` });
    return fauxAssistantMessage([call], { stopReason: "toolUse" });
  };
  return { script, roomAsked, roomShown };
}

test("non-waking messages in a busy room reach the turn at its next step without starting another turn or repeating in backlog", { timeout }, async (t) => {
  let active: Script = () => fauxAssistantMessage("idle");
  const rig = await startAgentRig(t, {
    script: (messages, home) => active(messages, home),
  });
  const bob = await speakingAs(t, await rig.chat.agent("bob"));
  const { person, pinned } = await roomWith(t, rig.chat, "Ops", [rig.partner, bob.me]);
  const scripted = twoStepsWithSync(pinned.id);
  active = scripted.script;
  const { roomAsked } = scripted;

  const first = await person.post(pinned.id, "@all check the build", "p-1");
  await until(() => roomAsked.length === 1, "scout to start step 1 in the room");
  const { session } = await rig.attach(pinned.id);

  // Non-waking messages while scout is busy: bob mentioning nobody, and person mentioning only bob.
  await bob.post(pinned.id, "Found it — missing import in foo.ts.", "b-1");
  await person.post(pinned.id, "@bob thanks, please push.", "p-2");
  // Wait for scout's feed cursor to pass both room messages via a DM sync message.
  await rig.receiptOn(await rig.say("sync-1"));

  assert.deepEqual(session.view.status.queued, [], "passive heard writes do not show as queued inputs");

  releaseGate(rig.home);
  assert.equal((await rig.receiptOn(first)).status, "answered");

  assert.equal(roomAsked.length, 2, "one turn of two steps; heard messages started no second turn");
  const step2 = roomAsked[1] ?? "";
  assert.ok(step2.includes("did not wake you"), `step 2 marks heard messages:\n${step2}`);
  assert.ok(step2.includes("Found it — missing import in foo.ts."), `step 2 heard bob:\n${step2}`);
  assert.ok(step2.includes("@bob thanks, please push.") && step2.includes("for bob, not for you"), `step 2 heard person-to-bob:\n${step2}`);
  assert.equal((await rig.replies(pinned.id)).length, 1, "only one reply posted");
  await waitForView(session, (view) =>
    view.items.some((item) => item.type === "user" && item.text.includes("Found it — missing import in foo.ts.")),
  );
  const inspected = await session.request();
  assert.ok(inspected?.rawEntries.some((entry) => entry.kind === "heard"), "request inspector tags heard entries");

  // Follow-up wake: messages already heard are not repeated in backlog.
  const followUp = await person.post(pinned.id, `@${SCOUT} anything else?`, "p-3");
  assert.equal((await rig.receiptOn(followUp)).status, "answered");
  const nextTurn = roomAsked[2] ?? "";
  assert.ok(!nextTurn.includes("Found it — missing import in foo.ts."), `heard message not repeated in backlog:\n${nextTurn}`);
  assert.ok(!nextTurn.includes("@bob thanks, please push."), `second heard message not repeated in backlog:\n${nextTurn}`);
  assert.deepEqual(rig.reports, []);
});

test("a non-waking message arriving while the agent is answering does not start a new turn", { timeout }, async (t) => {
  const held: (() => void)[] = [];
  let roomCalls = 0;
  let released = false;
  let roomThreadId = "";
  const rig = await startAgentRig(t, {
    script: async (messages) => {
      const inRoom = roomThreadId !== "" && messages.some((m) => m.role === "user" && JSON.stringify(m.content).includes(`Thread ${roomThreadId} in channel`));
      if (!inRoom) return fauxAssistantMessage("synced");
      roomCalls += 1;
      if (!released) await new Promise<void>((resolve) => held.push(resolve));
      return fauxAssistantMessage("Done.");
    },
  });
  try {
    const bob = await speakingAs(t, await rig.chat.agent("bob"));
    const { person, pinned } = await roomWith(t, rig.chat, "Ops", [rig.partner, bob.me]);
    roomThreadId = pinned.id;

    const first = await person.post(pinned.id, "@all check status", "p-1");
    await until(() => roomCalls === 1, "scout to begin answering");

    await bob.post(pinned.id, "Already handled.", "b-1");
    await rig.receiptOn(await rig.say("sync-1"));

    released = true;
    for (const go of held) go();
    assert.equal((await rig.receiptOn(first)).status, "answered");
    // Wait for another DM sync so any accidental second turn would have started.
    await rig.receiptOn(await rig.say("sync-2"));

    assert.equal(roomCalls, 1, "heard message placed at final boundary started no second turn");
    assert.equal((await rig.replies(pinned.id)).length, 1);
    assert.deepEqual(rig.reports, []);
  } finally {
    released = true;
    for (const go of held) go();
  }
});

test("heard messages are capped at 20,000 characters per turn, and unshown messages appear in the next wake's backlog", { timeout }, async (t) => {
  let active: Script = () => fauxAssistantMessage("idle");
  const rig = await startAgentRig(t, {
    script: (messages, home) => active(messages, home),
  });
  const bob = await speakingAs(t, await rig.chat.agent("bob"));
  const { person, pinned } = await roomWith(t, rig.chat, "Ops", [rig.partner, bob.me]);
  const scripted = twoStepsWithSync(pinned.id);
  active = scripted.script;
  const { roomAsked } = scripted;

  const first = await person.post(pinned.id, "@all check logs", "p-1");
  await until(() => roomAsked.length === 1, "scout to start step 1");

  await bob.post(pinned.id, `BIG ${"z".repeat(25_000)}`, "b-big");
  await bob.post(pinned.id, "short note past the cap", "b-after");
  await rig.receiptOn(await rig.say("sync-1"));

  releaseGate(rig.home);
  assert.equal((await rig.receiptOn(first)).status, "answered");

  const step2 = roomAsked[1] ?? "";
  assert.ok(step2.includes("BIG zzz"), "oversized message was clipped and heard");
  assert.ok(step2.includes("truncated"), "clipped message tells the agent how to read the rest");
  assert.ok(step2.length <= 21_000, `heard text stayed within 20k budget (got ${String(step2.length)})`);
  assert.ok(!step2.includes("short note past the cap"), "message after cap was not heard in this turn");

  // Next wake: the dropped message still appears in backlog, while the clipped heard one does not repeat.
  const next = await person.post(pinned.id, `@${SCOUT} anything after the big dump?`, "p-2");
  assert.equal((await rig.receiptOn(next)).status, "answered");

  const nextPrompt = roomAsked[2] ?? "";
  assert.ok(nextPrompt.includes("short note past the cap"), `dropped message arrived in backlog:\n${nextPrompt}`);
  assert.ok(!nextPrompt.includes("BIG zzz"), "already-heard clipped message was not duplicated in backlog");
  assert.deepEqual(rig.reports, []);
});

function contentWith(messages: Parameters<Script>[0] | undefined, words: string) {
  const message = messages?.find((each) => each.role === "user" && JSON.stringify(each.content).includes(words));
  return message?.role === "user" ? message.content : undefined;
}

const typesOf = (content: ReturnType<typeof contentWith>) => (Array.isArray(content) ? content.map((block) => block.type) : content);

test("a picture in a message heard while a turn runs is shown to the model after its message", { timeout }, async (t) => {
  let active: Script = () => fauxAssistantMessage("idle");
  const rig = await startAgentRig(t, {
    script: (messages, home) => active(messages, home),
  });
  const bob = await speakingAs(t, await rig.chat.agent("bob"));
  const { person, pinned } = await roomWith(t, rig.chat, "Ops", [rig.partner, bob.me]);
  const scripted = twoStepsWithSync(pinned.id);
  active = scripted.script;

  const first = await person.post(pinned.id, "@all check the build", "p-1");
  await until(() => scripted.roomAsked.length === 1, "scout to start step 1");
  const { session } = await rig.attach(pinned.id);
  const heard = await rig.send("@bob, here is the board.", [{ name: "board.png", mediaType: "image/png", bytes: aPng(40, 30) }], pinned.id);
  await rig.receiptOn(await rig.say("sync-1"));

  releaseGate(rig.home);
  assert.equal((await rig.receiptOn(first)).status, "answered");

  const path = `attachments/${localTime(heard.sentAt).slice(0, 10)}/board.png`;
  const content = contentWith(scripted.roomShown[1], "@bob, here is the board.");
  assert.ok(Array.isArray(content), "step 2 heard the message, with words and a picture");
  const [words, image] = content;
  assert.ok(words?.type === "text" && words.text.includes(`Attached: ${path} in your home, image/png`), "the words say where the picture is");
  assert.ok(image?.type === "image", "the picture follows its message");
  const said = (view: SessionView) => view.items.find((item) => item.type === "user" && item.text.includes("@bob, here is the board."));
  const item = said(await waitForView(session, (view) => said(view) !== undefined));
  assert.equal(item?.type === "user" ? item.images.length : 0, 1, "the session's view shows the picture with the message");
  assert.deepEqual(rig.reports, []);
});

test("of the pictures heard in a turn, the first 10 are shown to the model and later ones are only named", { timeout }, async (t) => {
  let active: Script = () => fauxAssistantMessage("idle");
  const rig = await startAgentRig(t, {
    script: (messages, home) => active(messages, home),
  });
  const bob = await speakingAs(t, await rig.chat.agent("bob"));
  const { person, pinned } = await roomWith(t, rig.chat, "Ops", [rig.partner, bob.me]);
  const scripted = twoStepsWithSync(pinned.id);
  active = scripted.script;

  const first = await person.post(pinned.id, "@all check the boards", "p-1");
  await until(() => scripted.roomAsked.length === 1, "scout to start step 1");
  await rig.send("@bob, the old boards.", pngs("old", 3), pinned.id);
  await rig.send("@bob, the new boards.", pngs("new", 9), pinned.id);
  await rig.receiptOn(await rig.say("sync-1"));

  releaseGate(rig.home);
  assert.equal((await rig.receiptOn(first)).status, "answered");

  const older = contentWith(scripted.roomShown[1], "@bob, the old boards.");
  const newer = contentWith(scripted.roomShown[1], "@bob, the new boards.");
  assert.deepEqual(typesOf(older), ["text", "image", "image", "image"], "every picture of the first message follows it");
  assert.deepEqual(typesOf(newer), ["text", ...Array<string>(7).fill("image")], "the first 7 of the second message's follow it, which makes 10");
  const [words] = Array.isArray(newer) ? newer : [];
  assert.ok(words?.type === "text" && ["new-8", "new-9"].every((name) => words.text.includes(`/${name}.png in your home`)), "the later pictures are named");
  assert.deepEqual(rig.reports, []);
});

test("a message heard while one turn ends and the next starts shows as many of its pictures as the next turn allows", { timeout }, async (t) => {
  const turns = holds();
  const pictures = holds();
  let holding = false;
  const photon = await createNodePhotonImages();
  const images: ImageProcessor = {
    async prepare(bytes, mimeType, limits) {
      if (holding) await pictures.wait();
      return photon.prepare(bytes, mimeType, limits);
    },
  };
  let active: Script = () => fauxAssistantMessage("idle");
  const rig = await startAgentRig(t, { script: (messages, home) => active(messages, home), images });
  try {
    const bob = await speakingAs(t, await rig.chat.agent("bob"));
    const { person, pinned } = await roomWith(t, rig.chat, "Ops", [rig.partner, bob.me]);
    const scripted = twoStepsWithSync(pinned.id, turns.wait);
    active = scripted.script;

    await person.post(pinned.id, "@all check the boards", "p-1");
    await until(() => scripted.roomAsked.length === 1, "scout to start the first turn");
    await rig.send("@bob, the old boards.", pngs("old", 9), pinned.id);
    const nextTurn = await bob.post(pinned.id, `@${SCOUT}, one more thing`, "b-1");
    await rig.receiptOn(await rig.say("sync-1"));

    holding = true;
    await rig.send("@bob, the new boards.", pngs("new", 3), pinned.id);
    await until(() => pictures.begun() === 1, "the new boards' first picture to be prepared for the first turn");
    turns.next();
    await until(() => scripted.roomAsked.length === 3, "scout to start the next turn");
    pictures.release();
    await rig.receiptOn(await rig.say("sync-2"));
    await rig.send("@bob, the last boards.", pngs("last", 9), pinned.id);
    await rig.receiptOn(await rig.say("sync-3"));
    turns.next();
    assert.equal((await rig.receiptOn(nextTurn)).status, "answered");

    const shown = scripted.roomShown[3];
    assert.deepEqual(typesOf(contentWith(shown, "@bob, the new boards.")), ["text", "image", "image", "image"], "the next turn shows every picture of the new boards");
    assert.deepEqual(typesOf(contentWith(shown, "@bob, the last boards.")), ["text", ...Array<string>(7).fill("image")], "and the first 7 of the last, which makes 10");
    assert.deepEqual(rig.reports, []);
  } finally {
    pictures.release();
    turns.release();
  }
});
