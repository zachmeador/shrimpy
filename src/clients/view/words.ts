import {
  activityWords,
  type AnswerEnding,
  describeSchedule,
  type Effort,
  EFFORTS,
  effortWords,
  endingWords,
  failureWords,
  harnessModelWords,
  lastWords,
  type ModelId,
  modelWords,
  onceTriggerPrompt,
  placeLabel,
  type QueuedInput,
  type SessionActivity,
  type SessionStatus,
  type SessionSummary,
  type TriggerSummary,
  usageWords,
} from "../../contracts/agent/index.ts";
import {
  addToRoom,
  type AgentCommand,
  answerWakeWords,
  ARCHIVED,
  type Channel,
  channelLabel,
  DEFAULT_WORD,
  MAX_ATTACHED_BYTES,
  MAX_ATTACHMENTS,
  MAX_SEARCH_LIMIT,
  memberNames,
  PINNED,
  roomLabel,
  triggerLabel,
} from "../../contracts/chat/index.ts";
import { howToStartAgent, type Machine, NO_CHAT_SERVER, NO_GATEWAY, newerThanGateway } from "../../contracts/gateway/index.ts";
import { oneLine } from "../../lib/plain/index.ts";
import { listed, shellWord, sizeWords, upTo, withoutPeriod } from "../../lib/text/index.ts";
import { localTime } from "../../lib/time/index.ts";
import { SHRIMPY_VERSION } from "../../lib/version/index.ts";
import type { Problem, Why } from "../network/index.ts";
import { type AgentStatus, type ClientCommand, commandNames, type DevicesStatus, type Notice, type RoomStatus } from "../state/index.ts";
import { shortLine } from "./cut.ts";
import { elapsedOf, whenOf } from "./time.ts";

/*
 * Shared user-facing copy for the web and terminal clients. Session, receipt,
 * channel, startup, and version strings come from contracts/ and are framed here.
 */

const STOP: AgentCommand = "stop";
const MODEL: AgentCommand = "model";
const REVOKE = "/devices revoke <device>";
const RENAME: ClientCommand = "rename";
const UNARCHIVE: ClientCommand = "unarchive";
const UNPIN: ClientCommand = "unpin";
const UNMUTE: ClientCommand = "unmute";

export const behindNote = (gateway: string): string =>
  `Update available: Shrimpy ${oneLine(gateway)} (running ${SHRIMPY_VERSION}). Run /update in any thread.`;

/** Format a model for display (model ID or harness default for external-harness agents, provider/id for Pi). */
export const shownModel = (model: ModelId | null, harness: boolean): string | undefined =>
  harness ? harnessModelWords(model) : model === null ? undefined : modelWords(model);

export const effortTag = (effort: Effort): string => `effort ${effort}`;

export type Program = { kind: "chat" } | { kind: "gateway" } | { kind: "agent"; name: string };

const CHAT = "chat server";

const countOf = (n: number, one: string): string => `${String(n)} ${one}${n === 1 ? "" : one.endsWith("s") ? "es" : "s"}`;

export function gatewayNote(why: Why): string | undefined {
  switch (why.kind) {
    case "not-running":
      return NO_GATEWAY;
    case "refused":
    case "unproven":
      return oneLine(why.words);
    case "lost":
      return "Gateway disconnected. Reconnecting…";
    case "unreachable":
      return `Can't reach gateway: ${oneLine(why.message)}`;
    case "connecting":
    case "not-linked":
    case "other-version":
      return undefined;
  }
}

export function chatNote(why: Why): string | undefined {
  switch (why.kind) {
    case "not-linked":
      return NO_CHAT_SERVER;
    case "lost":
      return "Chat server disconnected. Reconnecting…";
    case "unreachable":
      return oneLine(why.message);
    case "connecting":
    case "not-running":
    case "refused":
    case "unproven":
    case "other-version":
      return undefined;
  }
}

export function agentNote(
  agent: string,
  why: Why,
  home?: { found: boolean; where: string },
): string | undefined {
  const name = oneLine(agent);
  switch (why.kind) {
    case "not-linked":
      return `${name} is offline. ${howToStartAgent(agent, home)}`;
    case "lost":
      return `Disconnected from ${name}. Reconnecting…`;
    case "unreachable":
      return oneLine(why.message);
    case "connecting":
    case "not-running":
    case "refused":
    case "unproven":
    case "other-version":
      return undefined;
  }
}

