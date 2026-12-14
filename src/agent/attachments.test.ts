import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { crc32, deflateSync } from "node:zlib";
import { fauxAssistantMessage, fauxText, type Message } from "@earendil-works/pi-ai";
import { localTime } from "../lib/time/index.ts";
import { callingTools, roomWith, type Script, startAgentRig } from "./testing/index.ts";

const timeout = 60_000;

/** A real PNG, `width` by `height`, all one color, which a picture processor can decode. */
function aPng(width: number, height: number): Uint8Array {
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const sized = Buffer.alloc(4);
    sized.writeUInt32BE(data.length);
    const check = Buffer.alloc(4);
    check.writeUInt32BE(crc32(body));
    return Buffer.concat([sized, body, check]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0x7f)]);
  const pixels = deflateSync(Buffer.concat(Array.from({ length: height }, () => row)));
  return new Uint8Array(
    Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", pixels), chunk("IEND", Buffer.alloc(0))]),
  );
}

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
  const boards = (prefix: string, count: number) =>
    Array.from({ length: count }, (_, index) => ({ name: `${prefix}-${String(index + 1)}.png`, mediaType: "image/png", bytes: aPng(40, 30) }));

  await rig.send("@bob, the old boards.", boards("old", 3), pinned.id);
  await rig.send("@bob, the new boards.", boards("new", 9), pinned.id);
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
