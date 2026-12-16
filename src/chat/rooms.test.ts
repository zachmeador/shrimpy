import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { Channel, Chat, ChatV4, Thread } from "../contracts/chat/index.ts";
import { Roster } from "../contracts/gateway/index.ts";
import { backoff } from "../lib/retry/index.ts";
import { stopAfter, until } from "../lib/testing/index.ts";
import { startChat } from "./index.ts";
import { outcome, refusalOf, startChatInProcess, valueOf } from "./testing/index.ts";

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

test("anyone leaves a room, taking anyone else out takes an admin, and whoever is out hears nothing more there and stops working there", { timeout }, async (t) => {
  const chat = await startChatInProcess(t);
  const you = await chat.person();
  const scout = await chat.agent("scout");
  const maya = await chat.agent("maya");
  const yours = await you.host.get(Chat, {}, context);
  const scouts = await scout.host.get(Chat, {}, context);
  const mayas = await maya.host.get(Chat, {}, context);
  const room = valueOf(await yours.createRoom({ name: "Ops", members: [scout.you.id, maya.you.id] }, context));
  const [main] = (await you.host.get(Channel, { channel: room.id }, context)).threads.value;
  assert.ok(main);
  const watching = await you.host.get(Thread, { thread: main.id }, context);
  const working = (): string[] => watching.thread.value?.working.map((mark) => mark.memberId) ?? [];
  valueOf(await mayas.setWorking({ thread: main.id, working: true }, context));
  await until(() => working().length === 1, "maya's mark to show");
  const asked = valueOf(await yours.post({ thread: main.id, text: "Is the disk full?", request: "you-0" }, context));
  valueOf(await mayas.react({ message: asked.id, emoji: "👀", request: "maya-0" }, context));

  refusalOf(await mayas.removeMembers({ channel: room.id, members: [scout.you.id] }, context));
  const dm = valueOf(await yours.openDm({ member: scout.you.id }, context));
  refusalOf(await yours.removeMembers({ channel: dm.id, members: [scout.you.id] }, context));
  const left = valueOf(await mayas.removeMembers({ channel: room.id, members: [maya.you.id] }, context));
  assert.deepEqual(left.members.map((member) => member.id).sort(), [you.you?.id, scout.you.id].sort());
  await until(() => mayas.channels.value.length === 0, "the room to leave maya's channels");
  await until(() => working().length === 0, "maya's mark to go with it");
  valueOf(await mayas.setWorking({ thread: main.id, working: false }, context));
  refusalOf(await mayas.post({ thread: main.id, text: "Still here?", request: "maya-1" }, context));
  valueOf(await yours.edit({ message: asked.id, text: "Is the disk full yet?", request: "you-edit" }, context));
  refusalOf(await mayas.react({ message: asked.id, emoji: "👀", request: "maya-0" }, context));

  const reached = mayas.head.value;
  const said = valueOf(await yours.post({ thread: main.id, text: "Disk is fine.", request: "you-1" }, context));
  await until(() => scouts.head.value >= said.seq, "the message to reach scout");
  assert.equal(mayas.head.value, reached, "and not maya");

  valueOf(await scouts.removeMembers({ channel: room.id, members: [you.you?.id ?? ""] }, context));
  await until(() => yours.readOnlyChannels.value.some((channel) => channel.id === room.id), "the room to be one you only read");
});

test("a member that leaves the room it last heard from keeps where its feed ended, when it links again too", { timeout }, async (t) => {
  const chat = await startChatInProcess(t);
  const you = await chat.person();
  await chat.agent("scout");
  const maya = await chat.agent("maya");
  const yours = await you.host.get(Chat, {}, context);
  const mayas = await maya.host.get(Chat, {}, context);
  const dm = valueOf(await yours.openDm({ member: maya.you.id }, context));
  const thread = valueOf(await yours.createThread({ channel: dm.id, name: null }, context));
  valueOf(await yours.post({ thread: thread.id, text: "Morning.", request: "you-1" }, context));
  const room = valueOf(await yours.createRoom({ name: "Ops", members: [maya.you.id] }, context));
  const [main] = (await you.host.get(Channel, { channel: room.id }, context)).threads.value;
  assert.ok(main);
  const last = valueOf(await yours.post({ thread: main.id, text: "Is the disk full?", request: "you-2" }, context));
  await until(() => mayas.head.value === last.seq, "maya's feed to reach the room's message");

  valueOf(await mayas.removeMembers({ channel: room.id, members: [maya.you.id] }, context));
  await maya.stop();
  const linked = await chat.gateway.connect(maya.token);
  stopAfter(t, () => linked.close());
  const again = await linked.host.get(Chat, {}, context);
  assert.equal(again.head.value, last.seq, "its feed ends where it reached, not at the DM's older message");
  assert.deepEqual(valueOf(await again.events({ after: last.seq, limit: 10 }, context)), []);
  const next = valueOf(await yours.post({ thread: thread.id, text: "Still there?", request: "you-3" }, context));
  await until(() => again.head.value === next.seq, "the DM's next message to move it on");
});