const saidAsReason = (said: string): string => withoutPeriod(oneLine(said));

export function refusalNote(agent: string, said: string): string {
  return `Couldn't load sessions for ${oneLine(agent)}: ${saidAsReason(said)}.`;
}

export function newerNote(what: { kind: "self"; self: string } | Exclude<Program, { kind: "gateway" }>, version: string, gateway: string): string | undefined {
  const named = what.kind === "self" ? what.self : what.kind === "chat" ? CHAT : oneLine(what.name);
  return newerThanGateway(named, version, gateway);
}

function because(program: Program, problem: Problem): string {
  const who = program.kind === "chat" ? CHAT : program.kind === "gateway" ? "gateway" : oneLine(program.name);
  if ("said" in problem) return saidAsReason(problem.said);
  switch (problem.down.kind) {
    case "connecting":
      return `connecting to ${who}`;
    case "lost":
      return `${who} disconnected`;
    case "not-linked":
      return `${who} is offline`;
    case "not-running":
      return "gateway is not running";
    case "refused":
    case "unproven":
      return withoutPeriod(oneLine(problem.down.words));
    case "unreachable":
      return withoutPeriod(oneLine(problem.down.message));
    case "other-version":
      return `${who} version mismatch`;
  }
}

const ACTIONS: Record<Extract<Notice, { kind: "action-failed" }>["what"], string> = {
  kill: "kill command",
  drop: "stop waiting",
  cancel: "cancel trigger",
  pause: "pause trigger",
  resume: "resume trigger",
  fire: "run trigger",
  stop: "stop turn",
};

