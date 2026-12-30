import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage, fauxText, fauxThinking, fauxToolCall, type Message } from "@earendil-works/pi-ai";
import { localTime } from "../lib/time/index.ts";
import { aPng, callingTools, pngs, releaseGate, roomWith, type Script, startAgentRig, untilReleased } from "./testing/index.ts";

const timeout = 60_000;

test("a picture you send is saved in the agent's home and shown to the model after its message, and a file the agent attaches comes with its reply", { timeout }, async (t) => {
  const tools = callingTools([[{ name: "attach", args: { paths: ["notes/answer.txt"] } }]], "Here is what I found.");
  let shown: readonly Message[] = [];
  const script: Script = (messages, home) => {
    shown = messages;
    return tools.script(messages, home);
  };
  const rig = await startAgentRig(t, { script });
  mkdirSync(join(rig.home, "notes"));
  writeFileSync(join(rig.home, "notes", "answer.txt"), "forty-two\n");

  const picture = aPng(40, 30);
  const sent = await rig.send("what board is this?", [{ name: "board.png", mediaType: "image/png", bytes: picture }]);
  assert.deepEqual(
    sent.attachments.map(({ name, mediaType, width, height }) => ({ name, mediaType, width, height })),
    [{ name: "board.png", mediaType: "image/png", width: 40, height: 30 }],
  );
  assert.equal((await rig.receiptOn(sent)).status, "answered");

  const path = `attachments/${localTime(sent.sentAt).slice(0, 10)}/board.png`;
  assert.deepEqual(new Uint8Array(readFileSync(join(rig.home, path))), picture, "the picture is saved in the home under the day it was sent");
  const input = shown.find((message) => message.role === "user");
  assert.ok(input !== undefined && Array.isArray(input.content), "the input has words and a picture");
  const [words, image] = input.content;
  assert.ok(words?.type === "text" && words.text.includes(`Attached: ${path} in your home, image/png`), "the words say where the picture is");
  assert.ok(image?.type === "image", "the picture follows its message");

  assert.deepEqual(tools.answers.map(({ name, isError }) => ({ name, isError })), [{ name: "attach", isError: false }]);
  const [reply] = await rig.replies();
  assert.equal(reply?.text, "Here is what I found.");
  assert.deepEqual(
    reply.attachments.map(({ name, mediaType, size }) => ({ name, mediaType, size })),
    [{ name: "answer.txt", mediaType: "text/plain", size: 10 }],
  );
  const attached = reply.attachments[0];
  assert.ok(attached !== undefined);
  assert.equal(new TextDecoder().decode(await rig.download(attached)), "forty-two\n");

  const { session } = await rig.attach();
  const item = session.view.items.find((each) => each.type === "user");
  const named = item?.type === "user" ? item.images[0] : undefined;
  assert.ok(named !== undefined && named.entry !== null);
  assert.equal(named.omitted, false);
  const kept = await session.image(named.entry, named.index);
  assert.equal(kept.mediaType, "image/png");
  assert.deepEqual(kept.data, picture);
});

test("a turn whose answer was truncated after it attached a file is answered, in the thread and to a steer that joined it", { timeout }, async (t) => {
  let asked = 0;
  const script: Script = async (_messages, home) => {
    asked += 1;
    if (asked > 1) return fauxAssistantMessage([fauxThinking("The file is attached, so")], { stopReason: "length" });
    await untilReleased(home);
    return fauxAssistantMessage([fauxToolCall("attach", { paths: ["quote.txt"] }, { id: "call-1" })], { stopReason: "toolUse" });
  };
  const rig = await startAgentRig(t, { script });
  writeFileSync(join(rig.home, "quote.txt"), "Keep it shrimple.\n");

  const said = await rig.say("Send me the quote.");
  await rig.untilWorking();
  const { session } = await rig.attach();
  const { submission } = await session.steer("As a file.");
  releaseGate(rig.home);

  const receipt = await rig.receiptOn(said);
  assert.deepEqual([receipt.status, receipt.detail], ["answered", "Reply truncated at max output tokens."]);
  const [reply] = await rig.replies();
  assert.deepEqual(reply?.attachments.map(({ name }) => name), ["quote.txt"]);
  assert.deepEqual(await session.wait(submission), { status: "answered", text: "" });
  assert.equal(asked, 2, "the steer joined the turn");
});

test("a picture in what was said since the agent last looked is shown to the model after its message", { timeout }, async (t) => {
  let shown: readonly Message[] = [];
  const script: Script = (messages) => {
    shown = messages;
    return fauxAssistantMessage([fauxText("Seen.")]);
  };
  const rig = await startAgentRig(t, { script });
  const bob = await rig.chat.agent("bob");
  const { person, pinned } = await roomWith(t, rig.chat, "Ops", [rig.partner, bob.you]);

  const missed = await rig.send("@bob, here is the board.", [{ name: "board.png", mediaType: "image/png", bytes: aPng(40, 30) }], pinned.id);
  assert.equal((await rig.receiptOn(await person.post(pinned.id, "@scout, what board was that?"), 30_000)).status, "answered");

  const path = `attachments/${localTime(missed.sentAt).slice(0, 10)}/board.png`;
  const input = shown.findLast((message) => message.role === "user");
  assert.ok(input !== undefined && Array.isArray(input.content), "the input has words and a picture");
  const [before, image, after] = input.content;
  assert.ok(before?.type === "text" && before.text.includes("@bob, here is the board.") && before.text.includes(`Attached: ${path} in your home, image/png`), "the words of the message it missed say where the picture is");
  assert.ok(image?.type === "image", "the picture follows the message it came with");
  assert.ok(after?.type === "text" && after.text.includes("@scout, what board was that?"), "then the message that woke it");
});

test("of the pictures in what was said since the agent last looked, the newest 10 are shown to the model and the older ones are only named", { timeout }, async (t) => {
  let shown: readonly Message[] = [];
  const script: Script = (messages) => {
    shown = messages;
    return fauxAssistantMessage([fauxText("Seen.")]);
  };
  const rig = await startAgentRig(t, { script });
  const bob = await rig.chat.agent("bob");
  const { person, pinned } = await roomWith(t, rig.chat, "Ops", [rig.partner, bob.you]);

  await rig.send("@bob, the old boards.", pngs("old", 3), pinned.id);
  await rig.send("@bob, the new boards.", pngs("new", 9), pinned.id);
  assert.equal((await rig.receiptOn(await person.post(pinned.id, "@scout, which board is newest?"), 30_000)).status, "answered");

  const input = shown.findLast((message) => message.role === "user");
  assert.ok(input !== undefined && Array.isArray(input.content), "the input has words and pictures");
  assert.deepEqual(
    input.content.map((block) => block.type),
    ["text", "image", "text", ...Array<string>(9).fill("image"), "text"],
    "the last of the old message's pictures and every one of the new message's follow their messages",
  );
  const [old] = input.content;
  assert.ok(old?.type === "text" && ["old-1", "old-2", "old-3"].every((name) => old.text.includes(`/${name}.png in your home`)), "the older pictures are named");
});
