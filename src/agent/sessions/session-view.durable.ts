import type { AssistantMessage, Message } from "@earendil-works/pi-ai";
import type { ConversationView, EntryRecord, InboxItem, LiveState, ModelRef, UsageState } from "@earendil-works/pi-durable";
import {
  inputTokens,
  type OnceTrigger,
  type ProcessSummary,
  type QueuedInput,
  type SessionActivity,
  type SessionImage,
  type SessionItem,
  type SessionPage,
  type SessionStatus,
  type WatchSummary,
} from "../../contracts/agent/index.ts";
import { answerEnding, HeardEntry, imagesIn, readEntry, type ReadToolResult, RestartedEntry, textOf, UpdatedEntry } from "../transcript/durable.ts";
import type { SignInOf } from "../host/durable.ts";
import { isOccurrence, isProcess, isWatch, type Outstanding } from "../inputs/index.ts";
import { failedAnswer, failureOf } from "../turns/durable.ts";
import { isOwnModel } from "./models.durable.ts";

type AnswerItem = Extract<SessionItem, { type: "assistant" }>;
type ToolItem = Extract<SessionItem, { type: "tool" }>;

/**
 * The newest stretch of a session, as clients see it, from the engine's view of
 * it: the items of the entries in the view's window, a partial answer and its
 * tool calls as they arrive, and the entry just before the window. A tool call
 * is an item of the answer that made it, so the result of one whose answer is
 * before the window is not shown here: it comes with that answer when a client
 * pages back.
 */
/** Whether a model, by its provider and ID, takes pictures. */
export type TakesPictures = (provider: string, model: string) => boolean;

export function windowOf(view: ConversationView, takesPictures: TakesPictures): SessionPage {
  const live = (view.docs["pi.live"] ?? {}) as LiveState;
  const items = toItems(view.entries, live, takesPictures);
  const partial = live.generation?.message as AssistantMessage | undefined;
  if (partial !== undefined) {
    items.push(assistantItem(partial, null, true));
    const shown = new Set(items.flatMap((item) => (item.type === "tool" ? [item.id] : [])));
    for (const tool of toolItems(partial, null, live)) {
      if (!shown.has(tool.id)) items.push(tool);
    }
  }
  return { items, before: view.before ?? null };
}

/**
 * A stretch of a session's history that a client pages back to: the items of
 * `entries`, oldest first, the entry just before them, or null at the session's
 * start, and `later`, the entries that follow them, where the results of their
 * last tool calls are.
 */
export function pageOf(entries: readonly EntryRecord[], before: number | null, later: readonly EntryRecord[], takesPictures: TakesPictures): SessionPage {
  const items = toItems(entries, {}, takesPictures);
  const open = new Map(items.flatMap((item) => (item.type === "tool" && item.status === "pending" ? [[item.id, item] as const] : [])));
  const blind = blindAfter([...entries, ...later], takesPictures);
  for (const entry of later) {
    const read = readEntry(entry);
    if (read?.kind !== "tool_result") continue;
    const tool = open.get(read.message.toolCallId);
    if (tool !== undefined) finishTool(tool, entry, read, blind.has(entry.id));
  }
  return { items, before };
}

/** How many tool calls of `entries` have no result among them, which a page looks for after them. */
export function unfinishedCalls(entries: readonly EntryRecord[]): number {
  return toItems(entries, {}, () => true).filter((item) => item.type === "tool" && item.status === "pending").length;
}

/**
 * The entries among `entries` whose images the model that answered after them
 * was shown Pi's line in place of, since it takes no pictures. An entry with no
 * answer after it yet is not among them.
 */
function blindAfter(entries: readonly EntryRecord[], takesPictures: TakesPictures): Set<number> {
  const blind = new Set<number>();
  let answeredBy: AssistantMessage | undefined;
  for (const entry of entries.toReversed()) {
    const read = readEntry(entry);
    if (read?.kind === "assistant") answeredBy = read.message;
    else if (answeredBy !== undefined && !takesPictures(answeredBy.provider, answeredBy.model)) blind.add(entry.id);
  }
  return blind;
}

