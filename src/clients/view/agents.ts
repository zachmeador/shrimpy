import { type Channel, channelLabel, roomLabel, titleOf } from "../../contracts/chat/index.ts";
import { NO_AGENT_YET, NO_GROUP } from "../../contracts/gateway/index.ts";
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

/** With more agents than this, the list doesn't have a row for each: it has the ones the person wrote to last, or only groups once any agent is in one. */
const MOST_LISTED = 12;

/** How many of the agents the person wrote to last stand for all of them then. */
const LAST_WRITTEN_TO = 8;

/** The first level: the agents on the roster, running or not, the rooms the person is in, and the rooms they only read. */
export interface AgentsLevel {
  /** Whether the client is connected to the gateway. */
  connected: boolean;
  /** The list may be out of date: the gateway is not being reached. No one is said to work while it is. */
  stale: boolean;
  /** Every agent, by name, then every room. With more than 12 agents there are none until chat has been reached or is known to be away, since chat says whom the person wrote to. */
  rows: Row[];
  /** The agents with a row of their own in the list, by name: those in `sigils`, or none when there are more than 12 and any is in a group, since each is then under its group's line. */
  listed: Row[];
  /**
   * The lines under the listed agents, each of which opens the agents of a
   * group in place: by name, with the agents in no group last, or one line for
   * every agent while none is in a group. None while every agent is listed.
   */
  groups: AgentGroup[];
  /** The agents shown where there are only sigils, on a strip of them and to narrow recent, by name: every one of up to 12, and of more the 8 the person last wrote to in their DMs, or fewer when they wrote to fewer. */
  sigils: Row[];
  /** What the strip says of all the agents that aren't in `sigils`. Undefined while every agent is. */
  others: Others | undefined;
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

/** Agents that a line opens in place, and what the line says of those among them that aren't listed above it. */
export interface AgentGroup {
  /** The group's name, or what the line is called that has the agents in no group, or every agent. */
  name: string;
  /** Its agents, by name, the listed ones too. */
  rows: Row[];
  /** How many messages are new to the person in their DMs with those that aren't listed. */
  unread: number;
  /** Whether any of those is working. */
  working: boolean;
}

/** How many other agents there are, how many messages are new to the person in their DMs with them, and whether any of them is working. */
export interface Others {
  count: number;
  unread: number;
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

/** Every agent's row as a search shows it, by name: the group it is in comes before how it stands. */
export const agentRows = (model: Model): Row[] =>
  agentEntries(model).map((entry) => {
    const row = agentRow(model, entry);
    return entry.group === null ? row : { ...row, detail: `${oneLine(entry.group)} · ${row.detail}` };
  });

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

/** The IDs of the agents the person wrote to last, or of every agent while there are few. */
function lastWrittenTo(entries: readonly AgentEntry[]): Set<string> {
  if (entries.length <= MOST_LISTED) return new Set(entries.map((entry) => entry.id));
  const written = entries.flatMap(({ id, wrote }) => (wrote === undefined ? [] : [{ id, wrote }]));
  return new Set(written.sort((a, b) => b.wrote - a.wrote).slice(0, LAST_WRITTEN_TO).map((entry) => entry.id));
}

const anyInGroup = (entries: readonly AgentEntry[]): boolean => entries.some((entry) => entry.group !== null);

/** The lines that open the agents `rows` in place, for each group `entries` has them in, or for all of them while none is in a group. */
function groupsOf(entries: readonly AgentEntry[], rows: readonly Row[], listed: readonly Row[]): AgentGroup[] {
  const grouped = anyInGroup(entries);
  const lineOf = new Map(entries.map(({ id, group }) => [id, grouped ? oneLine(group ?? NO_GROUP) : LABELS.all]));
  const last = (name: string): number => Number(name === NO_GROUP);
  return [...new Set(lineOf.values())]
    .sort((a, b) => last(a) - last(b) || a.localeCompare(b))
    .map((name) => {
      const held = rows.filter((row) => lineOf.get(row.id) === name);
      return { name, rows: held, ...marksOf(held.filter((row) => !listed.includes(row))) };
    });
}

/** The agents and rooms, as plain text and facts. */
export function agentsLevel(model: Model, options: AgentsOptions): AgentsLevel {
  const connected = model.gateway.state === "up";
  const stale = isStale(model);
  const known = agentEntries(model);
  const entries = known.length > MOST_LISTED && isReachingChat(model) ? [] : known;
  const agents = entries.map((entry) => agentRow(model, entry));
  const written = lastWrittenTo(entries);
  const sigils = agents.filter((row) => written.has(row.id));
  const others = agents.filter((row) => !written.has(row.id));
  const listed = others.length > 0 && anyInGroup(entries) ? [] : sigils;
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
    groups: others.length === 0 ? [] : groupsOf(entries, agents, listed),
    sigils,
    others: others.length === 0 ? undefined : { count: others.length, ...marksOf(others) },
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