test("an admin makes a room it isn't in, and deletes any room: it leaves every list, its threads go, and its name is free again", { timeout }, async (t) => {
  const chat = await startChatInProcess(t);
  const you = await chat.person();
  const scout = await chat.agent("scout");
  const maya = await chat.agent("maya");
  const yourId = you.you?.id ?? "";
  const yours = await you.host.get(Chat, {}, context);
  const scouts = await scout.host.get(Chat, {}, context);
  const mayas = await maya.host.get(Chat, {}, context);

  refusalOf(await scouts.createRoom({ name: "Lab", members: [scout.you.id], join: false }, context));
  const lab = valueOf(await scouts.createRoom({ name: "Lab", members: [yourId, maya.you.id], join: false }, context));
  assert.deepEqual(lab.members.map((member) => member.id).sort(), [yourId, maya.you.id].sort());
  await until(() => scouts.readOnlyChannels.value.some((channel) => channel.id === lab.id), "scout to read the room it isn't in");
  assert.deepEqual(scouts.channels.value, []);

  const [main] = (await you.host.get(Channel, { channel: lab.id }, context)).threads.value;
  assert.ok(main);
  const upload = valueOf(await yours.upload({ name: "notes.txt", mediaType: "text/plain", size: 5, request: "up-1" }, context));
  valueOf(await yours.uploadPiece({ attachment: upload.attachment, offset: 0, data: new TextEncoder().encode("notes") }, context));
  const asked = valueOf(await yours.post({ thread: main.id, text: "@maya read this", request: "you-1", attachments: [upload.attachment] }, context));
  const answer = valueOf(await mayas.post({ thread: main.id, text: "Read it.", request: "maya-1" }, context));
  valueOf(await mayas.leaveReceipt({ events: [asked.event], receipt: outcome("answered", { reply: answer.id }) }, context));
  valueOf(await mayas.react({ message: asked.id, emoji: "👀", request: "maya-2" }, context));
  const wake = { kind: "trigger" as const, name: "notes", firedAt: 1_700_000_000_000, prompt: "Read the notes.", output: null };
  valueOf(await mayas.wakeLine({ thread: main.id, wake, request: "maya-3" }, context));
  valueOf(await yours.edit({ message: asked.id, text: "@maya read these", request: "you-2" }, context));
  valueOf(await yours.markRead({ message: answer.id }, context));
  valueOf(await yours.mute({ thread: main.id, muted: true }, context));
  const typo = valueOf(await yours.post({ thread: main.id, text: "typo", request: "you-3" }, context));
  valueOf(await yours.delete({ message: typo.id, request: "you-4" }, context));
  await until(() => mayas.head.value > typo.seq, "maya's feed to reach the room's last event");
  const reached = mayas.head.value;

  refusalOf(await mayas.deleteRoom({ channel: lab.id }, context));
  const dm = valueOf(await yours.openDm({ member: maya.you.id }, context));
  refusalOf(await yours.deleteRoom({ channel: dm.id }, context));
  const channel = await you.host.get(Channel, { channel: lab.id }, context);
  const thread = await you.host.get(Thread, { thread: main.id }, context);
  assert.equal(valueOf(await scouts.deleteRoom({ channel: lab.id }, context)), null);
  await until(() => channel.refusal.value !== null && thread.refusal.value !== null, "the room and its thread to be gone");
  await until(() => !yours.channels.value.some((each) => each.id === lab.id) && mayas.channels.value.length === 1, "the room to leave its members' lists");
  assert.ok(!scouts.readOnlyChannels.value.some((each) => each.id === lab.id), "and the admin's");
  await maya.stop();
  const linked = await chat.gateway.connect(maya.token);
  stopAfter(t, () => linked.close());
  const again = await linked.host.get(Chat, {}, context);
  assert.equal(again.head.value, reached, "maya's feed ends where it reached");
  assert.deepEqual(valueOf(await again.events({ after: reached, limit: 10 }, context)), []);

  const remade = valueOf(await scouts.createRoom({ name: "lab", members: [maya.you.id] }, context));
  assert.deepEqual(remade.members.map((member) => member.id).sort(), [scout.you.id, maya.you.id].sort(), "the maker is in a room by default");
  const old = await you.host.get(ChatV4, {}, context);
  const made = valueOf(await old.createRoom({ name: "Old", members: [maya.you.id] }, context));
  assert.ok(made.members.some((member) => member.id === yourId), "a holder of Chat as 3.1.0 shipped it is put in the room it makes");
});
