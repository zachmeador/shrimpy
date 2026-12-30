import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { type AssistantMessage, fauxAssistantMessage, fauxText, fauxThinking, fauxToolCall, type Message } from "@earendil-works/pi-ai";
import { MAX_MESSAGE_LENGTH } from "../contracts/chat/index.ts";
import { Roster } from "../contracts/gateway/index.ts";
import { eventually, tempDir, until, waitForView } from "../lib/testing/index.ts";
import {
  type AgentRig,
  answered,
  assistantItems,
  latestUserText,
  releaseGate,
  roomWith,
  SCOUT,
  type Script,
  startAgentRig,
  talking,
  untilReleased,
  writtenLast,
} from "./testing/index.ts";
import { talkTo } from "../contracts/chat/testing/index.ts";

/*
 * An agent taking part in chat, with the real engine under it: what a message
 * becomes, what comes back, and what happens when chat or the agent is not
 * there.
 */

const timeout = 30_000;

/** A model that answers with the JSON text after "reply with:" in what was written last. */
const saysWhatItIsToldTo: Script = (messages) => {
  const wanted = /reply with: (.*)$/.exec(writtenLast(messages))?.[1];
  return fauxAssistantMessage(wanted === undefined ? "no instruction" : (JSON.parse(wanted) as string));
};

/** A model that refuses its first request, once the gate is open, and afterwards says what it was last told. */
function refusesOnce(): Script {
  let asked = 0;
  return async (messages, home) => {
    await untilReleased(home);
    asked += 1;
    if (asked === 1) return fauxAssistantMessage([], { stopReason: "error", errorMessage: "The model refused the request." });
    return fauxAssistantMessage(`You told me: ${latestUserText(messages)}`);
  };
}

async function assertFinalText(rig: AgentRig, text: string, outcome: string): Promise<void> {
  const before = (await rig.replies()).length;
  const receipt = await rig.receiptOn(await rig.say(`reply with: ${JSON.stringify(text)}`));
  const replies = await rig.replies();
  if (outcome === "silent") {
    assert.deepEqual([receipt.status, receipt.reply, replies.length], ["silent", null, before], JSON.stringify(text));
  } else {
    assert.deepEqual([receipt.status, receipt.reply, replies.at(-1)?.text], ["answered", replies.at(-1)?.id, outcome], JSON.stringify(text));
  }
}

test("a message in a DM becomes a turn, and only the turn's final text is the reply", { timeout }, async (t) => {
  const rig = await startAgentRig(t);

  const asked = await rig.say("show me the files");

  const receipt = await rig.receiptOn(asked);
  const [reply, ...others] = await rig.replies();
  assert.ok(reply);
  assert.deepEqual(others, []);
  assert.deepEqual(receipt, { memberId: rig.partner.id, event: asked.event, status: "answered", reply: reply.id, detail: null });
  assert.ok(reply.text.startsWith("The command finished.\n\n- first point"), "not what it said while it worked");
  assert.doesNotMatch(reply.text, /Let me look at the work directory/);
  assert.deepEqual(rig.reports, []);
});

test("a reply to what the agent posted from another session wakes a session that is shown the post, and not again what it saw", { timeout }, async (t) => {
  let person = "";
  const model = talking((_shown, turn) =>
    turn === 0 ? { send: { to: `@${person}`, text: "Build report: the nightly build failed in its tests." }, final: "I told them." } : { final: `Answer ${String(turn)}.` },
  );
  const rig = await startAgentRig(t, { script: model.script });
  person = rig.me.name;

  await rig.receiptOn(await rig.say("Watch the nightly build."));
  const report = (await rig.events()).find((event) => event.kind === "posted" && event.text.startsWith("Build report"));
  assert.ok(report);
  const thread = report.threadId;

  await rig.receiptOn(await rig.say("Why did it fail?", thread));
  const woken = model.shown[1] ?? "";
  const [posted, asked] = ["Build report", "Why did it fail?"].map((text) => woken.indexOf(text));
  assert.ok(posted !== undefined && asked !== undefined && 0 <= posted && posted < asked, `the report comes first:\n${woken}`);

  await rig.receiptOn(await rig.say("Thanks.", thread));
  const next = model.shown[2] ?? "";
  assert.ok(!next.includes("Build report") && !next.includes("Answer 1."), `and neither the report nor the session's own reply comes again:\n${next}`);
  assert.deepEqual(rig.reports, []);
});

