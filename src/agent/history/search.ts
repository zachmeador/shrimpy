import { MAX_SEARCH_QUERY_LENGTH, MAX_SEARCH_TERMS, type SearchHit } from "../../contracts/chat/index.ts";
import { parseSearchTerms } from "../../lib/text/index.ts";
import { type ChatToolsOptions, type Here, UNREACHABLE } from "../chat-tools/index.ts";
import { callSignal, chatFailure, type LiveChat, readableChannels } from "../links/index.ts";
import { formatChatHit, formatSessionHit, type SessionHitSummary } from "./format.ts";
import { formatEntryRef, formatMessageRef, parseHistoryRef } from "./refs.ts";
import { resolveSearchScope, type SearchScope } from "./scope.ts";
import * as words from "./words.ts";

export const DEFAULT_SEARCH_LIMIT = 15;

/** Maximum bytes of hits shown from sessions, and from chat. Both lists and what follows them fit in the 50 KiB a tool can show the model. */
const MAX_LIST_BYTES = 20 * 1024;

export type SearchArgs = {
  query?: string | undefined;
  in?: string | undefined;
  all?: boolean | undefined;
  before?: string | undefined;
  limit?: number | undefined;
};

/** An entry of a session. `threadId` is undefined for a bare ref outside any thread. */
export interface EntryPlace {
  readonly threadId: string | undefined;
  readonly entryId: number;
}

/** Where a search that stopped early goes on from: the entries before this one hold more `matches`, or are still `unsearched`. */
export interface OlderEntries {
  readonly kind: "matches" | "unsearched";
  readonly threadId: string;
  readonly entryId: number;
}

/** Where a search of either source goes on from, as `OlderEntries` says, with the ref to pass as `before`. */
type Older = { readonly kind: OlderEntries["kind"]; readonly ref: string };

/** What to search the agent's sessions for: up to `limit` hits matching all `terms`, older than `before` if given. */
export interface SessionQuery {
  readonly scope: Exclude<SearchScope, { problem: string }>;
  readonly currentThreadId: string | undefined;
  readonly terms: readonly string[];
  readonly before: EntryPlace | undefined;
  readonly limit: number;
}

/** Callback that searches local agent sessions, newest first. */
export type SessionSearch = (
  query: SessionQuery,
) => Promise<{ readonly hits: readonly SessionHitSummary[]; readonly older: OlderEntries | undefined }>;

/**
 * Execute a runtime-agnostic `history` search across local sessions (via
 * `sessions`) and chat messages in the resolved scope. Falls back to local-only
 * results with a note when chat is unavailable. Entries and messages are
 * numbered apart, so each has its own way to older matches: `before` with an
 * entry searches only sessions, and with a message only chat.
 */