function toItems(entries: readonly EntryRecord[], live: LiveState, takesPictures: TakesPictures): SessionItem[] {
  const items: SessionItem[] = [];
  const tools = new Map<string, ToolItem>();
  const blind = blindAfter(entries, takesPictures);
  for (const entry of entries) {
    const read = readEntry(entry);
    switch (read?.kind) {
      case "user":
      case "heard":
      case "updated":
      case "restarted": {
        const images = imagesOf(entry, blind.has(entry.id));
        items.push({ type: "user", entry: entry.id, at: read.message.timestamp, text: textOf(read.message.content, { between: "\n\n" }), images });
        break;
      }
      case "assistant":
        items.push(assistantItem(read.message, entry.id, false));
        for (const tool of toolItems(read.message, entry.id, live)) {
          // Only an answer that stopped to use tools runs its calls.
          if (answerEnding(read.message.stopReason) !== "called_tools") {
            tool.status = "error";
            tool.output = "Not run: the answer was interrupted.";
          }
          tools.set(tool.id, tool);
          items.push(tool);
        }
        break;
      case "tool_result": {
        const tool = tools.get(read.message.toolCallId);
        if (tool !== undefined) finishTool(tool, entry, read, blind.has(entry.id));
        break;
      }
      case "compaction":
      case "reset":
        items.push({ type: "marker", entry: entry.id, at: read.at ?? null, marker: read.kind });
    }
  }
  return items;
}

function assistantItem(message: AssistantMessage, entry: number | null, streaming: boolean): AnswerItem {
  let thinking = "";
  for (const block of message.content) {
    if (block.type === "thinking") thinking += block.thinking;
  }
  return {
    type: "assistant",
    entry,
    at: message.timestamp,
    text: textOf(message.content),
    thinking,
    streaming,
    ended: streaming ? null : endedOf(message),
  };
}

/**
 * How a stored answer ended, from the engine's stop reason, with what the
 * engine said about it. A stop reason the agent has no word for is `other`,
 * with the engine's own word, so no client sees it as a value.
 */
function endedOf(message: AssistantMessage): AnswerItem["ended"] {
  const how = answerEnding(message.stopReason);
  const said = message.errorMessage ?? null;
  if (how !== "other") return { how, detail: said };
  return { how, detail: said === null ? message.stopReason : `${message.stopReason}: ${said}` };
}

function toolItems(message: AssistantMessage, entry: number | null, live: LiveState): ToolItem[] {
  const items: ToolItem[] = [];
  for (const block of message.content) {
    if (block.type !== "toolCall") continue;
    const slot = live.tools?.find((candidate) => candidate.callId === block.id);
    items.push({
      type: "tool",
      entry,
      at: message.timestamp,
      id: block.id,
      name: block.name,
      args: JSON.stringify(block.arguments),
      status: slot?.status === "running" ? "running" : "pending",
      output: slot?.output ?? "",
      images: [],
      notes: [],
    });
  }
  return items;
}

/**
 * A result entry stores the text the model saw, which ends with a rendered
 * <harness> block, and the same facts as structured diagnostics. The view
 * uses the structured form: `interrupted` marks a call recovery did not rerun.
 */
function finishTool(tool: ToolItem, entry: EntryRecord, { message, diagnostics, output }: ReadToolResult, omitted: boolean): void {
  tool.output = textOf(output);
  tool.images = imagesOf(entry, omitted);
  tool.notes = diagnostics.map((diagnostic) => diagnostic.message);
  if (!message.isError) tool.status = "done";
  else if (diagnostics.some((diagnostic) => diagnostic.code === "interrupted")) {
    tool.status = "interrupted";
  } else tool.status = "error";
}

/** What a session's status shows beside the engine's view of it: the input that waits in it, and its thread's background work. */
export interface SessionExtras {
  queued: readonly QueuedInput[];
  processes: readonly ProcessSummary[];
  watches: readonly WatchSummary[];
  onceTriggers: readonly OnceTrigger[];
}

