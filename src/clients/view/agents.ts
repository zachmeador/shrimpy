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
import { agentDetail, behindNote, LABELS, membersLine, NOT_RUNNING, readOnlyDetail, TURNED_AWAY, waitingOnLine } from "./words.ts";

/** With more agents than this, the list doesn't have all of them: it has the ones the person wrote to last. */
const MOST_LISTED = 12;

/** How many of the agents the person wrote to last are listed then. */
const LAST_WRITTEN_TO = 8;

/** The first level: the agents on the roster, running or not, the rooms the person is in, and the rooms they only read. */
export interface AgentsLevel {
  /** Whether the client is connected to the gateway. */
  connected: boolean;
  /** The list may be out of date: the gateway is not being reached. No one is said to work while it is. */
  stale: boolean;
  /** Every agent, by name, then every room. With more than 12 agents there are none until chat has been reached or is known to be away, since chat says which of them are listed. */
  rows: Row[];
  /** The agents that are listed, by name: every one of up to 12, and of more the 8 the person last wrote to in their DMs, or fewer when they wrote to fewer. */
  listed: Row[];
  /** What opens every agent in place, under the listed ones. Undefined while every agent is listed. */
  all: AllAgents | undefined;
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

/** Every agent, by name, for a line that opens them in place, and what the line says of the agents that aren't listed above it. */
export interface AllAgents {
  rows: Row[];
  /** How many agents aren't listed. */
  unlisted: number;
  /** How many messages are new to the person in their DMs with those. */
  unread: number;
  /** Whether any of those is working. */
  working: boolean;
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

/** What is new to the person in `rows` together, and whether anyone works in any of them. */
const marksOf = (rows: readonly Row[]): Pick<Row, "unread" | "working"> => ({
  unread: rows.reduce((sum, row) => sum + row.unread, 0),
  working: rows.some((row) => row.working),
});

export function sectionsOf(level: Pick<AgentsLevel, "rows" | "recent">): Section[] {
  const section = (name: SectionName, rows: Row[]): Section => ({ name, rows, ...marksOf(rows) });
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

/** The chat server has not been reached yet, and may be at any moment. */
const isReachingChat = ({ chat }: Model): boolean => chat.state === "down" && chat.why.kind === "connecting";

/** The gateway isn't being reached, so what it last listed may be out of date. */
const isStale = (model: Model): boolean => model.gateway.state !== "up" && model.listing !== undefined;

/** Every agent's row, by name. */
export const agentRows = (model: Model): Row[] => agentEntries(model).map((entry) => agentRow(model, entry));

const agentRow = (model: Model, entry: AgentEntry): Row => ({
  id: entry.id,
  kind: "agent",
  label: oneLine(entry.name),
  name: oneLine(entry.name),
  tags: [],
  detail: agentAbout(entry, model.me?.name),
  working: entry.working && !isStale(model),
  unread: entry.unread,
  yours: false,
  look: lookOf(model, entry.id),
});

/** The IDs of the agents that are listed. */
function listedAmong(entries: readonly AgentEntry[]): Set<string> {
  if (entries.length <= MOST_LISTED) return new Set(entries.map((entry) => entry.id));
  const written = entries.flatMap(({ id, wrote }) => (wrote === undefined ? [] : [{ id, wrote }]));
  return new Set(written.sort((a, b) => b.wrote - a.wrote).slice(0, LAST_WRITTEN_TO).map((entry) => entry.id));
}

/** The agents and rooms, as plain text and facts. */
export function agentsLevel(model: Model, options: AgentsOptions): AgentsLevel {
  const connected = model.gateway.state === "up";
  const stale = isStale(model);
  const known = agentEntries(model);
  const entries = known.length > MOST_LISTED && isReachingChat(model) ? [] : known;
  const agents = entries.map((entry) => agentRow(model, entry));
  const among = listedAmong(entries);
  const listed = agents.filter((row) => among.has(row.id));
  const others = agents.filter((row) => !among.has(row.id));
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
    connected,
    stale,
    rows,
    listed,
    all: others.length === 0 ? undefined : { rows: agents, unlisted: others.length, ...marksOf(others) },
    empty: rows.length === 0 && known.length === 0 && connected && model.listing !== undefined ? NO_AGENT_YET : undefined,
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