test("the agent is working in the thread from picking a message up until its reply and receipt are in", { timeout }, async (t) => {
  const rig = await startAgentRig(t, { scenario: "gated" });
  assert.deepEqual(await rig.working(), []);

  const asked = await rig.say("hello");

  await rig.untilWorking();
  assert.deepEqual(await rig.working(), [rig.partner.id]);
  releaseGate(rig.home);
  await rig.receiptOn(asked);
  await rig.untilIdle();
  assert.equal((await rig.replies()).length, 1);
});

test("a stop with a message waiting: the message is skipped, and the next turn in the thread shows it", { timeout }, async (t) => {
  const rig = await startAgentRig(t, { tokensPerSecond: 200 });
  const running = await rig.say("stream a long answer");
  await rig.untilWorking();
  const { session } = await rig.attach();
  await waitForView(session, (view) => (assistantItems(view).at(-1)?.text.length ?? 0) > 20);
  const waiting = await rig.say("this one waits behind the first");
  await waitForView(session, (view) => view.status.queued.length === 1);

  await session.stop();

  assert.equal((await rig.receiptOn(running)).status, "stopped");
  const skippedByStop = await rig.receiptOn(waiting);
  assert.deepEqual([skippedByStop.status, skippedByStop.detail], ["skipped", null], "a skip behind a stop has no reason");
  assert.deepEqual(await rig.replies(), [], "nothing is posted for work that was stopped");
  await rig.untilIdle();

  const next = await rig.say("now answer me");
  const receipt = await rig.receiptOn(next);

  assert.equal(receipt.status, "answered");
  const [reply, ...others] = await rig.replies();
  assert.deepEqual(others, [], "one turn, one reply");
  const shown = reply?.text ?? "";
  assert.ok(shown.includes(waiting.text) && shown.indexOf(waiting.text) < shown.indexOf(next.text), "the skipped message, then the new one");
  assert.ok(!shown.includes(running.text), "and not the one that was stopped");
  // The turn that answered the new message answered the skipped one too, and the receipts say so.
  const [skipped] = (await rig.said()).filter((message) => message.id === waiting.id);
  assert.deepEqual([skipped?.receipts[0]?.status, skipped?.receipts[0]?.reply, receipt.reply], ["answered", reply?.id, reply?.id]);

  await rig.receiptOn(await rig.say("and once more"));
  assert.doesNotMatch((await rig.replies())[1]?.text ?? "", /this one waits behind the first/, "it is not shown twice");
});

test("a turn that fails skips the messages behind it with its reason, and the next turn shows them", { timeout }, async (t) => {
  const rig = await startAgentRig(t, { script: refusesOnce() });
  const first = await rig.say("first");
  await rig.untilWorking();
  const { session } = await rig.attach();
  const second = await rig.say("second, queued behind the first");
  await waitForView(session, (view) => view.status.queued.length === 1);

  releaseGate(rig.home);

  assert.equal((await rig.receiptOn(first)).status, "failed");
  const skipped = await rig.receiptOn(second);
  assert.equal(skipped.status, "skipped", "nothing runs it by itself");
  assert.ok(skipped.detail?.includes("The model refused the request."), `with the reason the turn ahead failed: ${String(skipped.detail)}`);
  assert.deepEqual(await rig.replies(), []);
  await rig.untilIdle();
  const third = await rig.say("third");
  assert.equal((await rig.receiptOn(third)).status, "answered");
  const [reply] = await rig.replies();
  assert.match(reply?.text ?? "", /second, queued behind the first[\s\S]*third/);
  const [taken] = (await rig.said()).filter((message) => message.id === second.id);
  assert.equal(taken?.receipts[0]?.status, "answered", "and the turn that showed it answered it");
});

