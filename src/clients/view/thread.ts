import { activityWords, describeSchedule, onceTriggerPrompt, YOUR_DM } from "../../contracts/agent/index.ts";
import {
  agentCommandIn,
  answerWakeWords,
  ARCHIVED,
  type Member,
  mentionsOf,
  namer,
  processWakeWords,
  receiptWords,
  type ThreadItem,
  titleOf,
  triggerLabel,
  type WakeEntry,
} from "../../contracts/chat/index.ts";
import { oneLine, plain } from "../../lib/plain/index.ts";
import {
  agentNameOf,
  agentOfList,
  agentRuns,
  harnessOf,
  type Model,
  mutedIn,
  onceTriggersIn,
  openThreadOf,
  processesIn,
  processOutputKey,
  sessionBusy,
  sidesOf,
  standingOf,
  standingTriggersIn,
  type Status,
  threadFlagsIn,
  threadReferenceLabel,
  waitsOnThread,
  watchesIn,
} from "../state/index.ts";
import { type CommandLine, commandLines } from "./commands.ts";
import { termsOf } from "./found.ts";
import { type FileRow, splitFiles } from "./files.ts";
import { BRIEF, type LevelOptions, lookingAt, OUTPUT_LINES } from "./level.ts";
import { type Look, lookOf } from "./look.ts";
import { type MentionLine, mentionLines } from "./mentions.ts";
import { notesOf } from "./notes.ts";
import { elapsedOf, whenOf } from "./time.ts";
import { type OutputShown, outputShown, type Shown, type Work, workOf } from "./work.ts";
import {
  agentStatusRows,
  AROUND_HIT,
  DELETED,
  devicesRows,
  earlierMessages,
  editedAt,
  effortTag,
  type InFull,
  membersLine,
  MUTED,
  newRoomThreadHint,
  newThreadHint,
  type QueuedRow,
  queuedRow,
  reactedBy,
  READ_ONLY_TAG,
  readOnlyLine,
  roomStatusRows,
  shownModel,
  statusHeader,
  stopReadOnlyCommand,
  THREAD_EMPTY,
  threadCalled,
  threadTitle,
  workingLine,
} from "./words.ts";

/** Structured details of a wake line left in a thread. */
export type WakeRow =
  | { kind: "trigger"; name: string | null; label: string; brought: string }
  | { kind: "process"; command: string; how: string; failed: boolean; brought: string }
  | {
      kind: "answer";
      /** Member ID of the agent that waited (whose list opens the watched DM thread). */
      agent: string;
      fromId: string;
      fromName: string;
      fromLook: Look;
      how: string;
      stopped: boolean;
      threadId: string;
      title: string;
    };

/** One chat message of a thread, as it now stands. */
export interface ChatMessageRow {
  kind: "message";
  id: string;
  who: string;
  agent: boolean;
  member: string;
  look: Look | undefined;
  when: string;
  edited: string | undefined;
  deleted: boolean;
  text: string;
  command: boolean;
  mentions: Mention[];
  reactions: { emoji: string; by: string }[];
  receipts: { words: string; failed: boolean }[];
  firstNew: boolean;
  hit: boolean;
  /** The pictures that came with it, which a client shows, in the order they were sent. */
  pictures: FileRow[];
  /** The other files that came with it, each its name and size. */
  files: FileRow[];
}

/** One wake line of a thread. */
export interface WakeMessageRow {
  kind: "wake";
  id: string;
  wake: WakeRow;
  when: string;
  receipts: { words: string; failed: boolean }[];
  firstNew: boolean;
}

/** One message of a thread, as it now stands, or a wake line. */
export type MessageRow = ChatMessageRow | WakeMessageRow;

export interface Mention {
  name: string;
  look: Look;
}

export type TextPart = string | { mention: string; look: Look };

