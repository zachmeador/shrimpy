import assert from "node:assert/strict";
import { test } from "node:test";
import { Refusal } from "../../lib/refusal/index.ts";
import { eventually, until } from "../../lib/testing/index.ts";
import { MAX_RECEIPT_DETAIL_LENGTH } from "../../contracts/chat/index.ts";
import { startChatRig } from "./testing/index.ts";
import { PICKED_UP_AGAIN } from "./reply.ts";

const timeout = 15_000;
const never = new AbortController().signal;

test("a reply is posted once however often telling goes wrong and is tried again", { timeout }, async (t) => {
  const rig = await startChatRig(t);
  const said = await rig.say("hello");
  rig.faults.fail("post", new Error("overloaded"));
  rig.faults.loseAnswerToNextPost();
  rig.faults.fail("leaveReceipt", new Error("chat hiccuped"), 2);

  // As the task that follows the input tries again after each pause, until it is told.
  const tell = () => rig.delivery.tell(rig.outstanding(said), { kind: "answered", answer: "1", text: "Only once." }, never);
  await eventually(tell, (told) => told !== "later", { what: "the reply to be told" });

  const receipt = await rig.receiptOn(said);
  const replies = await rig.replies();
  assert.deepEqual(replies.map((reply) => reply.text), ["Only once."]);
  assert.deepEqual([receipt.status, receipt.reply], ["answered", replies[0]?.id]);
  assert.deepEqual(
    rig.errors.map((error) => error.message),
    ["overloaded", "The answer to the post was lost.", "chat hiccuped", "chat hiccuped"],
    "each failure was reported",
  );
});

test("the agent posts, reads, starts a thread and shows a trigger's line holding only Chat", { timeout }, async (t) => {
  const rig = await startChatRig(t);
  const said = await rig.say("hello");

  const tell = () => rig.delivery.tell(rig.outstanding(said), { kind: "answered", answer: "1", text: "Hi." }, never);
  await eventually(tell, (told) => told !== "later", { what: "the reply to be told" });
  const line = { kind: "trigger", name: "backups", firedAt: 1_700_000_000_000, prompt: "Check the backups.", output: null } as const;
  const { side, read } = await rig.link.use(async ({ chat }, signal) => {
    const made = await chat.createThread(said.channelId, "backups", signal);
    await chat.wakeLine(made.id, line, "line-1", signal);
    return { side: made, read: await chat.read(said.threadId, null, 10, signal) };
  }, never);

  assert.deepEqual(
    read.map((item) => (item.kind === "message" ? item.text : null)),
    ["hello", "Hi."],
  );
  assert.deepEqual(
    (await rig.said(side.id)).map((item) => (item.kind === "wake" && item.wake.kind === "trigger" ? item.wake.name : null)),
    ["backups"],
  );
  assert.deepEqual(rig.asked, ["shrimpy.chat"], "and never a thread or a channel");
});

test("a reply that chat refuses for good is not posted again, and the event gets a failed receipt", { timeout }, async (t) => {
  const rig = await startChatRig(t);
  const said = await rig.say("hello");
  rig.faults.fail("post", new Refusal("Unknown thread: th_gone"), 10);

  assert.equal(await rig.delivery.tell(rig.outstanding(said), { kind: "answered", answer: "1", text: "Too late." }, never), "told");

  assert.deepEqual(await rig.replies(), []);
  const receipt = await rig.receiptOn(said);
  assert.deepEqual([receipt.status, receipt.reply], ["failed", null]);
  assert.ok(receipt.detail?.includes("th_gone"), String(receipt.detail));
  assert.equal(rig.errors.length, 1);
  assert.ok(rig.errors[0]?.message.includes(said.event) && rig.errors[0].message.includes("th_gone"));
  assert.equal(rig.faults.calls("post"), 1, "and it was not asked again");
});

test("a failed turn that was picked up again keeps the sentence saying so, however long its reason", { timeout }, async (t) => {
  const rig = await startChatRig(t);
  const said = await rig.say("hello");
  const failed = { kind: "failed", reason: `The model failed: ${"overloaded ".repeat(60)}`, restarted: { kind: "crash" } } as const;

  await eventually(() => rig.delivery.tell(rig.outstanding(said), failed, never), (told) => told !== "later", { what: "the failure to be told" });

  const { detail } = await rig.receiptOn(said);
  assert.ok(detail !== null && detail.length <= MAX_RECEIPT_DETAIL_LENGTH, String(detail));
  assert.ok(detail.startsWith("The model failed: overloaded") && detail.endsWith(`… ${PICKED_UP_AGAIN}`), detail);
});

test("while chat is away, and once the agent has left chat, a reply waits for a later try", { timeout }, async (t) => {
  const rig = await startChatRig(t);
  const said = await rig.say("hello");
  const answer = { kind: "answered", answer: "1", text: "Late." } as const;
  await rig.chat.outage();
  await until(() => rig.link.current() === undefined, "the agent's way to chat to be down");

  assert.equal(await rig.delivery.tell(rig.outstanding(said), answer, never), "later");
  rig.delivery.close();
  await rig.chat.recover();
  await until(() => rig.link.current() !== undefined, "the agent's way to chat to be up again");

  assert.equal(await rig.delivery.tell(rig.outstanding(said), answer, never), "later", "the reply waits for the agent's next start");
  assert.deepEqual(await rig.replies(), []);
});
