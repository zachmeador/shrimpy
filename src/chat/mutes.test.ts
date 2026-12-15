import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { Channel, Chat, Thread } from "../contracts/chat/index.ts";
import { until } from "../lib/testing/index.ts";
import { refusalOf, startChatInProcess, valueOf } from "./testing/index.ts";

const timeout = 30_000;
const context = BACKGROUND_CONTEXT;

test("a thread you mute shows as muted to you alone, still counts what is new, and an agent, even an admin, can't mute one", { timeout }, async (t) => {
  const chat = await startChatInProcess(t);
  const you = await chat.person();
  const scout = await chat.agent("scout");
  const yourChat = await you.host.get(Chat, {}, context);
  const scoutsChat = await scout.host.get(Chat, {}, context);
  const dm = valueOf(await yourChat.openDm({ member: scout.you.id }, context));
  const thread = valueOf(await yourChat.createThread({ channel: dm.id, name: null }, context)).id;
  const channel = await you.host.get(Channel, { channel: dm.id }, context);
  const yours = await you.host.get(Thread, { thread }, context);
  assert.deepEqual([channel.muted.value, yours.muted.value], [[], false]);

  valueOf(await yourChat.mute({ thread, muted: true }, context));
  await until(() => yours.muted.value === true && channel.muted.value?.includes(thread) === true, "your thread and channel to show the mute");
  valueOf(await scoutsChat.post({ thread, text: "The disk is at 91%.", request: "scout-1" }, context));
  await until(() => yours.unread.value === 1 && channel.unread.value?.[thread] === 1, "what scout wrote to count as new");

  const feed = valueOf(await scoutsChat.events({ after: 0, limit: 10 }, context));
  assert.deepEqual(feed.map((event) => event.kind), ["posted"], "muting is no event");
  assert.equal((await scout.host.get(Thread, { thread }, context)).muted.value, null);
  assert.equal((await scout.host.get(Channel, { channel: dm.id }, context)).muted.value, null);
  refusalOf(await scoutsChat.mute({ thread, muted: true }, context));

  valueOf(await yourChat.mute({ thread, muted: false }, context));
  await until(() => yours.muted.value === false && channel.muted.value?.length === 0, "your thread and channel to show it unmuted");

  const crab = await chat.agent("crab");
  const crabsChat = await crab.host.get(Chat, {}, context);
  await until(() => crabsChat.you.value !== null, "chat to know crab");
  const between = valueOf(await scoutsChat.openDm({ member: crab.you.id }, context));
  const theirs = valueOf(await scoutsChat.createThread({ channel: between.id, name: "plans" }, context)).id;
  valueOf(await yourChat.mute({ thread: theirs, muted: true }, context));
  const watching = await you.host.get(Thread, { thread: theirs }, context);
  assert.deepEqual([watching.readOnly.value, watching.muted.value], [true, true], "you mute a thread in a channel you only read");
});
