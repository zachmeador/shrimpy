import { randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import type { Host, Reference } from "@earendil-works/chord";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { untilHeard } from "../../../lib/listeners/index.ts";
import { eventually, stopAfter } from "../../../lib/testing/index.ts";
import { holding, type Principal, type Revocation, Roster, valueOf } from "../../gateway/index.ts";
import { linkTestAgent, startTestGateway, type TestAgent } from "../../gateway/testing/index.ts";
import { Channel, Chat, type ChatEvent, type LeftReceipt, type Member, type Message, type SearchHit, Thread, type ThreadItem, type WakeEntry, type WakeLineInput } from "../index.ts";

const context = BACKGROUND_CONTEXT;

/** Anything with a host that holds chat's objects: a client linked to the gateway, or an agent's program. */
export type Holder = { readonly host: Host<Principal, Revocation> };

/**
 * A member of chat as a test speaks for it. Each call answers with what it
 * did, or fails with what chat refused.
 */
export interface Speaking {
  /** The member, as chat takes it. */
  readonly me: Member;
  /** The member's channels, as chat has them once everything it did before it was asked is in. */
  channels(): Promise<readonly Channel[]>;
  readOnlyChannels(): Promise<readonly Channel[]>;
  head(): number;
  threads(channel: string): Promise<readonly Thread[]>;
  read(thread: string, before: number | null, limit: number): Promise<ThreadItem[]>;
  around(thread: string, seq: number, limit: number): Promise<ThreadItem[]>;
  search(query: string, options?: { channel?: string; thread?: string; limit?: number }): Promise<SearchHit[]>;
  post(thread: string, text: string, request?: string): Promise<Message>;
  createThread(channel: string, name: string | null): Promise<Thread>;
  openDm(member: string): Promise<Channel>;
  createRoom(name: string, members: string[]): Promise<Channel>;
  addMembers(channel: string, members: string[]): Promise<Channel>;
  removeMembers(channel: string, members: string[]): Promise<Channel>;
  deleteRoom(channel: string): Promise<null>;
  edit(message: string, text: string, request?: string): Promise<Message>;
  delete(message: string, request?: string): Promise<Message>;
  react(message: string, emoji: string, request?: string): Promise<Message>;
  unreact(message: string, emoji: string, request?: string): Promise<Message>;
  /** Archive a thread, or bring it back, at the revision it is at. */
  archive(thread: string, archived: boolean): Promise<Thread>;
  /** Record a wake line in a thread. Only an agent writes wake lines. */
  wake(thread: string, wake: WakeLineInput): Promise<WakeEntry>;
  events(after: number, limit: number): Promise<ChatEvent[]>;
  leaveReceipt(events: string[], receipt: LeftReceipt): Promise<void>;
  /** Mark the member at work in a thread, or not, for as long as this holds chat. */
  setWorking(thread: string, working: boolean): Promise<void>;
}

/** The thread `id` as `holder` holds it, for as long as `work` runs. */
export const onThread = <T>(holder: Holder, id: string, work: (thread: Reference<typeof Thread>) => Promise<T> | T) =>
  holding(holder.host.get(Thread, { thread: id }, context), work);

/** The channel `id` as `holder` holds it, for as long as `work` runs. */
export const onChannel = <T>(holder: Holder, id: string, work: (channel: Reference<typeof Channel>) => Promise<T> | T) =>
  holding(holder.host.get(Channel, { channel: id }, context), work);

/** `holder` as a member of chat, for as long as `work` runs. */
export const onChat = <T>(holder: Holder, work: (chat: Reference<typeof Chat>) => Promise<T> | T) =>
  holding(holder.host.get(Chat, {}, context), work);

/**
 * Whom chat takes the holder of `chat` for, once it takes it for a member: at
 * once when it does, and otherwise as soon as chat hears of it from the roster,
 * which can come after the gateway has the member.
 */
async function knownAs(chat: Reference<typeof Chat>): Promise<Member> {
  const watch = await chat.you.watch(context);
  try {
    if (watch.value !== null) return watch.value;
    return await untilHeard<Member>((heard) => {
      watch.start(async (call) => {
        if (call.kind === "value" && call.value !== null) heard(call.value);
      });
      return () => void watch.stop();
    });
  } finally {
    void watch.stop();
  }
}

/** `holder` as a member of chat, holding `Chat` until the test ends, once chat knows it. */
export async function speakingAs(t: TestContext, holder: Holder): Promise<Speaking> {
  const chat = await holder.host.get(Chat, {}, context);
  stopAfter(t, () => chat.release());
  const me = await knownAs(chat);
  // A call's answer comes after every change chat made before it, so what chat shows is caught up once one is answered.
  const caughtUp = async (): Promise<void> => {
    valueOf(await chat.events({ after: chat.head.value, limit: 1 }, context));
  };
  return {
    me,
    channels: async () => {
      await caughtUp();
      return chat.channels.value;
    },
    readOnlyChannels: async () => {
      await caughtUp();
      return chat.readOnlyChannels.value;
    },
    head: () => chat.head.value,
    threads: (channel) => onChannel(holder, channel, (held) => held.threads.value),
    read: async (thread, before, limit) => valueOf(await chat.read({ thread, before, limit }, context)),
    around: async (thread, seq, limit) => valueOf(await chat.around({ thread, seq, limit }, context)),
    search: async (query, options) => valueOf(await chat.search({ query, ...options }, context)),
    post: async (thread, text, request = randomUUID()) => valueOf(await chat.post({ thread, text, request }, context)),
    createThread: async (channel, name) => valueOf(await chat.createThread({ channel, name }, context)),
    openDm: async (member) => valueOf(await chat.openDm({ member }, context)),
    createRoom: async (name, members) => valueOf(await chat.createRoom({ name, members }, context)),
    addMembers: async (channel, members) => valueOf(await chat.addMembers({ channel, members }, context)),
    removeMembers: async (channel, members) => valueOf(await chat.removeMembers({ channel, members }, context)),
    deleteRoom: async (channel) => valueOf(await chat.deleteRoom({ channel }, context)),
    edit: async (message, text, request = randomUUID()) => valueOf(await chat.edit({ message, text, request }, context)),
    delete: async (message, request = randomUUID()) => valueOf(await chat.delete({ message, request }, context)),
    react: async (message, emoji, request = randomUUID()) => valueOf(await chat.react({ message, emoji, request }, context)),
    unreact: async (message, emoji, request = randomUUID()) => valueOf(await chat.unreact({ message, emoji, request }, context)),
    archive: async (thread, archived) => {
      const revision = await onThread(holder, thread, (held) => held.thread.value?.revision ?? 0);
      return valueOf(await chat.archive({ thread, archived, revision }, context));
    },
    wake: async (thread, wake) => valueOf(await chat.wakeLine({ thread, wake, request: randomUUID() }, context)),
    events: async (after, limit) => valueOf(await chat.events({ after, limit }, context)),
    async leaveReceipt(events, receipt) {
      valueOf(await chat.leaveReceipt({ events, receipt }, context));
    },
    async setWorking(thread, working) {
      valueOf(await chat.setWorking({ thread, working }, context));
    },
  };
}

/** You, linked to the test's gateway on its socket, as a member of chat. The chat server has to be running. */
export async function enterAsPerson(t: TestContext): Promise<Speaking> {
  const client = await (await startTestGateway(t)).connect();
  return speakingAs(t, client);
}

/**
 * The agent called `name`, as a member of chat: a small agent's program,
 * linked to the test's gateway, on its roster, and holding chat as the agent.
 */
export async function enterAsAgent(t: TestContext, name: string): Promise<Speaking & { readonly agent: TestAgent }> {
  await startTestGateway(t);
  const agent = await linkTestAgent(t, name);
  return { ...(await speakingAs(t, agent)), agent };
}

/**
 * The agent called `name`, joined to the test gateway's roster with a token of
 * its own, and not linked to it, as chat knows members, once chat does. The
 * chat server has to be running.
 */
export async function joinRoster(t: TestContext, name: string): Promise<Member> {
  await startTestGateway(t);
  const agent = await linkTestAgent(t, name);
  const member = await onChat(agent, knownAs);
  await agent.stop();
  return member;
}

/** The member of the test gateway's roster called `name`, as chat knows members, once it has joined. */
export async function memberNamed(t: TestContext, name: string): Promise<Member> {
  const client = await (await startTestGateway(t)).connect();
  const found = await holding(client.host.get(Roster, {}, context), (roster) =>
    eventually(
      () => roster.members.value.find((member) => member.name === name),
      (member) => member !== undefined,
      { what: `${name} to join the roster` },
    ),
  );
  return { id: found!.id, kind: found!.kind, name: found!.name };
}