export function withMentions(text: string, mentions: readonly Mention[]): TextPart[] {
  const found = mentions
    .flatMap(({ name, look }) => mentionsOf(text, name).map((span) => ({ ...span, look })))
    .sort((a, b) => a.start - b.start || b.end - a.end);
  const parts: TextPart[] = [];
  let at = 0;
  for (const { start, end, look } of found) {
    if (start < at) continue;
    if (start > at) parts.push(text.slice(at, start));
    parts.push({ mention: text.slice(start, end), look });
    at = end;
  }
  if (at < text.length) parts.push(text.slice(at));
  return parts;
}

export interface StatusBlock {
  header: string;
  rows: string[];
}

export interface AgentWork {
  agent: string;
  name: string;
  look: Look;
  work: Work;
  doing: string;
  stale: boolean;
}

/** A background `bash` command running in the open thread. */
export interface StillProcess {
  id: string;
  agent: string;
  agentName: string;
  command: string;
  since: string;
  started: string;
  output: OutputShown | undefined;
}

/** An open watch started from the open thread. */
export interface StillWatch {
  id: string;
  byAgent: string;
  byName: string;
  onAgent: string;
  onName: string;
  onLook: Look;
  onRunning: boolean;
  toThread: string;
  since: string;
}

/** A trigger targeting the open thread: one-shot (`once`) or standing (`standing`). */
export interface StillTrigger {
  kind: "once" | "standing";
  /** One-shot ID (`once_...`) or standing trigger name. */
  id: string;
  agent: string;
  agentName: string;
  agentLook: Look;
  when: string;
  say: string;
  on: boolean;
}

/** An agent waiting on THIS thread from another thread. */
export interface ReverseWatch {
  byAgent: string;
  byName: string;
  byLook: Look;
  fromThread: string;
  fromLabel: string;
}

/** Everything still going in a thread between turns. */
export interface ThreadStill {
  manyAgents: boolean;
  processes: StillProcess[];
  watches: StillWatch[];
  triggers: StillTrigger[];
  waitedBy: ReverseWatch[];
}

/** The third level: the open thread. */
export interface ThreadLevel {
  title: string;
  who: string;
  called: string;
  name: string;
  archived: boolean;
  pinned: boolean;
  muted: boolean;
  tags: string[];
  nameable: boolean;
  look: Look | undefined;
  sub: string[];
  lead: string | undefined;
  messages: MessageRow[];
  working: string | undefined;
  workingCounted: string | undefined;
  /** Agents currently running a turn in this thread. */
  workingAgents: { id: string; name: string }[];
  /** Shell command to stop a turn on a read-only thread (for the terminal). */
  stopCommand: string | undefined;
  from: string | undefined;
  works: AgentWork[];
  /** Everything still going in this thread: background commands, open watches, triggers, and reverse watches. */
  still: ThreadStill;
  /** What is queued for the thread's agents. */
  queued: QueuedRow[];
  commands: CommandLine[];
  /** The agents that `@` offers in what the person writes here: a room's, and none in a DM. */
  mentionable: MentionLine[];
  readOnly: string | undefined;
  joinable: boolean;
  status: StatusBlock | undefined;
  writable: boolean;
  turnable: boolean;
  notes: string[];
  found: string[];
  around: boolean;
}

export interface ThreadOptions extends LevelOptions {
  inFull?: InFull;
  outputLines?: number;
}