export function noticeText(notice: Notice, agentName: string): string {
  const agent = oneLine(agentName);
  switch (notice.kind) {
    case "not-sent":
      return `Not sent: ${because({ kind: "chat" }, notice.problem)}.`;
    case "not-attached":
      return notice.why === "big"
        ? `Can't attach ${oneLine(notice.name)} (${sizeWords(notice.size)}): limit is ${sizeWords(MAX_ATTACHED_BYTES)} per message.`
        : `Can't attach ${oneLine(notice.name)}: limit is ${MAX_ATTACHMENTS} files per message.`;
    case "files-with-command":
      return "Commands can't include attachments.";
    case "not-fetched": {
      const from: Program = notice.agent === undefined ? { kind: "chat" } : { kind: "agent", name: notice.agent };
      return `Couldn't open ${notice.name === undefined ? "image" : oneLine(notice.name)}: ${because(from, notice.problem)}.`;
    }
    case "no-clipboard":
      return "Couldn't read clipboard.";
    case "not-opened":
      return `Couldn't open thread: ${because({ kind: "chat" }, notice.problem)}.`;
    case "not-joined":
      return `Couldn't join room: ${because({ kind: "chat" }, notice.problem)}.`;
    case "no-command":
      return "Invalid command.";
    case "takes-nothing":
      return `${oneLine(notice.command)} takes no arguments.`;
    case "model-is":
      return modelIs(notice);
    case "model-unstarted":
      return notice.defaultModel === undefined
        ? "No session yet."
        : `No session yet. Default model: ${modelWords(notice.defaultModel)}.`;
    case "model-fixed":
      return `Model: ${harnessModelWords(notice.model)}.`;
    case "effort-is":
      return `Effort: ${effortWords(notice.own, notice.agent, notice.harness)}.`;
    case "invalid-effort":
      return `Invalid effort. Use ${EFFORTS.join(", ")}, or ${DEFAULT_WORD}.`;
    case "not-shown":
      return `Couldn't get ${notice.what}: ${because({ kind: "agent", name: agent }, notice.problem)}.`;
    case "name-an-agent":
      return `Specify an agent, e.g. @agent /${notice.command}${WRITTEN_WITH[notice.command] ?? ""} (or @all).`;
    case "no-member":
      return `${oneLine(notice.written)} isn't in this room.`;
    case "devices-usage":
      return `Usage: ${oneLine(notice.command)} or ${REVOKE}`;
    case "taken-back":
      return `Revoked ${oneLine(notice.device)}.`;
    case "no-device":
      return notice.devices.length === 0
        ? "No devices registered."
        : `No device named ${oneLine(notice.written)}. Devices: ${listed(notice.devices.map(oneLine))}.`;
    case "devices-alike":
      return `Multiple devices named ${oneLine(notice.written)}. Use the device ID from /devices.`;
    case "not-taken-back":
      return `Couldn't revoke device: ${because({ kind: "gateway" }, notice.problem)}.`;
    case "thread-name":
      return notice.name === null
        ? `Untitled thread. Use /${RENAME} <name> to name it.`
        : `Thread name: "${oneLine(notice.name)}". Use /${RENAME} <name> to change it.`;
    case "archived-already":
      return `Thread is already archived. Use /${UNARCHIVE} to restore it.`;
    case "not-archived":
      return "Thread isn't archived.";
    case "pinned-already":
      return `Thread is already pinned. Use /${UNPIN} to unpin it.`;
    case "not-pinned":
      return "Thread isn't pinned.";
    case "muted-already":
      return `Thread is already muted. Use /${UNMUTE} to unmute it.`;
    case "not-muted":
      return "Thread isn't muted.";
    case "no-pin-left":
      return `${roomLabel(notice.room)} has no pinned thread now. Agents that post to ${roomLabel(notice.room)} without naming a thread must pick one.`;
    case "not-changed":
      return `Couldn't ${CHANGES[notice.change]}: ${because({ kind: "chat" }, notice.problem)}.`;
    case "nothing-to-update":
      return notice.gateway === undefined
        ? "Not connected to gateway."
        : `Already up to date (${SHRIMPY_VERSION}; gateway is ${oneLine(notice.gateway)}).`;
    case "stop-still-going": {
      const left = [
        notice.processes > 0 ? `${countOf(notice.processes, "background command")} (/kill)` : undefined,
        notice.waitingOn.length > 0 ? `${waitingOnLine(notice.waitingOn, true)} (/drop)` : undefined,
        notice.triggers > 0 ? countOf(notice.triggers, "trigger") : undefined,
      ].filter((part): part is string => part !== undefined);
      const lead = notice.hadTurn ? "Turn stopped." : "No active turn.";
      return `${lead} Still active: ${listed(left)}.`;
    }
    case "no-processes":
      return "No background commands running.";
    case "many-processes":
      return `Multiple background commands: ${listed(notice.ids.map(oneLine))}. Use /kill <id>.`;
    case "no-watches":
      return "Not waiting on any agents.";
    case "many-watches":
      return `Waiting on multiple agents: ${listed(notice.agents.map(oneLine))}. Use /drop <agent>.`;
    case "no-triggers": {
      const kind = notice.action === "cancel" ? "pending one-time" : notice.action === "pause" ? "active" : "paused";
      return `No ${kind} triggers in this thread.`;
    }
    case "many-triggers":
      return `Multiple triggers: ${listed(notice.names.map(oneLine))}. Use /${notice.action} ${notice.action === "cancel" ? "<id>" : "<name>"}.`;
    case "action-failed":
      return `Couldn't ${ACTIONS[notice.what]}: ${because({ kind: "agent", name: notice.agent }, notice.problem)}.`;
  }
}

/** Example argument suffix shown in room mention hints for agent commands. */
const WRITTEN_WITH: Partial<Record<AgentCommand, string>> = { model: " provider/id", effort: " high" };

const CHANGES: Record<Extract<Notice, { kind: "not-changed" }>["change"], string> = {
  rename: "rename thread",
  archive: "archive thread",
  unarchive: "unarchive thread",
  pin: "pin thread",
  unpin: "unpin thread",
  mute: "mute thread",
  unmute: "unmute thread",
};

function modelIs(notice: Extract<Notice, { kind: "model-is" }>): string {
  if (notice.model === null) return `No model set. Use /${MODEL} <provider/id> to choose one.`;
  const used = modelWords(notice.model);
  if (!notice.own) return `Model: ${used} (default).`;
  const home = notice.defaultModel === undefined ? "" : ` (default: ${modelWords(notice.defaultModel)})`;
  return `Model: ${used}${home}. Use /${MODEL} ${DEFAULT_WORD} to reset.`;
}

export function farewellLine(agentName: string, threadId: string): string {
  const agent = oneLine(agentName);
  const thread = oneLine(threadId);
  return `${agent} is still working in ${thread}. Stop it with /${STOP} in the thread or: shrimpy sessions stop ${thread} --agent ${agent}`;
}

/** Command line shown in the terminal on a read-only thread while an agent is working in it. */
export function stopReadOnlyCommand(threadId: string, agentName: string): string {
  return `Stop with: shrimpy sessions stop ${shellWord(oneLine(threadId))} --agent ${shellWord(oneLine(agentName))}`;
}

