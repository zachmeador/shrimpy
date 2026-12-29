import { placeLabel, threadName } from "../../contracts/agent/index.ts";
import { ARCHIVED, notTalkedTo, PINNED, titleOf } from "../../contracts/chat/index.ts";
import { oneLine } from "../../lib/plain/index.ts";
import { agentEntries, agentNameOf, harnessOf, type Model, type Part, partsOf, type Place, processesIn, unreadOf, watchesIn } from "../state/index.ts";
import { agentAbout } from "./agents.ts";
import { type LevelOptions, lookingAt, type Row, rowTags } from "./level.ts";
import { type Look, lookOf } from "./look.ts";
import { notesOf } from "./notes.ts";
import { whenOf } from "./time.ts";
import {
  ADMIN_TAG,
  AGENT_TABS,
  type AgentTab,
  archivedRow,
  membersLine,
  nothingElse,
  notRunning,
  PICK_LIST,
  PICK_THREAD,
  pickOrStart,
  READ_ONLY_TAG,
  waitingOnLine,
} from "./words.ts";

/**
 * The second level: on an agent's list, the threads of the person's DM with
 * it, or everything else it takes part in, newest first, as the tab on show
 * says; or the threads of the open room or channel.
 */
export interface ListLevel {
  stale: boolean;
  pinned: Row[];
  rows: Row[];
  archived: { row: Row; rows: Row[] } | undefined;
  empty: string | undefined;
  label: string;
  name: string;
  tag: string | undefined;
  about: string;
  working: boolean;
  look: Look | undefined;
  ofAgent: boolean;
  /** Ordered tabs for an agent list (omits `files` for external-harness agents); empty for rooms. */
  tabs: AgentTab[];
  off: boolean;
  settled: boolean;
  startable: boolean;
  notes: string[];
}

export interface ListOptions extends LevelOptions {
  /** The tab on show on an agent's list. Chat when this is left out. */
  tab?: AgentTab;
}

/** The open list, as plain text and facts, or none while no list is open. */
export function listLevel(model: Model, options: ListOptions): ListLevel | undefined {
  const { list } = model.open;
  if (list === undefined) return undefined;
  return list.kind === "agent" ? agentList(model, list.id, options.tab ?? "chat", options) : channelList(model, list, options);
}

/** The threads of a room the person is in, or of a room they only read. */
function channelList(model: Model, place: Exclude<Place, { kind: "agent" }>, options: LevelOptions): ListLevel {
  const here = lookingAt(model, place);
  const stale = model.chat.state === "down";
  const reading = place.kind === "read-only";
  const listed = here.threads.map((thread) => {
    const waiting = stale ? [] : [...new Set(watchesIn(model, thread.id).map((each) => each.watch.onAgentName))];
    const busy = thread.working.length > 0 || processesIn(model, thread.id).length > 0;
    return {
      archived: thread.archived,
      pinned: thread.pinned,
      row: {
        id: thread.id,
        kind: "thread",
        label: titleOf(thread),
        name: titleOf(thread),
        tags: rowTags(thread, here.muted.includes(thread.id)),
        detail: [whenOf(thread.updatedAt, options.now), reading ? READ_ONLY_TAG : undefined, waiting.length > 0 ? waitingOnLine(waiting, true) : undefined]
          .filter((part) => part !== undefined)
          .join(" · "),
        working: busy && !stale,
        unread: unreadOf(here.unread, thread),
        yours: false,
        look: undefined,
      } satisfies Row,
    };
  });
  const members = here.channel?.members ?? [];
  return {
    stale,
    ...apart(listed, true),
    empty: undefined,
    label: here.label,
    name: oneLine(here.name),
    tag: reading ? READ_ONLY_TAG : undefined,
    about: membersLine(members),
    working: false,
    look: undefined,
    ofAgent: false,
    tabs: [],
    off: false,
    settled: true,
    startable: !reading,
    notes: notesOf(model, { agent: undefined, watching: false, looking: undefined, refused: undefined, notice: false }, options.self),
  };
}

