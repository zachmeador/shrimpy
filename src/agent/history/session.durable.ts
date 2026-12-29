import type { Context } from "@earendil-works/chord/context";
import type { AssistantMessage, Message } from "@earendil-works/pi-ai";
import type { Conversation, EntryId, EntryQuery, EntryRecord, Harness } from "@earendil-works/pi-durable";
import { oneLine } from "../../lib/plain/index.ts";
import { cutEnd, matchesTerms, snippetAround } from "../../lib/text/index.ts";
import { localTime } from "../../lib/time/index.ts";
import { THIS_THREAD } from "../chat-tools/index.ts";
import { type SessionRecord, SessionsDoc } from "../records/durable.ts";
import { kindOf, type ReadEntry, readEntry, textOf, toolCallsNotRun } from "../transcript/durable.ts";
import { formatEntryRef } from "./refs.ts";
import type { OlderEntries } from "./search.ts";
import * as words from "./words.ts";

/** Maximum raw entries scanned in each session per search so very long histories stay bounded. */
const MAX_SCAN_ENTRIES = 4_000;
/** Page size when scanning Pi entries. */
const SCAN_PAGE = 100;
/** Maximum characters rendered for a single entry in `history({ action: "read" })`. */
const MAX_ENTRY_CHARS = 2_500;
/** Maximum characters of serialized tool arguments kept in searchable/rendered assistant text. */
const MAX_ARGS_CHARS = 400;

/** One search hit inside an agent's Pi session history. */
export interface SessionHit {
  readonly threadId: string;
  readonly label: string;
  readonly entryId: number;
  readonly at: number | undefined;
  readonly kind: string;
  readonly preCompaction: boolean;
  readonly snippet: string;
}

/** One slice of readable session entries returned by `readSessionWindow`. */
export interface SessionWindow {
  readonly entries: readonly RenderedEntry[];
  readonly hasEarlier: boolean;
  /** Set when `mode: "compaction"` jumped to entries right before a compaction boundary. */
  readonly beforeCompaction?: number;
}

export interface RenderedEntry {
  readonly id: number;
  readonly at: number | undefined;
  readonly kind: string;
  readonly body: string;
}

/** Snapshot of all sessions the agent keeps, keyed by thread ID. */
export async function allSessions(harness: Harness, context: Context): Promise<Record<string, SessionRecord>> {
  return (await harness.snapshot(SessionsDoc, context))?.sessions ?? {};
}

/** Human-readable label for a session record. */
export function sessionLabel(threadId: string, session: SessionRecord | undefined, currentThreadId?: string): string {
  if (threadId === currentThreadId) return THIS_THREAD;
  const place = session?.place;
  if (place === undefined) return threadId;
  const named = place.thread.name === null ? "" : ` / ${place.thread.name}`;
  if (place.kind === "room") return `#${place.room}${named} (${threadId})`;
  return words.dmPlace(place.with.name, named, threadId);
}

/** One session to search, and what its hits say about where they are. */
export interface SearchedSession {
  readonly threadId: string;
  readonly label: string;
  readonly conversation: Conversation;
}

/** What a search of sessions found, newest first, and where to go on from when it didn't get to the end. */
export interface FoundSessionHits {
  readonly hits: readonly SessionHit[];
  readonly older: OlderEntries | undefined;
}

interface SessionScan extends SearchedSession {
  /** Hits read but not returned yet, newest first. */
  readonly found: Omit<SessionHit, "preCompaction">[];
  /** Highest entry ID that may still be unread, or 0 once nothing is left to read. */
  unread: number;
  scanned: number;
  /** Where the session's newest compaction starts, or 0 without one, looked up at the session's first hit. */
  compactionHead: number | undefined;
}

