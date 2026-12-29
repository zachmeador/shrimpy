import type { Context } from "@earendil-works/chord/context";
import { getCurrentTools } from "@earendil-works/pi-ai/utils/transcript";
import {
  type Conversation,
  type ConversationId,
  type EntryId,
  type EntryRecord,
  type Harness,
  type TaskId,
} from "@earendil-works/pi-durable";
import type {
  RequestOutcome,
  RequestPage,
  RequestSummary,
  SessionRequest,
} from "../../contracts/agent/index.ts";
import { refuse } from "../../lib/refusal/index.ts";
import {
  RequestDetailDoc,
  RequestsIndexDoc,
  sessionOfThread,
  type StoredRequestDetail,
  type StoredRequestSummary,
} from "../records/durable.ts";
import { noSessionYet } from "../sessions/durable.ts";
import { answerEnding, entryById, kindOf, readEntry } from "../transcript/durable.ts";
import { attemptInFlight } from "./capture.durable.ts";
import {
  activeSections,
  applyHookDeltas,
  buildRawEntries,
  endedOutcome,
  toRequestMessage,
  toRequestTool,
} from "./messages.durable.ts";

const SCAN_PAGE = 200;
const ENTRY_ID_PREFIX = "entry:";
const POSITION_CURSOR_PREFIX = "at:";

/** List model requests for a session, newest first, including unrecorded assistant entries from Pi's log. */
export async function listSessionRequests(
  harness: Harness,
  address: string,
  options: { before?: string; limit: number },
  ctx: Context,
): Promise<RequestPage> {
  const { conversationId, conversation } = await openSessionConversation(harness, address, ctx);
  const all = await mergedSummaries(harness, conversationId, conversation, ctx);
  const start = options.before === undefined ? 0 : startAfter(all, options.before);
  if (start >= all.length) return { items: [], before: null };
  const items = all.slice(start, start + options.limit);
  const last = items.at(-1);
  const hasMore = start + options.limit < all.length;
  return { items, before: hasMore && last !== undefined ? cursorOf(last) : null };
}

function cursorOf(item: RequestSummary): string {
  if (item.assistantEntry !== null) return `${ENTRY_ID_PREFIX}${String(item.assistantEntry)}`;
  return `${POSITION_CURSOR_PREFIX}${String(item.cutoff)}:${String(item.attempt)}:${String(item.at)}`;
}

function startAfter(all: readonly RequestSummary[], before: string): number {
  const byId = all.findIndex((item) => item.id === before);
  if (byId !== -1) return byId + 1;
  if (before.startsWith(ENTRY_ID_PREFIX)) {
    const entry = Number(before.slice(ENTRY_ID_PREFIX.length));
    if (Number.isInteger(entry) && entry >= 0) {
      const byEntry = all.findIndex((item) => item.assistantEntry === entry);
      if (byEntry !== -1) return byEntry + 1;
    }
  } else if (before.startsWith(POSITION_CURSOR_PREFIX)) {
    const parts = before.slice(POSITION_CURSOR_PREFIX.length).split(":").map(Number);
    if (parts.length === 3 && parts.every((part) => Number.isFinite(part))) {
      const [cutoff, attempt, at] = parts as [number, number, number];
      const after = all.findIndex(
        (item) => item.cutoff < cutoff || (item.cutoff === cutoff && (item.attempt < attempt || (item.attempt === attempt && item.at < at))),
      );
      return after === -1 ? all.length : after;
    }
  }
  return all.length;
}

/**
 * Reconstruct the full inspection view for one request: raw entries, effective
 * messages as sent after hooks, active sections, offered tools, and effective
 * model settings.
 */
export async function inspectSessionRequest(
  harness: Harness,
  address: string,
  options: { id?: string; entry?: number },
  ctx: Context,
): Promise<SessionRequest | null> {
  const { conversationId, conversation } = await openSessionConversation(harness, address, ctx);
  const all = await mergedSummaries(harness, conversationId, conversation, ctx);
  if (all.length === 0) return null;

  let chosen: RequestSummary | undefined;
  if (options.entry !== undefined) {
    chosen = all.find((item) => item.assistantEntry === options.entry);
    if (chosen === undefined) return rebuildUnrecorded(conversation, options.entry, ctx);
  } else if (options.id !== undefined) {
    chosen = all.find((item) => item.id === options.id);
    if (chosen === undefined && options.id.startsWith(ENTRY_ID_PREFIX)) {
      const parsed = Number(options.id.slice(ENTRY_ID_PREFIX.length));
      if (!Number.isInteger(parsed) || parsed < 0) return null;
      return rebuildUnrecorded(conversation, parsed, ctx);
    }
  } else {
    chosen = all[0];
  }

  if (chosen === undefined) return null;
  if (!chosen.captured) {
    if (chosen.assistantEntry === null) return null;
    return rebuildUnrecorded(conversation, chosen.assistantEntry, ctx);
  }

  const detail = await harness.snapshot(RequestDetailDoc, conversationId, chosen.id, ctx);
  if (detail === undefined) {
    if (chosen.assistantEntry === null) return null;
    return rebuildUnrecorded(conversation, chosen.assistantEntry, ctx);
  }
  return rebuildCaptured(conversation, detail, chosen, ctx);
}

