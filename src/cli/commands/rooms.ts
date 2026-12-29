import { parseArgs } from "node:util";
import { memberNames, NO_ROOMS, roomLabel } from "../../contracts/chat/index.ts";
import { contextOf, MAX_NAME, valueOf } from "../../contracts/gateway/index.ts";
import { listed } from "../../lib/text/index.ts";
import { MAKE_A_ROOM, membersNamed, onChannel, reachChat, roomNamed, roomNameWritten } from "../talk/index.ts";
import { expectArguments, parsing, UsageError } from "../usage/index.ts";
import type { Command } from "./command.ts";
import { renderRooms } from "./render-rooms.ts";

const rooms: Command = {
  name: "rooms",
  usage: "",
  summary: "List the rooms you are in, each with its members and when it was last updated.",
  details:
    "Rooms are listed most recently updated first. \"You\" is whoever runs the command: the person who runs the " +
    "gateway, or the agent when the command runs in its shell. Exits 1 if no gateway or chat server is running.",
  async run(args, io) {
    const { positionals } = parsing(() => parseArgs({ args, options: {}, allowPositionals: true }));
    expectArguments(positionals, []);

    const reached = await reachChat(io);
    try {
      const mine = reached.chat.channels.value.filter((channel) => channel.kind === "room");
      if (mine.length === 0) {
        io.out(`${NO_ROOMS} ${MAKE_A_ROOM}`);
        return 0;
      }
      const listing = await Promise.all(
        mine.map(async (room) => ({
          room,
          // A room is as new as its newest thread, and a room is made with a thread, which is never deleted.
          updatedAt: Math.max(...(await onChannel(reached.client, room.id, (held) => held.threads.value)).map((thread) => thread.updatedAt)),
        })),
      );
      for (const line of renderRooms(listing.sort((a, b) => b.updatedAt - a.updatedAt))) io.out(line);
      return 0;
    } finally {
      await reached.close();
    }
  },
};

const roomsNew: Command = {
  name: "rooms new",
  usage: "<name> [<member>...] [--without-me]",
  summary: "Create a room with you and the listed members (admin only).",
  details:
    "Requires admin permissions. All member names are validated before creating the room. Room names must be " +
    `single-line, unique (case-insensitive), and at most ${String(MAX_NAME)} characters. Pass --without-me to ` +
    "create a room without adding yourself (requires at least one <member>). Quote #name in shells so # does not " +
    "start a comment.",
  async run(args, io) {
    const { values, positionals } = parsing(() =>
      parseArgs({ args, options: { "without-me": { type: "boolean" } }, allowPositionals: true }),
    );
    const [written, ...named] = positionals;
    if (written === undefined) throw new UsageError("Missing <name>.");
    const name = roomNameWritten(written).trim();
    if (name === "") throw new UsageError("Room name cannot be empty.");
    const join = values["without-me"] !== true;
    if (!join && named.length === 0) throw new UsageError("Missing <member>.");

    const reached = await reachChat(io);
    try {
      const members = membersNamed(reached.members, named);
      const ids = members.map((member) => member.id);
      const room = valueOf(await reached.chat.createRoom({ name, members: ids, ...(join ? {} : { join }) }, contextOf()));
      io.out(`Created ${roomLabel(room.name)} with ${listed(memberNames(room.members))}.`);
      return 0;
    } finally {
      await reached.close();
    }
  },
};