function agentList(model: Model, agentId: string, tab: AgentTab, options: ListOptions): ListLevel {
  const name = agentNameOf(model, agentId);
  const parts = partsOf(model, agentId);
  const agent = model.agents[agentId];
  const said = agent?.sessions !== undefined;
  const stale = model.chat.state === "down" || (agent?.link.state === "down" && said);
  const shown = parts.filter((part) => part.yours === (tab === "chat"));
  const listed = shown.map((part) => ({
    archived: part.thread?.archived === true,
    pinned: part.thread?.pinned ?? null,
    row: partRow(part, model.me?.name, options.now, stale, readOnly(model, part)),
  }));
  const entry = agentEntries(model).find((each) => each.id === agentId);
  const running = entry?.running === true;
  const none = tab === "chat" ? notTalkedTo(name) : running ? nothingElse(name) : notRunning(name);
  return {
    stale,
    ...apart(listed, tab === "chat"),
    empty: shown.length === 0 && model.chat.state === "up" ? none : undefined,
    label: oneLine(name),
    name: oneLine(name),
    tag: model.listing?.members.some((member) => member.id === agentId && member.admin) === true ? ADMIN_TAG : undefined,
    about: entry === undefined ? "" : agentAbout(entry, model.me?.name),
    working: entry?.working === true && !stale,
    look: lookOf(model, agentId),
    ofAgent: true,
    tabs: harnessOf(model, agentId) === null ? [...AGENT_TABS] : AGENT_TABS.filter((each) => each !== "files"),
    off: !running,
    settled: said,
    startable: running,
    notes: notesOf(model, { agent: agentId, watching: false, looking: running ? "sessions" : undefined, refused: agent?.refusal, notice: false }, options.self),
  };
}

/** The tab of an agent's list that holds what is open in it: chat for a thread of the person's DM with the agent, and observe for anything else. */
export function tabHolding(model: Pick<Model, "open">): AgentTab | undefined {
  const { list, item } = model.open;
  if (list?.kind !== "agent" || item === undefined) return undefined;
  return item.place.kind === "agent" ? "chat" : "observe";
}

function apart(listed: readonly { archived: boolean; pinned: number | null; row: Row }[], pins: boolean): Pick<ListLevel, "pinned" | "rows" | "archived"> {
  const live = listed.filter((each) => !each.archived);
  const pinned = pins
    ? live
        .filter((each) => each.pinned !== null)
        .sort((a, b) => (a.pinned ?? 0) - (b.pinned ?? 0))
        .map((each) => ({ ...each.row, tags: each.row.tags.filter((tag) => tag !== PINNED) }))
    : [];
  const rows = live.filter((each) => !pins || each.pinned === null).map((each) => each.row);
  const away = listed.filter((each) => each.archived).map((each) => each.row);
  if (away.length === 0) return { pinned, rows, archived: undefined };
  const label = archivedRow(away.length);
  const row: Row = { id: ARCHIVED, kind: "archived", label, name: label, tags: [], detail: "", working: away.some((each) => each.working), unread: 0, yours: false, look: undefined };
  return { pinned, rows, archived: { row, rows: away } };
}

function readOnly(model: Model, part: Part): boolean {
  if (part.thread !== undefined) return model.readOnly[part.thread.channelId] !== undefined;
  return part.place?.kind === "dm" && part.place.with.kind === "agent";
}

function partRow(part: Part, me: string | undefined, now: number, stale: boolean, reading: boolean): Row {
  const where = part.yours || part.place === null ? undefined : placeLabel(part.place, me);
  const working = part.working && !stale;
  let label = oneLine(part.id);
  let tags: string[] = [];
  if (part.thread !== undefined) {
    label = titleOf(part.thread);
    tags = rowTags(part.thread, part.muted);
  } else if (part.place !== null) {
    label = threadName(part.place, part.id).label;
  }
  const when = part.at === undefined ? undefined : whenOf(part.at, now);
  const waiting = !stale && part.waiting.length > 0 ? waitingOnLine(part.waiting, true) : undefined;
  return {
    id: part.id,
    kind: "thread",
    label,
    name: label,
    tags,
    detail: [where, when, reading ? READ_ONLY_TAG : undefined, waiting].filter((each) => each !== undefined).join(" · "),
    working,
    unread: part.unread,
    yours: part.yours,
    look: undefined,
  };
}

export function nothingOpen(model: Pick<Model, "open">, key: string): string | undefined {
  const { list, item } = model.open;
  if (item !== undefined) return undefined;
  if (list === undefined) return PICK_LIST;
  if (list.kind === "read-only") return PICK_THREAD;
  return list.kind === "room" ? pickOrStart(key) : undefined;
}