export const THREAD_EMPTY = "No messages yet.";
export const DELETED = "Message deleted.";
export const editedAt = (when: string): string => `edited ${when}`;
export const reactedBy = (names: string[]): string => names.join(", ");
export const reactionsLine = (reactions: readonly { emoji: string; by: string }[]): string => reactions.map(({ emoji, by }) => `${emoji} ${by}`).join("  ");
export const FIRED = "fired";
export const NEW_SINCE = "new";
export const NEW_SINCE_SHORT = "new";

export type AgentTab = "chat" | "observe" | "files";
export const AGENT_TABS: readonly AgentTab[] = ["chat", "observe", "files"];
export const archivedRow = (count: number): string => `${ARCHIVED} · ${String(count)}`;

export const LABELS = {
  agents: "agents",
  all: "all",
  rooms: "rooms",
  recent: "recent",
  search: "search",
  pinned: PINNED,
  threads: "threads",
  processes: "processes",
  triggers: "triggers",
  home: "home",
} as const;

export const PICK_LIST = "Select an agent or room.";
export const PICK_THREAD = "Select a thread.";
export const pickOrStart = (key: string): string => `${withoutPeriod(PICK_THREAD)}, or press ${key} to start one.`;
export const thenStart = (said: string, key: string): string => `${said} Press ${key} to start one.`;
export const notRunning = (agent: string): string => `${oneLine(agent)} is offline.`;
export const nothingElse = (agent: string): string => `No other activity for ${oneLine(agent)}.`;

/** Count of additional items of a kind in the thread dock. */
export const moreCount = (count: number): string => `${String(count)} more`;
/** Count of additional items listed in `/status` (terminal dock). */
export const moreListed = (count: number): string => `${moreCount(count)} in /status`;
/** Heading for multiple background commands when expanded on web. */
export const backgroundCommandsCount = (count: number): string => countOf(count, "background command");

export function lighthouseWords(connected: boolean, working: number, fresh: number): string {
  if (!connected) return "Not connected";
  const said = [working > 0 ? `${countOf(working, "agent")} working` : "", fresh > 0 ? `${String(fresh)} new` : ""].filter((part) => part !== "");
  return said.length === 0 ? "Nothing working or new" : said.join(" · ");
}

export function windowTitle(working: number, fresh: number): string {
  return ["🦐 shrimpy", working > 0 ? `${String(working)} working` : "", fresh > 0 ? `${String(fresh)} new` : ""]
    .filter((part) => part !== "")
    .join(" · ");
}

export const watchingWords = (where: string): string => `watching ${oneLine(where)}`;
export const sessionTitle = (who: string, watching: string): string => `${oneLine(who)} · ${watching}`;
export const SESSION_EMPTY = "No session activity yet.";
export const SHOWN = "shown";

/** What a model that takes no pictures was shown in place of one, as Pi words it. */
export const PICTURE_OMITTED = "(image omitted: model does not support images)";
export const behindThread = (place: string, title: string): string => `${place} · ${oneLine(title)}`;
export const NOT_RUNNING = "offline";
export const TURNED_AWAY = "version mismatch";

export function sessionFoot(status: SessionStatus, busy: boolean, effort: Effort | null, harness: boolean): string {
  const waiting = status.queued.length > 0 ? queuedCount(status.queued.length) : undefined;
  const doing = busy ? activityWords(status.activity) : activityWords({ kind: "idle" });
  return [doing, waiting, shownModel(status.model, harness), effort === null ? undefined : effortTag(effort), usageWords(status.usage)]
    .filter((part) => part !== undefined)
    .join(" · ");
}

export const threadCalled = (title: string | undefined): string => (title === undefined ? "new thread" : oneLine(title));
export const threadTitle = (who: string, called: string): string => `${oneLine(who)} · ${called}`;
export const newThreadHint = (agent: string): string => `New thread with ${oneLine(agent)}.`;
export const newRoomThreadHint = (room: string): string => `New thread in ${roomLabel(room)}.`;

export const READ_ONLY_TAG = "read-only";
export const MUTED = "muted";
export const ADMIN_TAG = "admin";

export function readOnlyDetail(room: Pick<Channel, "members">): string {
  return [READ_ONLY_TAG, membersLine(room.members)].filter((part) => part !== "").join(" · ");
}