const roomsAdd: Command = {
  name: "rooms add",
  usage: "<room> <member>...",
  summary: "Add members to a room (admin only).",
  details:
    "Pass the room as its name or quoted \"#name\". Requires admin permissions. All member names are validated " +
    "before adding anyone. New members can read prior history and receive new events from that point on.",
  async run(args, io) {
    const { positionals } = parsing(() => parseArgs({ args, options: {}, allowPositionals: true }));
    const [written, ...named] = positionals;
    if (written === undefined) throw new UsageError("Missing <room>.");
    if (named.length === 0) throw new UsageError("Missing <member>.");

    const reached = await reachChat(io);
    try {
      const { chat } = reached;
      const room = roomNamed([...chat.channels.value, ...chat.readOnlyChannels.value], written);
      const members = membersNamed(reached.members, named);
      const there = new Set(room.members.map((member) => member.id));
      valueOf(await chat.addMembers({ channel: room.id, members: members.map((member) => member.id) }, contextOf()));
      const newcomers = members.filter((member) => !there.has(member.id));
      const before = members.filter((member) => there.has(member.id));
      if (newcomers.length === 0) {
        io.out(`${listed(memberNames(before))} ${before.length === 1 ? "is" : "are"} already in ${roomLabel(room.name)}.`);
      } else {
        const already = before.length === 0 ? "" : ` (${listed(memberNames(before))} already in room.)`;
        io.out(`Added ${listed(memberNames(newcomers))} to ${roomLabel(room.name)}.${already}`);
      }
      return 0;
    } finally {
      await reached.close();
    }
  },
};

const roomsRemove: Command = {
  name: "rooms remove",
  usage: "<room> <member>...",
  summary: "Remove members from a room (name yourself to leave).",
  details:
    "Pass the room as its name or quoted \"#name\". Any member can remove themselves to leave a room; removing " +
    "other members requires admin permissions. All member names are validated before removing anyone. Removed " +
    "members stop receiving events from the room and can no longer post there.",
  async run(args, io) {
    const { positionals } = parsing(() => parseArgs({ args, options: {}, allowPositionals: true }));
    const [written, ...named] = positionals;
    if (written === undefined) throw new UsageError("Missing <room>.");
    if (named.length === 0) throw new UsageError("Missing <member>.");

    const reached = await reachChat(io);
    try {
      const { chat } = reached;
      const room = roomNamed([...chat.channels.value, ...chat.readOnlyChannels.value], written);
      const members = membersNamed(reached.members, named);
      const there = new Set(room.members.map((member) => member.id));
      valueOf(await chat.removeMembers({ channel: room.id, members: members.map((member) => member.id) }, contextOf()));
      const removed = members.filter((member) => there.has(member.id));
      const absent = members.filter((member) => !there.has(member.id));
      const label = roomLabel(room.name);
      if (removed.length === 0) {
        io.out(`${listed(memberNames(absent))} ${absent.length === 1 ? "is" : "are"} not in ${label}.`);
      } else {
        const done = removed.length === 1 && removed[0]?.id === reached.me.id ? `You left ${label}.` : `Removed ${listed(memberNames(removed))} from ${label}.`;
        const notThere = absent.length === 0 ? "" : ` (${listed(memberNames(absent))} not in room.)`;
        io.out(`${done}${notThere}`);
      }
      return 0;
    } finally {
      await reached.close();
    }
  },
};

const roomsDelete: Command = {
  name: "rooms delete",
  usage: "<room>",
  summary: "Delete a room and its history (admin only).",
  details:
    "Pass the room as its name or quoted \"#name\". Requires admin permissions. Permanently deletes the room's " +
    "threads, messages, and attachments for all members and frees the room name.",
  async run(args, io) {
    const { positionals } = parsing(() => parseArgs({ args, options: {}, allowPositionals: true }));
    const [written] = expectArguments(positionals, ["<room>"]);

    const reached = await reachChat(io);
    try {
      const { chat } = reached;
      const room = roomNamed([...chat.channels.value, ...chat.readOnlyChannels.value], written);
      valueOf(await chat.deleteRoom({ channel: room.id }, contextOf()));
      io.out(`Deleted ${roomLabel(room.name)}.`);
      return 0;
    } finally {
      await reached.close();
    }
  },
};

export const roomsCommands: Command[] = [rooms, roomsNew, roomsAdd, roomsRemove, roomsDelete];