export function threadLevel(model: Model, options: ThreadOptions): ThreadLevel | undefined {
  const { item } = model.open;
  if (item === undefined) return undefined;
  const { now } = options;
  const { place, thread: threadId } = item;
  const here = lookingAt(model, place);
  const live = threadId !== undefined && model.thread?.thread.id === threadId ? model.thread : undefined;
  const thread = openThreadOf(model);
  const known = namer([...(model.thread?.messages ?? []).map((message) => message.author), ...(here.channel?.members ?? [])]);
  const names = (memberId: string): string => oneLine(known(memberId));
  const from = agentOfList(model.open);
  const dm = place.kind === "agent";
  const reading = place.kind === "read-only";
  const who = here.label;

  const members = here.channel?.members ?? [];
  const firstNew = live?.firstNew;
  const hit = item.at?.message;
  const messages = (live?.messages ?? []).map((message) => messageRow(message, { model, names, members, firstNew, hit }, now));
  const busy = (agent: string): boolean => {
    const view = model.behind[agent];
    return view !== undefined && view.reached && sessionBusy(view.status);
  };
  const nameOf = (agent: string): string => (known(agent) === agent ? oneLine(agentNameOf(model, agent)) : names(agent));
  const workers = [...new Set([...(thread?.working.map((mark) => mark.memberId) ?? []), ...Object.keys(model.behind).filter(busy)])]
    .map((agent) => ({ id: agent, name: nameOf(agent) }))
    .sort((a, b) => Number(b.id === from) - Number(a.id === from) || a.name.localeCompare(b.name));
  const [only] = workers;
  const activity = only !== undefined && workers.length === 1 && busy(only.id) ? model.behind[only.id]?.status.activity : undefined;
  const workerNames = workers.map((each) => each.name);
  const working = workers.length === 0 ? undefined : workingLine(workerNames, activity, !reading);
  const workingCounted = workers.length < 2 ? undefined : workingLine(workerNames, activity, !reading, true);
  const dmSession = dm ? model.behind[place.id] : undefined;

  let lead: string | undefined;
  if (threadId === undefined) lead = reading ? undefined : dm ? newThreadHint(who) : newRoomThreadHint(here.name);
  else if (live?.around === true) lead = AROUND_HIT;
  else if (live !== undefined && live.earlier > 0) lead = earlierMessages(live.earlier, threadId);
  else if (live !== undefined && messages.length === 0) lead = THREAD_EMPTY;

  const onHarness = dm && harnessOf(model, place.id) !== null;
  let sub: string[] = [];
  if (dm) {
    const own = dmSession?.status.ownModel === true ? shownModel(dmSession.status.model, onHarness) : undefined;
    const effort = dmSession?.effort ?? null;
    sub = [YOUR_DM, ...(own === undefined ? [] : [own]), ...(effort === null ? [] : [effortTag(effort)])];
  } else if (here.channel?.kind === "dm") sub = [READ_ONLY_TAG];
  else if (here.channel !== undefined) sub = [membersLine(here.channel.members)];

  const still = stillOf(model, threadId, members, dm, now);
  const called = threadCalled(thread === undefined ? threadId : titleOf(thread));
  const archived = thread?.archived === true;
  const muted = threadId !== undefined && mutedIn(model, threadId);
  const stopCommand = reading && threadId !== undefined && only !== undefined ? stopReadOnlyCommand(threadId, only.name) : undefined;
  return {
    title: threadTitle(who, called),
    who,
    called,
    name: oneLine(thread?.name ?? ""),
    archived,
    pinned: thread !== undefined && thread.pinned !== null,
    muted,
    tags: [muted ? MUTED : undefined, archived ? ARCHIVED : undefined].filter((tag) => tag !== undefined),
    nameable: !reading && thread !== undefined && model.chat.state === "up",
    look: dm ? lookOf(model, place.id) : undefined,
    sub,
    lead,
    messages,
    working,
    workingCounted,
    workingAgents: workers,
    stopCommand,
    from,
    works: worksOf(model, from, { inFull: options.inFull ?? BRIEF, outputLines: options.outputLines ?? OUTPUT_LINES, now: options.now }),
    still,
    queued: queuedOf(model),
    commands: reading ? [] : commandLines(dm ? "dm" : "room", standingOf(model), options.updates, threadFlagsIn(model, threadId), onHarness),
    mentionable: place.kind === "room" ? mentionLines(model, members) : [],
    readOnly: reading && here.channel !== undefined ? readOnlyLine(here.channel, model.me?.name) : undefined,
    joinable: reading && here.channel?.kind === "room",
    status: model.status === undefined ? undefined : statusBlock(model.status),
    writable: !reading,
    turnable: sidesOf(model).length > 0,
    notes: notesOf(model, { agent: from, watching: false, looking: "work", refused: undefined, notice: true }, options.self),
    found: hit === undefined || model.search === undefined ? [] : termsOf(model.search.query),
    around: live?.around === true,
  };
}