export const membersLine = (members: Channel["members"]): string => memberNames(members).join(", ");

export function readOnlyLine(channel: Pick<Channel, "kind" | "name" | "members">, me: string | undefined): string {
  if (channel.kind === "dm") return `Read-only (${channelLabel(channel)}).`;
  return `Read-only. Join with ${addToRoom(channel.name, me)}.`;
}

export const earlierMessages = (count: number, threadId: string): string =>
  `${countOf(count, "earlier message")} hidden. Run shrimpy read ${oneLine(threadId)} to view all.`;
export const earlierItems = (address: string, agent: string): string =>
  `Earlier items hidden. Run shrimpy sessions read ${shellWord(oneLine(address))} --agent ${shellWord(oneLine(agent))} to view all.`;

/** Whom an agent or thread is waiting on: by name, or as a count where a row has no room for the names. */
export function waitingOnLine(names: readonly string[], full: boolean): string {
  const clean = names.map(oneLine);
  if (clean.length === 0) return "";
  return full || clean.length === 1 ? `waiting on ${listed(clean)}` : `waiting on ${countOf(clean.length, "agent")}`;
}

function whereWords(sessions: SessionSummary[], me: string | undefined): string {
  const [only] = sessions;
  if (only === undefined || sessions.length > 1) return `${String(sessions.length)} sessions`;
  return only.place === null ? "another session" : placeLabel(only.place, me);
}

export function agentDetail(sessions: number, elsewhere: SessionSummary[], me: string | undefined): string {
  if (sessions === 0) return "idle";
  if (elsewhere.length === 0) return "working";
  return `working · ${sessions === 1 ? whereWords(elsewhere, me) : `${String(sessions)} sessions`}`;
}

const QUEUED_CHARACTERS = 200;

const TAKEN: Record<QueuedInput["when"], string | undefined> = { next_step: "next step", next_turn: "next turn", other: undefined };

/** An input queued for an agent: when the agent takes it, where that is known, and what it is. */
export interface QueuedRow {
  when: string | undefined;
  what: string;
}

export const queuedRow = (input: QueuedInput, agentName: (id: string) => string): QueuedRow => ({
  when: TAKEN[input.when],
  what: shortLine(waitingWords(input, agentName), QUEUED_CHARACTERS),
});
/** The only queued input, on a line of its own. */
export const queuedLine = ({ when, what }: QueuedRow): string => `queued${when === undefined ? "" : ` for ${when}`}: ${what}`;
export const queuedCount = (count: number): string => `${String(count)} queued`;

function waitingWords({ text, source }: QueuedInput, agentName: (id: string) => string): string {
  switch (source?.kind) {
    case "trigger":
      return `${triggerLabel(source.name)} ${FIRED}`;
    case "process":
      return `$ ${oneLine(source.command)}`;
    case "answer":
      return `${oneLine(agentName(source.from))} ${answerWakeWords(source.status)}`;
    default:
      return text;
  }
}

export function workingLine(names: string[], activity: SessionActivity | undefined, inThread: boolean, counted = false): string {
  const each = names.map(oneLine);
  const who = counted ? `${String(names.length)} agents` : each.length > 3 ? upTo(each, 2).join(", ") : listed(each);
  const verb = names.length > 1 ? "are" : "is";
  const doing = activity === undefined || activity.kind === "idle" || activity.kind === "working" ? undefined : activityWords(activity);
  return `${who} ${verb} working${doing === undefined ? "" : ` · ${doing}`}${inThread ? ` · /${STOP} to stop` : ""}`;
}

export interface SaidPart {
  text: string;
  command: boolean;
}

const THREAD_COMMANDS = [...new Set([...commandNames("dm"), ...commandNames("room")])];
const CLI_SUBCOMMANDS = "agent|chat|gateway|invite|join|login|logout|read|rooms|sessions|up|update";
const SHRIMPY_ARG = `(?:"[^"]*"|'[^']*'|\\<[^\\>]+\\>|(?!(?:and|or|to|where|on|from|in|for|then|here)\\b)(?:[^\\s.,;:()]|[.,;:](?=[^\\s.,;:()]))+)`;
const COMMAND = new RegExp(
  `(?<=^|[\\s(:])shrimpy\\s+(?:${CLI_SUBCOMMANDS})(?:\\s+${SHRIMPY_ARG})*|(?<=^|[\\s(])(?:${THREAD_COMMANDS.join("|")})(?=$|[\\s.,:;)])`,
  "g",
);