/**
 * Search the raw history of `sessions` (including pre-compaction entries) for entries matching every term in `terms`,
 * newest first across all of them, from the entry before `before` if given. Entry IDs only grow within an agent's
 * storage, so the session to read next is the one whose next entry has the highest ID. When that session has had
 * `MAX_SCAN_ENTRIES` read, the search ends there, so that a search from `older` misses nothing and repeats nothing.
 */
export async function searchSessions(
  sessions: readonly SearchedSession[],
  terms: readonly string[],
  before: number | undefined,
  limit: number,
  context: Context,
): Promise<FoundSessionHits> {
  const newestUnread = before === undefined ? Infinity : Math.max(before - 1, 0);
  const scans = sessions.map((session): SessionScan => ({ ...session, found: [], unread: newestUnread, scanned: 0, compactionHead: undefined }));
  const nextId = (scan: SessionScan): number => scan.found[0]?.entryId ?? scan.unread;
  const hits: SessionHit[] = [];
  for (;;) {
    const newest = scans.reduce<SessionScan | undefined>((best, scan) => (best === undefined || nextId(scan) > nextId(best) ? scan : best), undefined);
    if (newest === undefined || nextId(newest) === 0) return { hits, older: undefined };
    const hit = newest.found.shift();
    if (hit !== undefined) {
      const last = hits.at(-1);
      if (hits.length === limit && last !== undefined) return { hits, older: { kind: "matches", threadId: last.threadId, entryId: last.entryId } };
      newest.compactionHead ??= (await latestCompactionHead(newest.conversation, context)) ?? 0;
      hits.push({ ...hit, preCompaction: hit.entryId < newest.compactionHead });
    } else if (newest.scanned >= MAX_SCAN_ENTRIES) {
      // `unread` is only a bound: the entry with that ID may be a hit of another session, shown already.
      const entryId = Math.min(newest.unread + 1, hits.at(-1)?.entryId ?? Infinity);
      return { hits, older: { kind: "unsearched", threadId: newest.threadId, entryId } };
    } else {
      await scanPage(newest, terms, context);
    }
  }
}

/** Read the next page of a session being searched. The first page is one entry, which is enough to place the session among the others. */
async function scanPage(scan: SessionScan, terms: readonly string[], context: Context): Promise<void> {
  const query: Omit<EntryQuery, "conversationId"> =
    scan.unread === Infinity ? { order: "descending" } : { order: "descending", maxEntryId: scan.unread as EntryId };
  const page = await scan.conversation.entries(query, scan.scanned === 0 ? 1 : SCAN_PAGE, undefined, context);
  for (const entry of page.items) {
    scan.scanned += 1;
    const read = readEntry(entry);
    const extracted = read === undefined || read.kind === "compaction" ? undefined : extractSearchable(read);
    if (extracted === undefined || !matchesTerms(extracted.text, terms)) continue;
    scan.found.push({
      threadId: scan.threadId,
      label: scan.label,
      entryId: entry.id,
      at: extracted.at,
      kind: extracted.kind,
      snippet: snippetAround(extracted.text, terms),
    });
  }
  const oldest = page.items.at(-1);
  scan.unread = oldest !== undefined && page.next !== undefined ? oldest.id - 1 : 0;
}

/** Find the `head` (`firstKept`) entry ID of the newest compaction in `conversation`, or undefined. */
export async function latestCompactionHead(conversation: Conversation, context: Context): Promise<number | undefined> {
  let cursor;
  let scanned = 0;
  while (scanned < MAX_SCAN_ENTRIES) {
    const page = await conversation.entries({ order: "descending" }, SCAN_PAGE, cursor, context);
    for (const entry of page.items) {
      scanned += 1;
      if (kindOf(entry) === "compaction" && entry.head !== undefined) return entry.head;
    }
    if (page.next === undefined || page.items.length === 0) break;
    cursor = page.next;
  }
  return undefined;
}

export type ReadWindowMode =
  | { readonly kind: "around"; readonly entryId: number }
  | { readonly kind: "before"; readonly entryId: number }
  | { readonly kind: "compaction" };

