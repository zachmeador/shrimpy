import type { Effort, SessionActivity, SessionItem, SessionStatus, SessionSummary } from "../../../contracts/agent/index.ts";
import { sessionStatus } from "../../../contracts/agent/testing/index.ts";
import type { Channel, Member, Message, Receipt, Thread, ThreadItem, WakeEntry, WakeLine } from "../../../contracts/chat/index.ts";
import type { Program, RosterEntry } from "../../../contracts/gateway/index.ts";
import { PI_PACKAGES, SHRIMPY_VERSION } from "../../../lib/version/index.ts";
import { type AgentView, type ChannelThreads, type Model, NOTHING_READ, type SessionView, type ThreadView } from "../index.ts";

/** The person, as the roster would have them. */
export const zach: Member = { id: "mem_1", kind: "person", name: "zach" };

const agents = new Map<string, Member>();

/** What the gateway runs: what this code runs. */
const GATEWAY = { shrimpy: SHRIMPY_VERSION, pi: PI_PACKAGES };

/**
 * An agent as the roster has it. IDs mean nothing, so each agent gets the next
 * one, and asking for the same agent again gives the same member.
 */
export function agentMember(name: string): Member {
  let found = agents.get(name);
  if (found === undefined) {
    found = { id: `mem_${String(agents.size + 2)}`, kind: "agent", name };
    agents.set(name, found);
  }
  return found;
}

/** The machine every program in a model runs on. */
const MACHINE = { host: "shrimpy", system: "Linux x64", account: "shrimpy" };

/** A model with nothing wrong and nothing on it: nothing open, every link up, no agents. */
export function aModel(parts: Partial<Model> = {}): Model {
  return {
    me: zach,
    open: { list: undefined, item: undefined },
    gateway: { state: "up" },
    listing: { programs: [], members: [{ ...zach, admin: true, group: null, reachable: false, where: null, lastLinked: null }], ways: [], turnedAway: [], versions: GATEWAY, machine: MACHINE },
    chat: { state: "up" },
    dms: {},
    rooms: {},
    readOnly: {},
    thread: undefined,
    behind: {},
    agents: {},
    home: NOTHING_READ,
    processOutputs: {},
    notice: undefined,
    status: undefined,
    homes: undefined,
    search: undefined,
    ...parts,
  };
}

export function agentView(parts: Partial<AgentView> = {}): AgentView {
  const link = parts.link ?? { state: "up" };
  return {
    link,
    live: link.state === "up",
    sigil: null,
    pigment: null,
    refusal: undefined,
    defaultModel: undefined,
    harness: null,
    effort: null,
    sessions: undefined,
    triggers: undefined,
    onceTriggers: [],
    processes: [],
    watches: [],
    ...parts,
  };
}

/** An agent as the gateway lists it when it is linked. */
export function anAgent(name: string, version = SHRIMPY_VERSION): Program {
  return { kind: "agent", name, member: agentMember(name).id, shrimpy: version, machine: MACHINE };
}

/** An agent as the roster lists it when it is running. */
function aRosterAgent(name: string): RosterEntry {
  return { ...agentMember(name), admin: false, group: null, reachable: true, where: { machine: MACHINE, home: `/home/shrimpy/agents/${name}` }, lastLinked: null };
}

/** What the gateway lists when `programs` are running: the person, and each agent among them on the roster as reachable. */
export function aListing(programs: Program[], version = SHRIMPY_VERSION): NonNullable<Model["listing"]> {
  const running = programs.filter((program) => program.kind === "agent").map((program) => aRosterAgent(program.name));
  return { programs, turnedAway: [], members: [{ ...zach, admin: true, group: null, reachable: false, where: null, lastLinked: null }, ...running], ways: [], versions: { ...GATEWAY, shrimpy: version }, machine: MACHINE };
}

/** `listing` with agents in groups: each group's name, and the names of its agents. */
export function inGroups(listing: NonNullable<Model["listing"]>, groups: Record<string, string[]>): NonNullable<Model["listing"]> {
  const groupOf = (name: string): string | null => Object.keys(groups).find((group) => groups[group]?.includes(name)) ?? null;
  return { ...listing, members: listing.members.map((member) => ({ ...member, group: groupOf(member.name) })) };
}

export function aChatServer(version = SHRIMPY_VERSION): Program {
  return { kind: "chat", name: "chat", member: null, shrimpy: version, machine: MACHINE };
}

