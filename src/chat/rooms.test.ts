import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { Chat, Thread } from "../contracts/chat/index.ts";
import { Roster } from "../contracts/gateway/index.ts";
import { backoff } from "../lib/retry/index.ts";
import { stopAfter, until } from "../lib/testing/index.ts";
import { startChat } from "./index.ts";
import { refusalOf, startChatInProcess, valueOf } from "./testing/index.ts";

const timeout = 30_000;
const context = BACKGROUND_CONTEXT;

test("making a room takes an admin, and a promotion counts at once, on a hold made before it", { timeout }, async (t) => {
  const chat = await startChatInProcess(t);
  const you = await chat.person();
  // The first agent a roster has is an admin, and the next isn't.
  const scout = await chat.agent("scout");
  const maya = await chat.agent("maya");
  const mayas = await maya.host.get(Chat, {}, context);

  const refused = refusalOf(await mayas.createRoom({ name: "Ops", members: [scout.you.id] }, context));
  assert.match(refused.words, /scout/, "the refusal names the admins to ask");
  assert.deepEqual(mayas.channels.value, []);

  const roster = await you.host.get(Roster, {}, context);
  valueOf(await roster.promote({ member: maya.you.id }, context));

  const room = valueOf(await mayas.createRoom({ name: "Ops", members: [scout.you.id] }, context));
  assert.equal(room.name, "Ops");
  assert.deepEqual(
    room.members.map((member) => member.id).sort(),
    [scout.you.id, maya.you.id].sort(),
  );
});

test("an agent removed from the roster leaves its rooms, also when chat was away, and its DM keeps what was said", { timeout }, async (t) => {
  const chat = await startChatInProcess(t);
  const you = await chat.person();
  const scout = await chat.agent("scout");
  const maya = await chat.agent("maya");
  const kai = await chat.agent("kai");
  const yourId = you.you?.id ?? "";
  const yours = await you.host.get(Chat, {}, context);
  const room = valueOf(await yours.createRoom({ name: "Ops", members: [scout.you.id, maya.you.id, kai.you.id] }, context));
  const dm = valueOf(await yours.openDm({ member: maya.you.id }, context));
  const made = valueOf(await yours.createThread({ channel: dm.id, name: null }, context));
  valueOf(await yours.post({ thread: made.id, text: "Thanks for everything.", request: "you-1" }, context));
  const roster = await you.host.get(Roster, {}, context);
  const membersOf = (channels: typeof yours.channels.value, id: string): string[] =>
    (channels.find((channel) => channel.id === id)?.members ?? []).map((member) => member.id).sort();

  valueOf(await roster.remove({ member: maya.you.id }, context));
  await until(() => !membersOf(yours.channels.value, room.id).includes(maya.you.id), "maya to leave the room");
  assert.deepEqual(membersOf(yours.channels.value, room.id), [yourId, scout.you.id, kai.you.id].sort());
  assert.deepEqual(membersOf(yours.channels.value, dm.id), [yourId, maya.you.id].sort(), "the DM keeps both members");
  const thread = await you.host.get(Thread, { thread: made.id }, context);
  await until(() => thread.messages.value.length === 1, "the DM's thread to show what was said");

  await chat.chat.close();
  valueOf(await roster.remove({ member: kai.you.id }, context));
  const again = await startChat({ dataDir: chat.dataDir, backoff: backoff({ firstMs: 5, maxMs: 50 }) });
  stopAfter(t, () => again.close());
  const back = you.host.hold(Chat, {}, context);
  await until(() => back.state.value.kind === "live", "your hold of chat to bind once chat is back");
  await until(() => !membersOf(back.channels.value, room.id).includes(kai.you.id), "kai, removed while chat was away, to leave the room");
  assert.deepEqual(membersOf(back.channels.value, room.id), [yourId, scout.you.id].sort());
});