/** Read a window of readable session entries (user, assistant, tool results, compaction/reset markers). */
export async function readSessionWindow(
  conversation: Conversation,
  mode: ReadWindowMode,
  limit: number,
  context: Context,
): Promise<SessionWindow> {
  if (mode.kind === "compaction") {
    const head = await latestCompactionHead(conversation, context);
    if (head !== undefined && head > 1) {
      const page = await collectReadable(conversation, { maxEntryId: (head - 1) as EntryId, order: "descending" }, limit, context);
      return {
        entries: page.entries.reverse().map(renderEntry),
        hasEarlier: page.hasMore,
        beforeCompaction: head,
      };
    }
    const page = await collectReadable(conversation, { order: "descending" }, limit, context);
    return { entries: page.entries.reverse().map(renderEntry), hasEarlier: page.hasMore };
  }

  if (mode.kind === "before") {
    if (mode.entryId <= 1) return { entries: [], hasEarlier: false };
    const page = await collectReadable(
      conversation,
      { maxEntryId: (mode.entryId - 1) as EntryId, order: "descending" },
      limit,
      context,
    );
    return { entries: page.entries.reverse().map(renderEntry), hasEarlier: page.hasMore };
  }

  const halfBefore = Math.floor((limit - 1) / 2);
  const upTo = await collectReadable(
    conversation,
    { maxEntryId: mode.entryId as EntryId, order: "descending" },
    halfBefore + 1,
    context,
  );
  const beforeEntries = upTo.entries.reverse();
  const afterLimit = Math.max(limit - beforeEntries.length, limit - halfBefore - 1);
  const after =
    afterLimit <= 0
      ? { entries: [], hasMore: false }
      : await collectReadable(conversation, { minEntryId: (mode.entryId + 1) as EntryId, order: "ascending" }, afterLimit, context);

  let combined = [...beforeEntries, ...after.entries];
  let hasEarlier = upTo.hasMore;
  const oldest = beforeEntries[0];
  if (combined.length < limit && hasEarlier && oldest !== undefined && oldest.entry.id > 1) {
    const extra = await collectReadable(
      conversation,
      { maxEntryId: (oldest.entry.id - 1) as EntryId, order: "descending" },
      limit - combined.length,
      context,
    );
    combined = [...extra.entries.reverse(), ...combined];
    hasEarlier = extra.hasMore;
  }
  return { entries: combined.map(renderEntry), hasEarlier };
}

/** Open the conversation for a stored session, or undefined if missing. */
export async function openConversation(
  harness: Harness,
  session: SessionRecord | undefined,
  context: Context,
): Promise<Conversation | undefined> {
  if (session === undefined) return undefined;
  return harness.conversation(session.conversationId, context);
}

/** Format a list of rendered session entries for the `history` tool output. */
export function formatRenderedEntries(
  entries: readonly RenderedEntry[],
  threadId: string,
  currentThreadId: string | undefined,
  highlightEntryId?: number,
): string {
  return entries
    .map((entry) => {
      const ref = formatEntryRef(entry.id, threadId, currentThreadId);
      const when = entry.at === undefined ? "" : ` ${localTime(entry.at)}`;
      const mark = highlightEntryId !== undefined && entry.id === highlightEntryId ? words.MATCH : "";
      const header = `[${ref}]${when} · ${entry.kind}${mark}`;
      return entry.body === "" ? header : `${header}\n${entry.body}`;
    })
    .join("\n\n");
}

type Readable = { readonly entry: EntryRecord; readonly read: ReadEntry };