async function openSessionConversation(
  harness: Harness,
  address: string,
  ctx: Context,
): Promise<{ conversationId: ConversationId; conversation: Conversation }> {
  const conversationId = (await sessionOfThread(harness, address, ctx))?.conversationId;
  const conversation = conversationId === undefined ? undefined : await harness.conversation(conversationId, ctx);
  if (conversationId === undefined || conversation === undefined) refuse(noSessionYet(address));
  return { conversationId, conversation };
}

/** Merge captured request summaries with assistant entries from Pi's log, newest first. */
async function mergedSummaries(
  harness: Harness,
  conversationId: ConversationId,
  conversation: Conversation,
  ctx: Context,
): Promise<RequestSummary[]> {
  const [indexDoc, assistants] = await Promise.all([
    harness.snapshot(RequestsIndexDoc, conversationId, ctx),
    scanAssistantEntries(conversation, ctx),
  ]);
  const stored = indexDoc?.items ?? [];

  // Group assistant entries by their generating taskId in chronological order so retries map 1:1 with attempts.
  const byTask = new Map<number, EntryRecord[]>();
  for (const entry of assistants) {
    if (entry.byTaskId === undefined) continue;
    const taskId = Number(entry.byTaskId);
    const list = byTask.get(taskId) ?? [];
    list.push(entry);
    byTask.set(taskId, list);
  }

  const storedByTask = new Map<number, StoredRequestSummary[]>();
  for (const item of stored) {
    const list = storedByTask.get(item.taskId) ?? [];
    list.push(item);
    storedByTask.set(item.taskId, list);
  }

  const matchedEntries = new Set<number>();
  const ownByRequest = new Map<string, EntryRecord[]>();
  const checkTaskIds = new Set<number>();
  for (const [taskId, attempts] of storedByTask) {
    const orderedAttempts = [...attempts].sort((a, b) => a.attempt - b.attempt);
    const entries = byTask.get(taskId) ?? [];
    for (let index = 0; index < orderedAttempts.length; index += 1) {
      const attempt = orderedAttempts[index]!;
      const nextCutoff = orderedAttempts[index + 1]?.cutoff ?? Number.POSITIVE_INFINITY;
      const own = ownAnswers(entries.filter((entry) => entry.id > attempt.cutoff && entry.id <= nextCutoff));
      for (const entry of own) matchedEntries.add(entry.id);
      ownByRequest.set(attempt.id, own);
      const last = own.at(-1);
      if (last === undefined || interrupted(last)) checkTaskIds.add(taskId);
    }
  }

  const checkedTaskIds = [...checkTaskIds];
  const checkedTasks = await Promise.all(checkedTaskIds.map((taskId) => harness.getTask(taskId as TaskId, ctx)));
  const activeAttemptByTask = new Map<number, number | undefined>();
  for (let index = 0; index < checkedTaskIds.length; index += 1) {
    activeAttemptByTask.set(checkedTaskIds[index]!, attemptInFlight(checkedTasks[index]));
  }

  const summaries: RequestSummary[] = stored.map((item) => {
    const inFlight = activeAttemptByTask.get(item.taskId) === item.attempt;
    const answer = inFlight ? undefined : ownByRequest.get(item.id)?.at(-1);
    return {
      id: item.id,
      captured: true,
      at: item.at,
      attempt: item.attempt,
      cutoff: item.cutoff,
      assistantEntry: answer?.id ?? null,
      model: { provider: item.model.provider, id: item.model.id },
      thinkingLevel: item.thinkingLevel,
      compacted: item.compacted,
      outcome: inFlight ? { kind: "in_flight" } : outcomeOf(item, answer),
    };
  });

  for (const entry of assistants) {
    if (matchedEntries.has(entry.id)) continue;
    const read = readEntry(entry);
    if (read?.kind !== "assistant") continue;
    const { message } = read;
    summaries.push({
      id: `${ENTRY_ID_PREFIX}${String(entry.id)}`,
      captured: false,
      at: message.timestamp,
      attempt: 1,
      cutoff: Math.max(0, entry.id - 1),
      assistantEntry: entry.id,
      model: { provider: message.provider, id: message.model },
      thinkingLevel: message.thinkingLevel ?? "unknown",
      compacted: false,
      outcome: endedOutcome(message, message.timestamp),
    });
  }

  return summaries.sort((a, b) => b.cutoff - a.cutoff || b.attempt - a.attempt || b.at - a.at);
}

