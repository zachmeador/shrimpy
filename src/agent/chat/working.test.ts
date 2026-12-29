import assert from "node:assert/strict";
import { test } from "node:test";
import { speakingAs } from "../../contracts/chat/testing/index.ts";
import { stopAfter, until } from "../../lib/testing/index.ts";
import type { Working } from "../turns/index.ts";
import { startChatRig } from "./testing/index.ts";
import { markWorking } from "./working.ts";

const timeout = 15_000;

/** What the sessions know, as a test says it: the threads being worked in, which it changes. */
function sessionsWorkingIn() {
  let threads: { id: string; channelId: string }[] = [];
  const listeners = new Set<() => void>();
  const working: Working = {
    threads: () => Promise.resolve(new Map(threads.map((thread) => [thread.id, thread.channelId]))),
    running: () => Promise.resolve(new Map()),
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    untilTold: () => Promise.resolve(),
  };
  return {
    working,
    set(next: { id: string; channelId: string }[]) {
      threads = next;
      for (const listener of listeners) listener();
    },
  };
}

test("chat is told which thread the agent is working in, and again on a new connection, until the work is done", { timeout }, async (t) => {
  const rig = await startChatRig(t);
  const sessions = sessionsWorkingIn();
  stopAfter(t, markWorking(rig.link, sessions.working, (error) => rig.errors.push(error)));

  sessions.set([rig.thread]);
  await rig.untilWorking();

  await rig.chat.outage();
  await rig.chat.recover();
  await rig.untilWorking();

  sessions.set([]);
  await rig.untilIdle();
});

test("a thread in a room the agent is no longer in is not marked, and nothing is reported of it", { timeout }, async (t) => {
  const rig = await startChatRig(t);
  const person = await speakingAs(t, await rig.chat.person());
  const room = await person.createRoom("Ops", [rig.partner.id]);
  const [main] = await person.threads(room.id);
  assert.ok(main);
  await person.removeMembers(room.id, [rig.partner.id]);
  await until(() => rig.link.current()?.chat.channels().every((channel) => channel.id !== room.id) === true, "scout to be out of the room");
  const sessions = sessionsWorkingIn();
  stopAfter(t, markWorking(rig.link, sessions.working, (error) => rig.errors.push(error)));

  sessions.set([main, rig.thread]);
  await rig.untilWorking();
  assert.deepEqual((await person.threads(room.id)).find((thread) => thread.id === main.id)?.working, []);
  assert.deepEqual(rig.errors, []);
});