async function collectReadable(
  conversation: Conversation,
  query: Omit<EntryQuery, "conversationId">,
  want: number,
  context: Context,
): Promise<{ entries: Readable[]; hasMore: boolean }> {
  const entries: Readable[] = [];
  let cursor;
  let scanned = 0;
  const pageSize = Math.min(Math.max(want * 2, 25), SCAN_PAGE);
  let hasMore = false;

  while (scanned < MAX_SCAN_ENTRIES) {
    const page = await conversation.entries(query, pageSize, cursor, context);
    for (const entry of page.items) {
      scanned += 1;
      const read = readEntry(entry);
      if (read === undefined) continue;
      if (entries.length < want) {
        entries.push({ entry, read });
      } else {
        hasMore = true;
        break;
      }
    }
    if (hasMore || page.next === undefined || page.items.length === 0) break;
    cursor = page.next;
  }
  return { entries, hasMore };
}

const USER_MESSAGE_LABELS = { user: words.INPUT, heard: words.HEARD, updated: words.UPDATE, restarted: words.RESTART } as const;

function extractSearchable(read: ReadEntry): { kind: string; at: number | undefined; text: string } | undefined {
  switch (read.kind) {
    case "user":
    case "heard":
    case "updated":
    case "restarted": {
      const text = contentText(read.message.content).trim();
      return text === "" ? undefined : { kind: USER_MESSAGE_LABELS[read.kind], at: read.message.timestamp, text };
    }
    case "assistant": {
      // Skip `history` tool calls so a search never matches itself or earlier history lookups.
      const { text, hasReply } = assistantSearchText(read.message, true);
      return text === "" ? undefined : { kind: hasReply ? words.ASSISTANT : words.TOOL_CALL, at: read.message.timestamp, text };
    }
    case "tool_result": {
      if (read.message.toolName === "history") return undefined;
      const text = contentText(read.output).trim();
      return text === "" ? undefined : { kind: words.toolKind(read.message.toolName), at: read.message.timestamp, text };
    }
    default:
      return undefined;
  }
}

function renderEntry({ entry, read }: Readable): RenderedEntry {
  const { id } = entry;
  switch (read.kind) {
    case "compaction":
      return { id, at: read.at, kind: words.COMPACTION, body: words.compacted(entry.head) };
    case "reset":
      return { id, at: read.at, kind: words.RESET, body: words.SESSION_RESET };
    case "user":
    case "heard":
    case "updated":
    case "restarted":
      return { id, at: read.message.timestamp, kind: USER_MESSAGE_LABELS[read.kind], body: bound(contentText(read.message.content).trim()) };
    case "assistant": {
      const { text, hasReply } = assistantSearchText(read.message);
      return { id, at: read.message.timestamp, kind: hasReply ? words.ASSISTANT : words.TOOL_CALL, body: bound(text) };
    }
    case "tool_result": {
      const raw = contentText(read.output).trim();
      return { id, at: read.message.timestamp, kind: words.toolResultKind(read.message.toolName, read.message.isError), body: bound(raw) };
    }
  }
}

function assistantSearchText(message: AssistantMessage, excludeHistory = false): { text: string; hasReply: boolean } {
  const replies: string[] = [];
  const calls: string[] = [];
  const notRun = toolCallsNotRun(message.stopReason);
  for (const block of message.content) {
    if (block.type === "text" && block.text.trim() !== "") replies.push(block.text.trim());
    else if (block.type === "toolCall") {
      if (excludeHistory && block.name === "history") continue;
      const args = cutEnd(oneLine(JSON.stringify(block.arguments)), MAX_ARGS_CHARS);
      const made = `${block.name}(${args})`;
      calls.push(notRun === undefined ? words.call(made) : words.callNotRun(made, notRun));
    }
  }
  const parts = [...replies, ...calls];
  return { text: parts.join("\n"), hasReply: replies.length > 0 };
}

const contentText = (content: Message["content"]): string => textOf(content, { between: "\n", image: words.IMAGE });

function bound(text: string): string {
  if (text.length <= MAX_ENTRY_CHARS) return text;
  return words.cutEntry(text.slice(0, MAX_ENTRY_CHARS), text.length - MAX_ENTRY_CHARS);
}