function ownAnswers(after: readonly EntryRecord[]): EntryRecord[] {
  const ended = after.findIndex((entry) => !interrupted(entry));
  return ended === -1 ? [...after] : after.slice(0, ended + 1);
}

function interrupted(entry: EntryRecord): boolean {
  const read = readEntry(entry);
  return read?.kind === "assistant" && answerEnding(read.message.stopReason) === "interrupted";
}

function outcomeOf(item: StoredRequestSummary, answer: EntryRecord | undefined): RequestOutcome {
  const read = answer === undefined ? undefined : readEntry(answer);
  if (read?.kind === "assistant") return endedOutcome(read.message, read.message.timestamp);
  return { kind: "ended", at: item.at, how: "interrupted", detail: null, usage: null };
}

async function rebuildCaptured(
  conversation: Conversation,
  detail: Readonly<StoredRequestDetail>,
  { assistantEntry, outcome }: RequestSummary,
  ctx: Context,
): Promise<SessionRequest> {
  const view = await conversation.context(ctx, { at: detail.cutoff as EntryId });
  const { messages: rawEffective, modifiedIndices } = applyHookDeltas(view.messages, detail.hookDeltas);
  const effectiveMessages = rawEffective.map((message, index) => toRequestMessage(message, modifiedIndices.has(index)));
  const rawEntries = buildRawEntries(view);
  const sections = activeSections(rawEffective);
  const tools = getCurrentTools(rawEffective).map(toRequestTool);

  return {
    summary: {
      id: detail.id,
      captured: true,
      at: detail.at,
      attempt: detail.attempt,
      cutoff: detail.cutoff,
      assistantEntry,
      model: { provider: detail.model.provider, id: detail.model.id },
      thinkingLevel: detail.thinkingLevel,
      compacted: detail.compacted,
      outcome,
    },
    settings: {
      provider: detail.model.provider,
      id: detail.model.id,
      api: detail.model.api,
      name: detail.model.name,
      contextWindow: detail.model.contextWindow,
      maxTokens: detail.model.maxTokens,
      modelSource: detail.modelSource,
      thinkingLevel: detail.thinkingLevel,
      maxTurns: detail.maxTurns,
      streamOptions: detail.streamOptions,
    },
    sections,
    tools,
    rawEntries,
    effectiveMessages,
  };
}

/** Reconstruct a best-effort pre-hook inspection view when a turn has no captured record. */
async function rebuildUnrecorded(
  conversation: Conversation,
  entry: number,
  ctx: Context,
): Promise<SessionRequest | null> {
  const assistant = await entryById(conversation, entry, ctx);
  const read = assistant === undefined ? undefined : readEntry(assistant);
  if (assistant === undefined || read?.kind !== "assistant") return null;
  const { message } = read;

  const previous = (await conversation.entries({ maxEntryId: (assistant.id - 1) as EntryId }, 1, undefined, ctx)).items[0];
  const cutoff = previous?.id ?? (0 as EntryId);
  const view =
    previous === undefined
      ? { head: undefined, entries: [], contributions: [], messages: [] }
      : await conversation.context(ctx, { at: cutoff });

  const effectiveMessages = view.messages.map((each) => toRequestMessage(each, false));
  const rawEntries = buildRawEntries(view);
  const sections = activeSections(view.messages);
  const tools = getCurrentTools(view.messages).map(toRequestTool);
  const outcome = endedOutcome(message, message.timestamp);

  return {
    summary: {
      id: `${ENTRY_ID_PREFIX}${String(assistant.id)}`,
      captured: false,
      at: message.timestamp,
      attempt: 1,
      cutoff: Number(cutoff),
      assistantEntry: assistant.id,
      model: { provider: message.provider, id: message.model },
      thinkingLevel: message.thinkingLevel ?? "unknown",
      compacted: false,
      outcome,
    },
    settings: {
      provider: message.provider,
      id: message.model,
      api: message.api,
      name: null,
      contextWindow: null,
      maxTokens: null,
      modelSource: "unknown",
      thinkingLevel: message.thinkingLevel ?? "unknown",
      maxTurns: null,
      streamOptions: null,
    },
    sections,
    tools,
    rawEntries,
    effectiveMessages,
  };
}

async function scanAssistantEntries(conversation: Conversation, ctx: Context): Promise<EntryRecord[]> {
  const entries: EntryRecord[] = [];
  let cursor;
  do {
    const page = await conversation.entries({ order: "ascending" }, SCAN_PAGE, cursor, ctx);
    for (const entry of page.items) {
      if (kindOf(entry) === "assistant") entries.push(entry);
    }
    cursor = page.next;
  } while (cursor !== undefined);
  return entries;
}