test("messages that arrive while the agent is busy are answered together, by one reply", { timeout }, async (t) => {
  const rig = await startAgentRig(t, { scenario: "gated" });
  const messages = [await rig.say("first")];
  await rig.untilWorking();
  messages.push(await rig.say("second"), await rig.say("third"));

  releaseGate(rig.home);

  for (const message of messages) await rig.receiptOn(message);
  // The first was being answered when the other two arrived, so those two are picked up together.
  const replies = await rig.replies();
  assert.equal(replies.length, 2);
  const [first, together] = replies;
  assert.match(first?.text ?? "", /first\n\n- first point/);
  assert.match(together?.text ?? "", /third\n\n- first point/);
  const receipts = await Promise.all(messages.map((message) => rig.receiptOn(message)));
  assert.deepEqual(
    receipts.map((receipt) => receipt.reply),
    [first?.id, together?.id, together?.id],
  );
});

test("a final text of END is silent in its wrapped forms, with nothing, and a last line of END is not posted", { timeout }, async (t) => {
  const rig = await startAgentRig(t, { script: saysWhatItIsToldTo });
  // What the model's final text is, and what the thread should end up with: "silent" for nothing, or the reply.
  const cases: [string, string][] = [
    ["END", "silent"],
    ["**END**.", "silent"],
    ["", "silent"],
    ["Done.\nEND", "Done."],
    ["The END", "The END"],
  ];

  for (const [text, outcome] of cases) await assertFinalText(rig, text, outcome);
});

test("an answer truncated at max output tokens fails when it has no reply, and is marked when it has part of one; END stays silent", { timeout }, async (t) => {
  const truncated: Record<string, AssistantMessage["content"]> = {
    reasoning: [fauxThinking("Nine sheep are left, so")],
    calling: [fauxText("Let me write that down."), fauxToolCall("write", { path: "sheep.md" }, { id: "call-1" })],
    replying: [fauxText("Nine, because all but")],
    ending: [fauxText("END")],
    leaking: [fauxText("</think>\n</think>\nEND")],
  };
  const rig = await startAgentRig(t, {
    script: (messages) => {
      const content = truncated[/truncated while (\w+)$/.exec(writtenLast(messages))?.[1] ?? ""];
      return content === undefined ? fauxAssistantMessage("Nine.") : fauxAssistantMessage(content, { stopReason: "length" });
    },
  });
  const ask = async (how: string) => {
    const { status, detail } = await rig.receiptOn(await rig.say(`truncated while ${how}`));
    return { status, detail };
  };
  const failed = { status: "failed", detail: "Model error: Reached max output tokens before replying." };

  assert.deepEqual(await ask("reasoning"), failed);
  assert.deepEqual(await ask("calling"), failed, "what comes before a tool call is no reply");
  assert.deepEqual(await rig.replies(), []);
  assert.deepEqual(await ask("ending"), { status: "silent", detail: null });
  assert.deepEqual(await ask("replying"), { status: "answered", detail: "Reply truncated at max output tokens." });
  assert.deepEqual((await rig.replies()).map((reply) => reply.text), ["Nine, because all but"]);

  const steer = async (threadId: string, how: string) => {
    const { session } = await rig.attach(threadId);
    return session.wait((await session.steer(`truncated while ${how}`)).submission);
  };
  assert.deepEqual(await steer(rig.thread.id, "calling"), { status: "unanswered", reason: "model_failed", detail: "Reached max output tokens before replying." });
  assert.equal((await rig.receiptOn(await rig.say("How many sheep?"))).status, "answered");

  const { person, pinned } = await roomWith(t, rig.chat, "Ops", [rig.partner]);
  assert.equal((await rig.receiptOn(await person.post(pinned.id, "truncated while leaking", "person-1"))).status, "silent");
  assert.deepEqual(await steer(pinned.id, "leaking"), { status: "answered", text: "END" }, "a steer's answer is read for a room too");
});