/** A thread, with the fields a test cares about; the rest are plain. */
export function aThread(id: string, parts: Partial<Thread> = {}): Thread {
  return {
    id,
    channelId: "ch_1",
    name: null,
    preview: null,
    archived: false,
    pinned: null,
    revision: 0,
    updatedAt: 0,
    working: [],
    ...parts,
  };
}

/** The person's DM with an agent, and the threads in it. `wrote` is where in it they last wrote. */
export function aDm(agent: string, threads: Thread[], wrote?: number): ChannelThreads {
  const channel: Channel = { id: "ch_1", kind: "dm", name: agent, members: [zach, agentMember(agent)] };
  return { channel, threads, unread: {}, muted: [], wrote };
}

/** A room the person is in with these agents, and the threads in it. */
export function aRoom(name: string, agents: string[], threads: Thread[], id = "ch_2"): ChannelThreads {
  const channel: Channel = { id, kind: "room", name, members: [zach, ...agents.map(agentMember)] };
  return { channel, threads, unread: {}, muted: [], wrote: undefined };
}

export function aMessage(id: string, author: Member, text: string, parts: Partial<Message> = {}): Message {
  return {
    kind: "message",
    id,
    seq: Number(id.replace(/\D/g, "")) || 1,
    event: `evt_${id.replace(/\D/g, "") || "1"}`,
    channelId: "ch_1",
    threadId: "th_1",
    author,
    text,
    attachments: [],
    sentAt: 0,
    editedAt: null,
    deleted: false,
    mentions: [],
    reactions: [],
    receipts: [],
    ...parts,
  };
}

export function aWakeEntry(id: string, author: Member, wake: WakeLine, parts: Partial<WakeEntry> = {}): WakeEntry {
  return {
    kind: "wake",
    id,
    seq: Number(id.replace(/\D/g, "")) || 1,
    event: `evt_${id.replace(/\D/g, "") || "1"}`,
    channelId: "ch_1",
    threadId: "th_1",
    author,
    sentAt: 0,
    wake,
    receipts: [],
    ...parts,
  };
}

export function aReceipt(agent: string, status: Receipt["status"], detail: string | null = null): Receipt {
  return { memberId: agentMember(agent).id, event: "evt_1", status, reply: null, detail };
}

export function aThreadView(thread: Thread, messages: ThreadItem[], earlier = 0, readOnly = false): ThreadView {
  return { thread, messages, earlier, readOnly, unread: 0, firstNew: undefined, around: false };
}

/** Build a `SessionView` fixture (defaults to idle, no effort override, and reachable). */
export function sessionView(
  parts: { items?: SessionItem[]; before?: number | null; status?: Partial<SessionStatus>; effort?: Effort | null; reached?: boolean } = {},
): SessionView {
  return { items: parts.items ?? [], before: parts.before ?? null, status: sessionStatus(parts.status), effort: parts.effort ?? null, reached: parts.reached ?? true };
}

/** A session that is at work on these items, doing `activity`. */
export function workingView(items: SessionItem[], activity: SessionActivity = { kind: "working" }): SessionView {
  return sessionView({ items, status: { activity } });
}

/** A session as an agent lists it: behind a thread of that ID with no place yet, and idle, unless `parts` says more. */
export function aSession(id: string, parts: Partial<SessionSummary> = {}): SessionSummary {
  return {
    threadId: id,
    channelId: "ch_1",
    place: null,
    working: false,
    ...parts,
  };
}

/** A model with a thread of an agent's DM open in its list, with whatever else `parts` adds. */
export function onThread(agent: string, thread: Thread, view: ThreadView | undefined, parts: Partial<Model> = {}): Model {
  const member = agentMember(agent);
  const place = { kind: "agent" as const, id: member.id };
  return aModel({
    open: { list: place, item: { kind: "thread", place, thread: thread.id, side: undefined } },
    listing: {
      programs: [anAgent(agent), aChatServer()],
      members: [{ ...zach, admin: true, group: null, reachable: false, where: null, lastLinked: null }, aRosterAgent(agent)],
      ways: [],
      turnedAway: [],
      versions: GATEWAY,
      machine: MACHINE,
    },
    agents: { [member.id]: agentView() },
    dms: { [member.id]: aDm(agent, [thread]) },
    thread: view,
    ...parts,
  });
}