export function commandParts(sentence: string): SaidPart[] {
  const parts: SaidPart[] = [];
  let at = 0;
  for (const found of sentence.matchAll(COMMAND)) {
    if (found.index > at) parts.push({ text: sentence.slice(at, found.index), command: false });
    parts.push({ text: found[0], command: true });
    at = found.index + found[0].length;
  }
  if (at < sentence.length) parts.push({ text: sentence.slice(at), command: false });
  return parts;
}

export const CLIENT_COMMAND_LINES = {
  archive: { dm: "Archive thread", room: "Archive thread" },
  cancel: { dm: "Cancel a one-time trigger", room: "Cancel a one-time trigger" },
  devices: { dm: "List or revoke devices", room: "List or revoke devices" },
  drop: { dm: "Stop waiting on an agent", room: "Stop waiting on an agent" },
  kill: { dm: "Kill a background command", room: "Kill a background command" },
  mute: { dm: "Mute thread", room: "Mute thread" },
  pause: { dm: "Pause a trigger", room: "Pause a trigger" },
  pin: { dm: "Pin thread", room: "Pin thread" },
  rename: { dm: `Rename thread: /${RENAME} <name>`, room: `Rename thread: /${RENAME} <name>` },
  resume: { dm: "Resume a trigger", room: "Resume a trigger" },
  search: { dm: "Search agents and messages: /search <words>", room: "Search agents and messages: /search <words>" },
  status: {
    dm: "Show status, model, and usage",
    room: "Show agent status and activity",
  },
  unarchive: { dm: "Unarchive thread", room: "Unarchive thread" },
  unmute: { dm: "Unmute thread", room: "Unmute thread" },
  unpin: { dm: "Unpin thread", room: "Unpin thread" },
  update: { dm: "Update Shrimpy on this machine", room: "Update Shrimpy on this machine" },
} as const satisfies Record<ClientCommand, { dm: string; room: string }>;

export const defaultModelLine = (agent: string, model: ModelId): string => `${oneLine(agent)}'s default (${modelWords(model)})`;

/** Command description for `/model` in a DM with an external-harness agent whose model is fixed. */
export const SHOW_MODEL = "Show model";

const chosenFor = (defaultModel: ModelId | undefined): string =>
  defaultModel === undefined ? " (thread override)" : ` (default: ${modelWords(defaultModel)})`;

export const statusHeader = (at: number, what: "status" | "devices" = "status"): string => `${what} · only visible to you · ${localTime(at)}`;

const howMany = (count: number): string => (count === 0 ? "none" : String(count));

export function agentStatusRows(status: AgentStatus, at: number): string[] {
  const name = oneLine(status.name);
  const rows = [
    status.running
      ? `${name} · online${status.version !== undefined && status.version !== "" ? ` · Shrimpy ${oneLine(status.version)}` : ""}`
      : `${name} · ${NOT_RUNNING}`,
  ];
  if (status.doing !== undefined) rows.push(`Status: ${activityWords(status.doing)}`);
  if (!status.reached) {
    if (status.running) rows.push(`Disconnected from ${name}; session details unavailable.`);
    return rows;
  }
  if (status.session !== undefined) {
    const { queued, model, own, defaultModel, effort, usage } = status.session;
    rows.push(
      `Queued: ${howMany(queued)}`,
      `Model: ${shownModel(model, status.harness) ?? "none"}${own ? chosenFor(defaultModel) : ""}`,
      ...(effort === null ? [] : [`Effort: ${effort}`]),
      `Usage: ${usageWords(usage)}`,
    );
  } else if (status.doing !== undefined) {
    rows.push("No session in this thread yet.");
  }
  const failure = status.session?.failure ?? null;
  if (failure !== null) rows.push(`Last turn: ${oneLine(failureWords(failure.reason, failure.detail))}`);
  for (const proc of status.processes) {
    rows.push(`Background (${elapsedOf(proc.startedAt, at)}): $ ${oneLine(proc.command)} (${oneLine(proc.id)})`);
  }
  for (const { watch, running } of status.watches) {
    const down = running ? "" : ` (${NOT_RUNNING})`;
    rows.push(`Waiting on ${oneLine(watch.onAgentName)} since ${localTime(watch.startedAt)}${down}`);
  }
  for (const trigger of status.session?.onceTriggers ?? []) {
    rows.push(`Once at ${localTime(trigger.due)}: ${onceTriggerPrompt(trigger)}`);
  }
  for (const trigger of status.standingTriggers) {
    const next = trigger.next === null ? "paused" : `next ${localTime(trigger.next)}`;
    rows.push(`Trigger ${oneLine(trigger.name)} (${describeSchedule(trigger.schedule)}, ${next})`);
  }
  if (status.othersWorking !== undefined) rows.push(`Other active sessions: ${howMany(status.othersWorking)}`);
  return rows;
}