test("a reply leaves out reasoning a model's server left in its text, and keeps every reply it can't cut without losing words", { timeout }, async (t) => {
  const rig = await startAgentRig(t, { script: saysWhatItIsToldTo });
  const mention = "The server splits reasoning off at the first `</think>` only.";
  const quoted = "It came out like this:\n```\nThe answer, drafted.\n</think>\n\nThe answer.\n```\nSo the answer came twice.";
  const cases: [string, string][] = [
    ["The answer, drafted.\n</think>\n\nThe answer.", "The answer."],
    ["A first pass.\n</think>\nA second pass.\n</think>\n\nThe answer.", "The answer."],
    ["Answer.\n<think>\n…\n</think>", "Answer."],
    ["A draft.\n</think>\n\n    An indented line.\nThe rest.", "    An indented line.\nThe rest."],
    ["The answer is 42.\n</think>", "The answer is 42."],
    ["The queue must flow. 🦐\n</think>\n\nEND", "The queue must flow. 🦐"],
    ["A draft.\n</think>\nThe final answer.\n</think>\n\nEND", "The final answer."],
    ["Done here.\nEND\n</think>\n\nEND", "Done here."],
    ["<think>\nNothing to add.\n</think>\n\nEND", "silent"],
    ["END\n</think>\n\nEND", "silent"],
    ["**END**.\n</think>\nEND", "silent"],
    [quoted, quoted],
    [mention, mention],
  ];

  for (const [text, outcome] of cases) await assertFinalText(rig, text, outcome);
});

test("the model is shown its earlier answers without leaked reasoning, while the session keeps what it wrote", { timeout }, async (t) => {
  let shown: readonly Message[] = [];
  const rig = await startAgentRig(t, {
    script: (messages, home) => {
      shown = messages;
      return saysWhatItIsToldTo(messages, home);
    },
  });
  const quoted = "Example:\n```\nDraft.\n</think>\n\nReal.\n```";
  const written = [
    "The answer, drafted.\n</think>\n\nThe answer.",
    "A draft.\n</think>\n\n    An indented line.\nThe rest.",
    "Answer.\n<think>\nextra\n</think>",
    "The queue must flow.\n</think>\n\nEND",
    quoted,
  ];
  const posted = ["The answer.", "    An indented line.\nThe rest.", "Answer.", "The queue must flow.", quoted];

  for (const text of [...written, "Next."]) await rig.receiptOn(await rig.say(`reply with: ${JSON.stringify(text)}`));
  assert.deepEqual(
    (await rig.replies()).slice(0, written.length).map((reply) => reply.text),
    posted,
  );
  const earlier = shown.flatMap((message) => (message.role === "assistant" ? [message.content] : []));
  assert.deepEqual(
    earlier,
    posted.map((text) => [{ type: "text", text }]),
  );

  const { session } = await rig.attach();
  assert.deepEqual(
    assistantItems(await waitForView(session, answered))
      .slice(0, written.length)
      .map((item) => item.text),
    written,
  );
});

test("in a room, END after a stray </think> is taken at its word: nothing is posted, and the model is shown END", { timeout }, async (t) => {
  let shown: readonly Message[] = [];
  const rig = await startAgentRig(t, {
    script: (messages, home) => {
      shown = messages;
      return saysWhatItIsToldTo(messages, home);
    },
  });
  const { person, pinned } = await roomWith(t, rig.chat, "Ops", [rig.partner]);
  const ask = (text: string, requestId: string) => person.post(pinned.id, `reply with: ${JSON.stringify(text)}`, requestId);

  const receipt = await rig.receiptOn(await ask("That one is for the other agent, not me.\n</think>\nEND", "person-1"));
  assert.deepEqual([receipt.status, receipt.reply], ["silent", null]);

  await rig.receiptOn(await ask("Next.", "person-2"));
  const thread = await person.read(pinned.id, null, 10);
  assert.deepEqual(
    thread.flatMap((item) => (item.kind === "message" && item.author.id === rig.partner.id ? [item.text] : [])),
    ["Next."],
  );
  const [earlier] = shown.flatMap((message) => (message.role === "assistant" ? [message.content] : []));
  assert.deepEqual(earlier, [{ type: "text", text: "END" }]);
});