function stillOf(
  model: Model,
  threadId: string | undefined,
  members: readonly Member[],
  dm: boolean,
  now: number,
): ThreadStill {
  const manyAgents = !dm && members.filter((member) => member.kind === "agent").length > 1;
  if (threadId === undefined || model.chat.state === "down") {
    return { manyAgents, processes: [], watches: [], triggers: [], waitedBy: [] };
  }
  const processes: StillProcess[] = processesIn(model, threadId).map(({ agent, process }) => {
    const agentName = oneLine(agentNameOf(model, agent));
    return {
      id: oneLine(process.id),
      agent,
      agentName,
      command: oneLine(process.command),
      since: elapsedOf(process.startedAt, now),
      started: whenOf(process.startedAt, now),
      output: outputShown(model.processOutputs[processOutputKey(agent, process.id)], agentName),
    };
  });
  const watches: StillWatch[] = watchesIn(model, threadId).map(({ agent, watch }) => ({
    id: watch.id,
    byAgent: agent,
    byName: oneLine(agentNameOf(model, agent)),
    onAgent: watch.onAgent,
    onName: oneLine(watch.onAgentName),
    onLook: lookOf(model, watch.onAgent),
    onRunning: agentRuns(model, watch.onAgent),
    toThread: watch.toThread,
    since: elapsedOf(watch.startedAt, now),
  }));
  const onces: StillTrigger[] = onceTriggersIn(model, threadId).map(({ agent, trigger }) => ({
    kind: "once",
    id: trigger.id,
    agent,
    agentName: oneLine(agentNameOf(model, agent)),
    agentLook: lookOf(model, agent),
    when: whenOf(trigger.due, now),
    say: oneLine(onceTriggerPrompt(trigger)),
    on: true,
  }));
  const standing: StillTrigger[] = standingTriggersIn(model, threadId).map(({ agent, trigger }) => ({
    kind: "standing",
    id: oneLine(trigger.name),
    agent,
    agentName: oneLine(agentNameOf(model, agent)),
    agentLook: lookOf(model, agent),
    when: trigger.next === null ? "paused" : whenOf(trigger.next, now),
    say: describeSchedule(trigger.schedule),
    on: trigger.on,
  }));
  const waitedBy: ReverseWatch[] = waitsOnThread(model, threadId).map(({ agent, watch }) => ({
    byAgent: agent,
    byName: oneLine(agentNameOf(model, agent)),
    byLook: lookOf(model, agent),
    fromThread: watch.fromThread,
    fromLabel: oneLine(threadReferenceLabel(model, agent, watch.fromThread)),
  }));
  return { manyAgents, processes, watches, triggers: [...onces, ...standing], waitedBy };
}

function worksOf(model: Model, from: string | undefined, shown: Shown): AgentWork[] {
  return Object.entries(model.behind)
    .flatMap(([agent, view]) => {
      const work = workOf(view, shown);
      if (work === undefined) return [];
      return [{ agent, name: oneLine(agentNameOf(model, agent)), look: lookOf(model, agent), work, doing: activityWords(view.status.activity), stale: !view.reached }];
    })
    .sort((a, b) => Number(b.agent === from) - Number(a.agent === from) || a.name.localeCompare(b.name));
}

/** Every input queued for the thread's agents, by agent. A message queued for several agents is one row, and everything else is each agent's own. */
function queuedOf(model: Model): QueuedRow[] {
  const rows: QueuedRow[] = [];
  const shared: string[] = [];
  for (const view of Object.values(model.behind)) {
    if (!view.reached) continue;
    // What the agents before this one have queued too. Each is matched once, so a message sent twice is two rows.
    const others = [...shared];
    for (const input of view.status.queued) {
      if (input.source?.kind === "message") {
        const same = others.indexOf(input.text);
        if (same !== -1) {
          others.splice(same, 1);
          continue;
        }
        shared.push(input.text);
      }
      rows.push(queuedRow(input, (id) => agentNameOf(model, id)));
    }
  }
  return rows;
}