export function devicesRows(status: DevicesStatus): string[] {
  if (status.devices.length === 0) {
    return ["No devices. Run shrimpy invite to add one."];
  }
  return [
    ...status.devices.map((device) => (device.label === null ? oneLine(device.id) : `${oneLine(device.label)} · ${oneLine(device.id)}`)),
    `Revoke a device with ${REVOKE}.`,
  ];
}

export function roomStatusRows(status: RoomStatus, at: number): string[] {
  const rows =
    status.agents.length === 0
      ? ["No agents in this room."]
      : status.agents.map((agent) => `${oneLine(agent.name)} · ${!agent.running ? NOT_RUNNING : agent.working ? "working" : "idle"}`);
  for (const { agent, process } of status.processes) {
    rows.push(`${oneLine(agent)} · background (${elapsedOf(process.startedAt, at)}): $ ${oneLine(process.command)} (${oneLine(process.id)})`);
  }
  for (const { agent, watch, running } of status.watches) {
    const down = running ? "" : ` (${NOT_RUNNING})`;
    rows.push(`${oneLine(agent)} · waiting on ${oneLine(watch.onAgentName)} since ${localTime(watch.startedAt)}${down}`);
  }
  for (const { agent, trigger } of status.onceTriggers) {
    rows.push(`${oneLine(agent)} · once at ${localTime(trigger.due)}: ${onceTriggerPrompt(trigger)}`);
  }
  for (const { agent, trigger } of status.standingTriggers) {
    const next = trigger.next === null ? "paused" : `next ${localTime(trigger.next)}`;
    rows.push(`${oneLine(agent)} · trigger ${oneLine(trigger.name)} (${describeSchedule(trigger.schedule)}, ${next})`);
  }
  return rows;
}

export const OUT_OF_DATE = "out of date";
export const OUT_OF_DATE_MARK = `(${OUT_OF_DATE})`;
export const toolCallsShown = (full: boolean): string => `tool calls: ${full ? "full" : "brief"}`;
export const thinkingShown = (full: boolean): string => `thinking: ${full ? "full" : "brief"}`;
export const THINKING = "thinking";
export const hiddenSteps = (count: number): string => `${countOf(count, "earlier step")} hidden`;
export const hiddenLines = (count: number): string => countOf(count, "earlier line");
export const hiddenCharacters = (count: number): string => `${countOf(count, "earlier character")} hidden`;
export const moreCharacters = (count: number): string => `${countOf(count, "more character")} hidden`;

export function answerNote(ended: AnswerEnding | undefined): string | undefined {
  const words = endingWords(ended);
  return words === undefined ? undefined : `reply ${words}`;
}

export interface InFull {
  toolCalls: boolean;
  thinking: boolean;
}

export const nextTry = (seconds: number): string => `retrying in ${String(seconds)}s`;
export const writeTo = (who: string): string => `Message ${oneLine(who)}`;
export const EMPTY = "(empty)";
export const EMPTY_FOLDER = "empty";

export const homeNote = (agent: string, problem: Problem): string =>
  `Couldn't read ${oneLine(agent)}'s files: ${because({ kind: "agent", name: agent }, problem)}.`;

export const processOutputNote = (agent: string, problem: Problem): string =>
  `Couldn't read output: ${because({ kind: "agent", name: agent }, problem)}.`;

export const NO_TRIGGERS = "No triggers.";

export const findInHome = (agent: string): string =>
  `Find in ${oneLine(agent)}'s home`;
export const nothingInHome = (agent: string, query: string): string =>
  `Nothing in ${oneLine(agent)}'s home matches "${oneLine(query.trim())}".`;