test("cleaning leaked reasoning before replay keeps text blocks in place around tool calls and leaves stored entries untouched", { timeout }, async (t) => {
  let followUp: readonly Message[] = [];
  let calls = 0;
  const rig = await startAgentRig(t, {
    script: (messages) => {
      calls += 1;
      if (calls === 1) {
        return fauxAssistantMessage(
          [
            { type: "text", text: "Before.\n<think>\ndraft\n</think>\n", textSignature: "sig-before" },
            fauxToolCall("bash", { command: "echo ok" }, { id: "call-1" }),
            { type: "text", text: "After.", textSignature: "sig-after" },
          ],
          { stopReason: "toolUse" },
        );
      }
      followUp = messages;
      return fauxAssistantMessage("Done.");
    },
  });

  await rig.receiptOn(await rig.say("run a check"));

  const replayed = followUp.find((message) => message.role === "assistant");
  assert.ok(replayed?.role === "assistant");
  assert.deepEqual(
    replayed.content.map((block) =>
      block.type === "text"
        ? { type: "text", text: block.text, textSignature: block.textSignature }
        : { type: block.type, name: block.type === "toolCall" ? block.name : undefined },
    ),
    [
      { type: "text", text: "Before.\n", textSignature: "sig-before" },
      { type: "toolCall", name: "bash" },
      { type: "text", text: "After.", textSignature: "sig-after" },
    ],
  );

  const { session } = await rig.attach();
  const [stored] = assistantItems(await waitForView(session, answered));
  assert.equal(stored?.text, "Before.\n<think>\ndraft\n</think>\nAfter.");
});

test("a turn that failed leaves a failed receipt with a reason, and posts nothing", { timeout }, async (t) => {
  const rig = await startAgentRig(t);

  const receipt = await rig.receiptOn(await rig.say("please refuse"));

  assert.equal(receipt.status, "failed");
  assert.equal(receipt.reply, null);
  assert.match(receipt.detail ?? "", /refused the request/);
  assert.deepEqual(await rig.replies(), []);
  await rig.untilIdle();
});

test("an answer longer than one message is posted in parts, and the receipt points at the first", { timeout }, async (t) => {
  const lines = Array.from({ length: 9000 }, (_, line) => `line ${String(line).padStart(5, "0")}: ${"x".repeat(52)}`);
  const text = lines.join("\n");
  assert.ok(text.length > MAX_MESSAGE_LENGTH && text.length < 2 * MAX_MESSAGE_LENGTH);
  const rig = await startAgentRig(t, {
    script: () => fauxAssistantMessage(text),
    tokensPerSecond: 1_000_000,
    tokenSize: { min: 50_000, max: 50_000 },
  });

  const asked = await rig.say("tell me everything");

  const receipt = await rig.receiptOn(asked, 25_000);
  const parts = await rig.replies();
  assert.equal(parts.length, 2);
  assert.equal(parts.map((part) => part.text).join(""), text);
  for (const part of parts) assert.ok(part.text.length <= MAX_MESSAGE_LENGTH);
  assert.equal(receipt.reply, parts[0]?.id);
  assert.deepEqual(rig.reports, []);
});

test("a chat server whose store was replaced under the agent makes it read the new log from the start", { timeout }, async (t) => {
  const rig = await startAgentRig(t);
  await rig.receiptOn(await rig.say("before"));
  await rig.receiptOn(await rig.say("before again"));

  await rig.chat.outage();
  await rig.chat.recover({ dataDir: tempDir(t, "chat-data") });
  await until(
    () => rig.reports.some((report) => /^Chat's store is not the one the agent's place in the feed was for/.test((report as Error).message)),
    "the agent to say its place in the log was lost",
  );
  const fresh = await talkTo(t, SCOUT);
  const message = await fresh.say("first message of the new store");

  assert.equal((await fresh.receiptOn(message)).status, "answered");
  assert.equal(message.seq, 1);
});