export async function searchHistory(
  options: ChatToolsOptions,
  current: Here,
  args: SearchArgs,
  aborted: AbortSignal | undefined,
  sessions: SessionSearch,
): Promise<{ text: string; found: boolean } | { problem: string }> {
  const rawQuery = args.query?.trim() ?? "";
  if (rawQuery === "") return { problem: words.NO_QUERY };
  if (rawQuery.length > MAX_SEARCH_QUERY_LENGTH) return { problem: words.queryTooLong(MAX_SEARCH_QUERY_LENGTH) };
  const terms = parseSearchTerms(rawQuery);
  if (terms.length === 0) return { problem: words.NO_QUERY };
  if (terms.length > MAX_SEARCH_TERMS) return { problem: words.tooManyTerms(MAX_SEARCH_TERMS) };
  if (args.all === true && args.in !== undefined && args.in.trim() !== "") return { problem: words.ALL_OR_IN };

  const rawBefore = args.before?.trim() ?? "";
  const before = rawBefore === "" ? undefined : parseHistoryRef(rawBefore);
  if (rawBefore !== "" && (before === undefined || before.kind === "thread")) return { problem: words.invalidSearchBefore(rawBefore) };

  const limit = args.limit ?? DEFAULT_SEARCH_LIMIT;
  const live = options.chat();
  const scope = await resolveSearchScope(args.in, args.all === true, current, live, options, aborted);
  if ("problem" in scope) return scope;
  const local =
    before?.kind === "message"
      ? { hits: [], older: undefined }
      : await sessions({
          scope,
          currentThreadId: current?.threadId,
          terms,
          before: before?.kind === "entry" ? { threadId: before.threadId ?? current?.threadId, entryId: before.entryId } : undefined,
          limit,
        });
  const nothingLocal = local.hits.length === 0 && local.older === undefined;

  let chatHits: readonly SearchHit[] = [];
  let olderMessages: Older | undefined;
  let chatNote: string | undefined;
  if (before?.kind === "entry") {
    // Only sessions have entries.
  } else if (live === undefined) {
    if (scope.kind === "channel" || before !== undefined) return { problem: UNREACHABLE };
    chatNote = words.LOCAL_ONLY;
  } else {
    try {
      const found = await searchChat(live, rawQuery, scope, before?.kind === "message" ? before.seq : undefined, limit, aborted);
      chatHits = found.hits;
      olderMessages = found.older;
    } catch (error) {
      const why = chatFailure(error, live, aborted);
      if ("refused" in why) {
        if (nothingLocal) return { problem: words.searchRefused(why.refused) };
        chatNote = words.searchRefusedLocalOnly(why.refused);
      } else if (nothingLocal) {
        return { problem: UNREACHABLE };
      } else {
        chatNote = words.LOST_DURING_SEARCH;
      }
    }
  }

  const entryRef = (entry: Omit<OlderEntries, "kind">): string => formatEntryRef(entry.entryId, entry.threadId, current?.threadId);
  const sessionList = fitted(
    local.hits.map((hit) => ({ line: formatSessionHit(hit, current?.threadId), ref: entryRef(hit) })),
    local.older && { kind: local.older.kind, ref: entryRef(local.older) },
  );
  const chatLines = (chat: LiveChat) => {
    const channels = readableChannels(chat.chat);
    return chatHits.map((hit) => ({
      line: formatChatHit(hit, channels, chat.self.id, current?.threadId, terms),
      ref: formatMessageRef(hit.message.seq, hit.message.threadId),
    }));
  };
  const chatList = fitted(live === undefined ? [] : chatLines(live), olderMessages);

  const goOn = (source: Parameters<typeof words.unsearched>[0], older: Older | undefined): string[] => {
    if (older === undefined) return [];
    const call = words.searchCall(rawQuery, args.all === true, args.in?.trim() ?? "", older.ref, args.limit);
    return [older.kind === "matches" ? words.olderMatches(call) : words.unsearched(source, older.ref, call)];
  };
  const entriesLeft = goOn("Session history", sessionList.older);
  const from = before === undefined ? undefined : rawBefore;
  if (sessionList.lines.length === 0 && chatList.lines.length === 0) {
    return { text: [words.noMatches(rawQuery, scope.label, from, chatNote), ...entriesLeft].join("\n"), found: false };
  }

  const sections: string[] = [words.matchesIn(rawQuery, scope.label, from)];
  if (chatNote !== undefined) sections.push(words.note(chatNote));
  if (sessionList.lines.length > 0) sections.push("", words.SESSION_HITS, ...sessionList.lines);
  sections.push(...entriesLeft);
  if (chatList.lines.length > 0) sections.push("", words.CHAT_HITS, ...chatList.lines, ...goOn("Chat", chatList.older));
  return { text: sections.join("\n"), found: true };
}

/**
 * The lines of `hits`, newest first, that fit in `MAX_LIST_BYTES`, at least one, and where to go on from: the last hit
 * that fits when some don't, and otherwise `older`.
 */
function fitted(hits: readonly { readonly line: string; readonly ref: string }[], older: Older | undefined): { lines: string[]; older: Older | undefined } {
  const lines: string[] = [];
  let bytes = 0;
  let last: string | undefined;
  for (const { line, ref } of hits) {
    bytes += Buffer.byteLength(line) + 1;
    if (bytes > MAX_LIST_BYTES && last !== undefined) return { lines, older: { kind: "matches", ref: last } };
    lines.push(line);
    last = ref;
  }
  return { lines, older };
}

/**
 * Up to `limit` chat messages matching `query`, newest first, and where to go on from when there are older ones.
 * Chat may answer with fewer than it was asked for, when they are very long, so the only way to tell is to ask. When
 * chat can't say, the messages found are kept, and what is before them is unsearched.
 */
async function searchChat(
  live: LiveChat,
  query: string,
  scope: Exclude<SearchScope, { problem: string }>,
  before: number | undefined,
  limit: number,
  aborted: AbortSignal | undefined,
): Promise<{ hits: readonly SearchHit[]; older: Older | undefined }> {
  const signal = callSignal(live, aborted);
  const place = scope.kind === "all" ? {} : scope.kind === "channel" ? { channel: scope.channelId } : { thread: scope.threadId };
  const hits = await live.chat.search({ query, ...place, ...(before === undefined ? {} : { before }), limit }, signal);
  const oldest = hits.at(-1)?.message;
  if (oldest === undefined) return { hits, older: undefined };
  const ref = formatMessageRef(oldest.seq, oldest.threadId);
  try {
    const older = await live.chat.search({ query, ...place, before: oldest.seq, limit: 1 }, signal);
    return { hits, older: older.length === 0 ? undefined : { kind: "matches", ref } };
  } catch (error) {
    // This throws again what isn't about chat, such as the turn being stopped.
    chatFailure(error, live, aborted);
    return { hits, older: { kind: "unsearched", ref } };
  }
}