export function folderSub(folders: number, files: number): string {
  const parts = [folders > 0 ? countOf(folders, "folder") : "", files > 0 ? countOf(files, "file") : ""].filter((part) => part !== "");
  return parts.length === 0 ? EMPTY_FOLDER : parts.join(" · ");
}
export const fileCount = (count: number): string => countOf(count, "file");
/** What the head of the page of `context/` says: how many files the agent reads, their size together if it is known, and how many it skips. */
export const contextSub = (files: number, size: string | undefined, skipped: number): string =>
  [fileCount(files), ...(files === 0 || size === undefined ? [] : [size]), ...(skipped === 0 ? [] : [`${String(skipped)} skipped`])].join(" · ");
export const skippedFiles = (count: number): string => `skipped · ${String(count)}`;
export const inFolder = (path: string): string =>
  `in ${oneLine(path.replace(/\/$/, "").split("/").at(-1) ?? path)}/`;
export const foundFiles = (count: number): string => `files · ${String(count)}`;
export const foundLines = (count: number): string => `lines · ${String(count)}`;
export const LINKED_FROM = "linked from";
export const SOURCE = "source";
export const HOME_ORDERS = ["tree", "changed"] as const;
export const FOLDER_ORDERS = ["name", "changed"] as const;

export const SEARCH_HINT = "Search agents by name, and messages in every thread. Every word must match; quotes keep a phrase together.";
export const SEARCHING = "Searching…";
export const AROUND_HIT = "Showing messages around the result.";
export const LATEST_MESSAGES = "Show latest";
export const SEARCH_PLACEHOLDER = "Search agents and messages";
export const notSearched = (problem: Problem): string => `Couldn't search: ${because({ kind: "chat" }, problem)}.`;
/** The line above the agents a search found. */
export const agentsTally = (count: number): string => countOf(count, "agent");
/** The line above the messages a search found, or what it says when it found none, with how many agents it found. A search with as many hits as chat returns can have more matches, so its count isn't given as the total. */
export function searchTally(count: number, agents: number, terms: readonly string[]): string {
  if (count >= MAX_SEARCH_LIMIT) return `Newest ${countOf(count, "message")}`;
  if (count > 0) return `${countOf(count, "message")} · newest first`;
  return `No ${agents > 0 ? "messages" : "agents or messages"} match ${listed(terms.map((term) => `"${oneLine(term)}"`))}.`;
}

export const FACTS = {
  state: "state",
  admin: "admin",
  machine: "machine",
  model: "model",
  version: "version",
  home: "home",
  harness: "harness",
  permissions: "permissions",
  cwd: "cwd",
} as const;
export const TURNED_AWAY_FOR_RELEASE = "version mismatch";
export const workingAt = (places: readonly string[]): string => (places.length === 0 ? "working" : `working · ${listed(places.map(oneLine))}`);
export const yesNo = (yes: boolean): string => (yes ? "yes" : "no");

export const machineLine = (machine: Machine, gateways: boolean, lastLinked: string | undefined): string =>
  [oneLine(machine.system), oneLine(machine.account), gateways ? "gateway host" : undefined, lastLinked === undefined ? undefined : `last seen ${lastLinked}`]
    .filter((part) => part !== undefined)
    .join(" · ");

export function notLinkedNote(agent: string, host: string | undefined, start: string): string {
  const name = oneLine(agent);
  return host === undefined ? `${name} is offline. ${start}` : `${name} is offline. Start it on ${oneLine(host)}.`;
}

export function triggerWhen(trigger: Pick<TriggerSummary, "next" | "last" | "lastCheck">, now: number): string {
  const next = trigger.next === null ? "off" : `next ${whenOf(trigger.next, now)}`;
  const last =
    trigger.last !== null ? `last: ${lastWords(trigger.last, whenOf(trigger.last.firedAt, now))}` : trigger.lastCheck === null ? "not run yet" : "no runs yet";
  return `${next} · ${last}`;
}

const PLATFORMS = ["iPhone", "iPad", "Android", "Mac", "Windows", "Linux"];

export function browserLabel(userAgent: string): string {
  const platform = PLATFORMS.find((name) => userAgent.includes(name));
  return platform === undefined ? "Web" : `Web (${platform})`;
}

export const unreadableJoin = (status: number): string => `Sign-in failed (HTTP ${String(status)}).`;

export const SOMETHING_NEW = "New message in Shrimpy";

export const notificationTitle = (from: string, room: string | null): string =>
  room === null ? oneLine(from) : `${oneLine(from)} in ${roomLabel(room)}`;