/**
 * What a session is doing, from the engine's view of it, what waits in it, and
 * the wake-ups it is waiting on. `home` is the model the agent's home names
 * now: the status says whether the session's model is that one or its own. Why
 * the last turn ended without an answer is the engine's reason in the
 * contract's words, until the next turn starts.
 */
export function statusOf(view: ConversationView, home: ModelRef, extras: SessionExtras, signInOf: SignInOf | undefined): SessionStatus {
  const live = (view.docs["pi.live"] ?? {}) as LiveState;
  const agent = (view.docs["pi.agent"] ?? {}) as { model?: { provider: string; modelId: string } };
  const spend = (view.docs["pi.usage"] ?? { models: {}, tools: {} }) as UsageState;
  const usage = { input: 0, output: 0, cost: 0 };
  for (const used of Object.values(spend.models)) {
    usage.input += inputTokens(used);
    usage.output += used.output;
    usage.cost += used.cost.total;
  }
  return {
    activity: toActivity(live),
    busy: live.run !== undefined,
    queued: [...extras.queued],
    model: agent.model ? { provider: agent.model.provider, id: agent.model.modelId } : null,
    ownModel: isOwnModel(agent.model, home),
    usage,
    processes: [...extras.processes],
    watches: [...extras.watches],
    onceTriggers: [...extras.onceTriggers],
    failure:
      live.runFailure === undefined
        ? null
        : failureOf(live.runFailure, signInOf === undefined ? undefined : { answer: failedAnswer([...view.entries].reverse()), signInOf }),
  };
}

const isNote = (kind: unknown): boolean => kind === HeardEntry.kind || kind === UpdatedEntry.kind || kind === RestartedEntry.kind;

function toActivity(live: LiveState): SessionActivity {
  if (live.generation?.retry !== undefined) {
    return { kind: "retrying", error: live.generation.retry.error };
  }
  const running = live.tools?.find((slot) => slot.status === "running");
  if (running !== undefined) return { kind: "tool", name: running.name };
  if (live.generation !== undefined) return { kind: "answering" };
  if (live.run !== undefined) return { kind: "working" };
  return { kind: "idle" };
}

export function queuedOf(items: readonly InboxItem[], waiting: ReadonlyMap<number, Outstanding>): QueuedInput[] {
  return items.filter((item) => !(item.mode === "write" && isNote(item.entry.kind))).map((item) => toQueued(item, sourceOf(waiting.get(item.id))));
}

/**
 * Input that waits, and when the engine will take it: an input that steers at
 * the running turn's next step, one that follows up after it, and anything
 * else, such as an entry the engine writes, which the agent makes none of and
 * names by its kind, as the engine does. `source` says what it is.
 */
function toQueued(item: InboxItem, source: QueuedInput["source"]): QueuedInput {
  switch (item.mode) {
    case "steer":
      return { when: "next_step", text: inputText(item.content as Message["content"]), source };
    case "followUp":
      return { when: "next_turn", text: inputText(item.content as Message["content"]), source };
    default: {
      const kind = item.entry.kind;
      return { when: "other", text: typeof kind === "string" ? kind : "entry", source };
    }
  }
}

function sourceOf(input: Outstanding | undefined): QueuedInput["source"] {
  if (input === undefined) return null;
  if (isOccurrence(input)) return { kind: "trigger", name: input.occurrence.trigger };
  if (isProcess(input)) return { kind: "process", command: input.process.command, state: input.process.state };
  if (isWatch(input)) return { kind: "answer", from: input.settled.watch.onAgent.id, status: input.settled.result.kind };
  return { kind: "message" };
}

/** The words of an input, with a mark for each image. */
const inputText = (content: Message["content"]): string => textOf(content, { image: "[image]" });

/** The images in the content of the entry `entry`, by their media types, in order, with where each is kept. */
function imagesOf(entry: EntryRecord, omitted: boolean): SessionImage[] {
  return imagesIn(entry).map((image, index) => ({ mimeType: image.mimeType, entry: entry.id, index, omitted }));
}
