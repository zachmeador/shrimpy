import { type Channel, channelLabel, roomLabel, titleOf } from "../../contracts/chat/index.ts";
import { NO_AGENT_YET } from "../../contracts/gateway/index.ts";
import { oneLine } from "../../lib/plain/index.ts";
import {
  type AgentEntry,
  agentEntries,
  agentNameOf,
  type ChannelThreads,
  gatewayAhead,
  type Model,
  processesIn,
  readOnlyEntries,
  roomEntries,
  turnedAwayBehind,
  unreadOf,
  watchesIn,
} from "../state/index.ts";
import { type LevelOptions, type Row, rowTags } from "./level.ts";
import { lookOf } from "./look.ts";
import { notesOf } from "./notes.ts";
import { whenOf } from "./time.ts";
import { agentDetail, agentsTitle, behindNote, LABELS, membersLine, NOT_RUNNING, readOnlyDetail, TURNED_AWAY, waitingOnLine } from "./words.ts";

/** The first level: the agents on the roster, running or not, the rooms the person is in, and the rooms they only read. */
export interface AgentsLevel {
  title: string;
  /** Whether the client is connected to the gateway. */
  connected: boolean;
  /** The list may be out of date: the gateway is not being reached. No one is said to work while it is. */
  stale: boolean;
  rows: Row[];
  /** What to say instead of an empty list, if there is something to say. */
  empty: string | undefined;
  /**
   * How many messages are new to the person in all: in their DMs with agents
   * and in the rooms they are in. The rooms they only read are left out.
   */
  unread: number;
  /** What is not working, or has just gone wrong, most pressing first: each a line the person should read, apart from the list. */
  notes: string[];
  /**
   * The version to offer to put on this machine, in a client that updates its
   * machine, when the gateway turns the client away for the release it runs and
   * runs a newer one.
   */
  update: string | undefined;
  recent: Recent[];
}

export interface Recent extends Row {
  kind: "recent";
  where: string;
}

export interface AgentsOptions extends LevelOptions {
  only?: readonly string[];
}

export const SECTIONS = [LABELS.agents, LABELS.rooms, LABELS.recent] as const;

export type SectionName = (typeof SECTIONS)[number];

export interface Section {
  name: SectionName;
  rows: Row[];
  unread: number;
  working: boolean;
}

export function sectionsOf(level: Pick<AgentsLevel, "rows" | "recent">): Section[] {
  const section = (name: SectionName, rows: Row[]): Section => ({
    name,
    rows,
    unread: rows.reduce((sum, row) => sum + row.unread, 0),
    working: rows.some((row) => row.working),
  });
  return [
    section("agents", level.rows.filter((row) => row.kind === "agent")),
    section("rooms", level.rows.filter((row) => row.kind !== "agent")),
    section("recent", level.recent),
  ];
}

/**
 * How an agent stands, as its row and its list say it: working (turn or
 * background command), waiting on another agent, idle, not running, or turned
 * away. An agent that only waits on another says so in words with no lantern.
 */
export function agentAbout(entry: AgentEntry, me: string | undefined): string {
  if (!entry.running) return entry.away === undefined ? NOT_RUNNING : TURNED_AWAY;
  if (entry.working) return agentDetail(entry.sessions, entry.elsewhere, me);
  if (entry.waiting.length > 0) return waitingOnLine(entry.waiting, false);
  return "idle";
}

/** The agents and rooms, as plain text and facts. */
export function agentsLevel(model: Model, options: AgentsOptions): AgentsLevel {
  const connected = model.gateway.state === "up";
  const stale = !connected && model.listing !== undefined;
  const agents: Row[] = agentEntries(model).map((entry) => ({
    id: entry.id,
    kind: "agent",
    label: oneLine(entry.name),
    name: oneLine(entry.name),
    tags: [],
    detail: agentAbout(entry, model.me?.name),
    working: entry.working && !stale,
    unread: entry.unread,
    yours: false,
    look: lookOf(model, entry.id),
  }));
  const rooms: Row[] = roomEntries(model).map((entry) => ({
    id: entry.id,
    kind: "room",
    label: roomLabel(entry.name),
    name: oneLine(entry.name),
    tags: [],
    detail: membersLine(entry.members),
    working: entry.working && !stale,
    unread: entry.unread,
    yours: false,
    look: undefined,
  }));
  const reading: Row[] = readOnlyEntries(model).map(({ channel, working, unread }) => ({
    id: channel.id,
    kind: "read-only",
    label: channelLabel(channel),
    name: oneLine(channel.name),
    tags: [],
    detail: readOnlyDetail(channel),
    working: working && !stale,
    unread,
    yours: false,
    look: undefined,
  }));
  const rows = [...agents, ...rooms, ...reading];
  return {
    title: agentsTitle(),
    connected,
    stale,
    rows,
    empty: rows.length === 0 && connected && model.listing !== undefined ? NO_AGENT_YET : undefined,
    unread: [...agents, ...rooms].reduce((sum, row) => sum + row.unread, 0),
    notes: [
      ...notesOf(model, { agent: undefined, watching: false, looking: undefined, refused: undefined, notice: false }, options.self),
      ...(options.updates === true ? behind(model) : []),
    ],
    update: options.updates === true ? turnedAwayBehind(model) : undefined,
    recent: recentOf(model, options),
  };
}

function recentOf(model: Model, options: AgentsOptions): Recent[] {
  const stale = model.chat.state === "down";
  const picked = options.only ?? [];
  const kept = (channel: Channel): boolean => picked.length === 0 || channel.members.some((member) => picked.includes(member.id));
  const threadsOf = (agent: string | undefined, held: ChannelThreads) =>
    kept(held.channel) ? held.threads.filter((thread) => !thread.archived).map((thread) => ({ agent, held, thread })) : [];
  return [...Object.entries(model.dms).flatMap(([agent, dm]) => threadsOf(agent, dm)), ...Object.values(model.rooms).flatMap((room) => threadsOf(undefined, room))]
    .sort((a, b) => b.thread.updatedAt - a.thread.updatedAt)
    .map(({ agent, held, thread }) => {
      const waiting = stale ? [] : [...new Set(watchesIn(model, thread.id).map((each) => each.watch.onAgentName))];
      return {
        id: thread.id,
        kind: "recent",
        label: titleOf(thread),
        name: titleOf(thread),
        tags: rowTags(thread, held.muted.includes(thread.id)),
        where: agent === undefined ? channelLabel(held.channel) : oneLine(agentNameOf(model, agent)),
        detail: [whenOf(thread.updatedAt, options.now), waiting.length > 0 ? waitingOnLine(waiting, true) : undefined].filter((part) => part !== undefined).join(" · "),
        working: !stale && (thread.working.length > 0 || processesIn(model, thread.id).length > 0),
        unread: unreadOf(held.unread, thread),
        yours: agent !== undefined,
        look: agent === undefined ? undefined : lookOf(model, agent),
      };
    });
}

function behind(model: Model): string[] {
  const gateway = gatewayAhead(model);
  return gateway === undefined ? [] : [behindNote(gateway)];
}