test("a chat store that grew past the agent's place before it reads it is read from the start, and said so", { timeout }, async (t) => {
  const first = await startAgentRig(t);
  await first.receiptOn(await first.say("before"));
  // Where the old store ends, which is where the agent stands in it, or a step before.
  const place = (await first.events()).at(-1)?.seq ?? 0;
  await first.agent.close();
  await first.chat.outage();
  await first.chat.recover({ dataDir: tempDir(t, "chat-data") });
  // The new store has more in it than that place, so nothing but its ID says it is not the old one.
  const person = await talkTo(t, SCOUT);
  const messages = [await person.say("message 1")];
  while ((messages.at(-1)?.seq ?? 0) <= place) messages.push(await person.say(`message ${String(messages.length + 1)}`));

  const second = await startAgentRig(t, { home: first.home, chat: first.chat });

  const [oldest] = messages;
  assert.ok(oldest);
  assert.equal((await second.receiptOn(oldest)).status, "answered", "a message at a position the agent's old place is past");
  assert.ok(second.reports.some((report) => /^Chat's store is not the one the agent's place in the feed was for/.test((report as Error).message)));
});

test("while chat is unreachable the sessions keep working, and clients can still watch, steer and stop them", { timeout }, async (t) => {
  const rig = await startAgentRig(t, { tokensPerSecond: 400 });
  await rig.receiptOn(await rig.say("hello"));
  const { session } = await rig.attach();

  await rig.chat.outage();
  const { submission } = await session.steer("say hello without chat");
  assert.equal((await session.wait(submission)).status, "answered");
  const streaming = await session.steer("stream a long answer");
  await waitForView(session, (view) => (assistantItems(view).at(-1)?.text.length ?? 0) > 20);
  await session.stop();
  assert.deepEqual(await session.wait(streaming.submission), { status: "cancelled" });
  await waitForView(session, (view) => view.status.activity.kind === "idle");

  await rig.chat.recover();
  const after = await rig.say("welcome back");
  assert.equal((await rig.receiptOn(after)).status, "answered");
  assert.equal((await rig.replies()).length, 2, "nothing was posted for the input that came by way of the console");
});

test("a gateway that went away and came back finds the agent linked again, as the same member", { timeout }, async (t) => {
  const rig = await startAgentRig(t);
  await rig.receiptOn(await rig.say("before"));

  await rig.chat.gateway.outage();
  await rig.chat.gateway.recover();

  const observer = await rig.chat.gateway.connect();
  const held = await observer.host.get(Roster, {}, BACKGROUND_CONTEXT);
  const roster = await eventually(
    () => held.members.value,
    (members) => members.some((member) => member.id === rig.partner.id && member.reachable),
    { what: "the agent to be reachable again" },
  );
  assert.deepEqual(roster.filter((member) => member.kind === "agent").map((member) => member.id), [rig.partner.id]);
  assert.equal((await rig.receiptOn(await rig.say("after"))).status, "answered");
  assert.deepEqual(rig.reports, []);
});

test("a reply whose turn ended while chat was unreachable is posted once chat is back, and only once", { timeout }, async (t) => {
  const rig = await startAgentRig(t, {
    script: async (_messages, home) => {
      await untilReleased(home);
      return fauxAssistantMessage("Here is the answer.");
    },
  });
  const asked = await rig.say("hello");
  await rig.untilWorking();
  const { session } = await rig.attach();

  await rig.chat.outage();
  releaseGate(rig.home);
  await waitForView(session, answered);
  await rig.chat.recover();

  assert.equal((await rig.receiptOn(asked)).status, "answered");
  assert.deepEqual((await rig.replies()).map((reply) => reply.text), ["Here is the answer."]);
  await rig.untilIdle();
  await rig.chat.outage();
  await rig.chat.recover();
  // A message after the reconnection is answered once the agent is back with chat, after anything it would post again.
  const after = await rig.say("and now?");
  await rig.receiptOn(after);
  const replies = await rig.replies();
  assert.equal(replies.filter((reply) => reply.seq < after.seq).length, 1, "and a reconnection posts nothing again");
});
