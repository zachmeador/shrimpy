import { parseArgs } from "node:util";
import { type Channel, findDm, notTalkedTo } from "../../contracts/chat/index.ts";
import type { Io } from "../io/index.ts";
import { memberNamed, onChannel, type Reached, reachChat, roomNamed } from "../talk/index.ts";
import { expectArguments, parsing } from "../usage/index.ts";
import type { Command } from "./command.ts";
import { type Placed, renderRecentThreads, renderThreads } from "./render-threads.ts";

const RECENT = 20;

const threads: Command = {
  name: "threads",
  usage: "[<member|#room>] [--json]",
  summary:
    "List your recent threads in every DM and room, or all your threads with a person or an agent, or in a room: " +
    "ID, when last updated, who is working in it, and its name.",
  details:
    `With no name, the ${RECENT} most recently updated threads you have, archived ones left out, each with the DM or room it is in. ` +
    "With a name, pinned threads first, oldest pin first, then the most recently updated, archived threads included. A thread " +
    "with no name shows the start of its first message. A room is written #name, in quotes, since a shell treats " +
    "an unquoted # as the start of a comment. --json prints the threads as data. \"You\" is whoever runs the command: the person who runs " +
    "the gateway, or the agent when the command runs in its shell. Exits 1 if no gateway or chat server is running.",
  async run(args, io) {
    const { values, positionals } = parsing(() =>
      parseArgs({ args, options: { json: { type: "boolean" } }, allowPositionals: true }),
    );
    const json = values.json === true;
    if (positionals.length === 0) return listRecent(io, json);
    const [name] = expectArguments(positionals, ["<member|#room>"]);

    const reached = await reachChat(io);
    try {
      const channel = channelNamed(reached, reached.chat.channels.value, reached.chat.readOnlyChannels.value, name);
      const list = channel === undefined ? [] : await onChannel(reached.client, channel.id, (held) => held.threads.value);
      if (json) io.json(list);
      else if (channel === undefined || list.length === 0) io.out(`${notTalkedTo(name)} Start with: shrimpy run ${name} "<text>"`);
      else for (const line of renderThreads(list, channel)) io.out(line);
      return 0;
    } finally {
      await reached.close();
    }
  },
};

async function listRecent(io: Io, json: boolean): Promise<number> {
  const reached = await reachChat(io);
  try {
    const placed = (await Promise.all(reached.chat.channels.value.map((channel) => threadsIn(reached, channel)))).flat();
    const open = placed.filter(({ thread }) => !thread.archived).sort((a, b) => b.thread.updatedAt - a.thread.updatedAt);
    const recent = open.slice(0, RECENT);
    if (json) io.json(recent.map(({ thread }) => thread));
    else if (recent.length === 0) io.out('You have no threads yet. Start with: shrimpy run <member> "<text>"');
    else {
      for (const line of renderRecentThreads(recent)) io.out(line);
      if (open.length > RECENT) io.out(`${RECENT} of ${open.length} threads, the most recently updated. shrimpy threads <member|#room> lists every thread of one DM or room.`);
    }
    return 0;
  } finally {
    await reached.close();
  }
}

const threadsIn = async (reached: Reached, channel: Channel): Promise<Placed[]> =>
  (await onChannel(reached.client, channel.id, (held) => held.threads.value)).map((thread) => ({ thread, channel }));

/** The channel `name` means: a room written #name (including read-only ones for admins), or your DM with a member, which you may not have yet. */
function channelNamed(
  reached: Reached,
  channels: readonly Channel[],
  readOnlyChannels: readonly Channel[],
  name: string,
): Channel | undefined {
  if (name.startsWith("#")) return roomNamed([...channels, ...readOnlyChannels], name);
  const member = memberNamed(reached.members, name);
  if (member.id === reached.me.id) {
    throw new Error(`${member.name} is you. Name the person or agent you have threads with.`);
  }
  return findDm(channels, member.id);
}

export const threadsCommands: Command[] = [threads];