function statusBlock(status: Status): StatusBlock {
  const { about } = status;
  switch (about.kind) {
    case "agent":
      return { header: statusHeader(status.at), rows: agentStatusRows(about, status.at) };
    case "room":
      return { header: statusHeader(status.at), rows: roomStatusRows(about, status.at) };
    case "devices":
      return { header: statusHeader(status.at, "devices"), rows: devicesRows(about) };
  }
}

interface RowContext {
  model: Model;
  names: (memberId: string) => string;
  members: readonly Member[];
  firstNew: string | undefined;
  hit: string | undefined;
}

function receiptsOf(item: ThreadItem, names: (memberId: string) => string): MessageRow["receipts"] {
  return item.receipts.flatMap((receipt) => {
    const words = receiptWords(receipt, names(receipt.memberId));
    return words === undefined ? [] : [{ words, failed: receipt.status === "failed" }];
  });
}

function messageRow(item: ThreadItem, context: RowContext, now: number): MessageRow {
  if (item.kind === "wake") return wakeRow(item, context, now);
  const { model, names, members, firstNew } = context;
  const text = item.deleted ? DELETED : plain(item.text).trimEnd();
  return {
    id: item.id,
    kind: "message",
    who: oneLine(item.author.name),
    agent: item.author.kind === "agent",
    member: item.author.id,
    look: item.author.kind === "agent" ? lookOf(model, item.author.id) : undefined,
    when: whenOf(item.sentAt, now),
    edited: item.editedAt === null || item.deleted ? undefined : editedAt(whenOf(item.editedAt, now)),
    deleted: item.deleted,
    text,
    command: !item.deleted && agentCommandIn(text) !== undefined,
    mentions: item.deleted
      ? []
      : members
          .filter((member) => member.kind === "agent" && item.mentions.includes(member.id))
          .map((member) => ({ name: oneLine(member.name), look: lookOf(model, member.id) })),
    reactions: item.reactions.map((reaction) => ({ emoji: oneLine(reaction.emoji), by: reactedBy(reaction.memberIds.map(names)) })),
    receipts: receiptsOf(item, names),
    firstNew: item.id === firstNew,
    hit: item.id === context.hit,
    ...splitFiles(item.attachments),
  };
}

function wakeRow(entry: WakeEntry, { model, names, firstNew }: RowContext, now: number): WakeMessageRow {
  const line = entry.wake;
  const base = {
    id: entry.id,
    kind: "wake" as const,
    receipts: receiptsOf(entry, names),
    firstNew: entry.id === firstNew,
  };
  switch (line.kind) {
    case "trigger": {
      const output = line.output === null ? "" : plain(line.output).trimEnd();
      const brought = output.trim() === "" ? plain(line.prompt).trimEnd() : output;
      const label = triggerLabel(line.name);
      return {
        ...base,
        when: whenOf(line.firedAt, now),
        wake: { kind: "trigger", name: line.name, label, brought },
      };
    }
    case "process": {
      const command = oneLine(line.command);
      const how = processWakeWords(line);
      const failed = (line.state === "exited" && line.code !== null && line.code !== 0) || line.state === "interrupted";
      const brought = line.output === null ? "" : plain(line.output).trimEnd();
      return {
        ...base,
        when: whenOf(line.at, now),
        wake: { kind: "process", command, how, failed, brought },
      };
    }
    case "answer": {
      const fromName = oneLine(line.from.name);
      const how = answerWakeWords(line.status);
      const title = oneLine(line.title);
      return {
        ...base,
        when: whenOf(line.at, now),
        wake: {
          kind: "answer",
          agent: entry.author.id,
          fromId: line.from.id,
          fromName,
          fromLook: lookOf(model, line.from.id),
          how,
          stopped: line.status === "stopped" || line.status === "failed",
          threadId: line.thread,
          title,
        },
      };
    }
  }
}
