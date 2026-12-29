import type { Context } from "@earendil-works/chord/context";
import { defineTool, type Harness, type ToolExecutionApi } from "@earendil-works/pi-durable";
import { bool, int, obj, oneOf, opt, str } from "@earendil-works/pi-schema";
import { type ChatToolsOptions, noEarlierMessagesIn, reactorNames, requestRefused, UNREACHABLE } from "../chat-tools/index.ts";
import { filesOfMessages } from "../chat/index.ts";
import type { KeptFiles } from "../home/index.ts";
import { answer, failure } from "../host/durable.ts";
import { standing } from "../inputs/index.ts";
import { callSignal, chatFailure, type LiveChat } from "../links/index.ts";
import { sessionIn, sessionOfThread, type SessionRecord, threadOfSession } from "../records/durable.ts";
import { formatEntryRef, formatMessageRef, parseHistoryRef } from "./refs.ts";
import { resolveReadTarget, type SearchScope } from "./scope.ts";
import { DEFAULT_SEARCH_LIMIT, type SearchArgs, searchHistory } from "./search.ts";
import {
  allSessions,
  formatRenderedEntries,
  openConversation,
  readSessionWindow,
  searchConversation,
  type SessionHit,
  sessionLabel,
} from "./session.durable.ts";
import * as words from "./words.ts";

const DEFAULT_READ_LIMIT = 12;
const MAX_LIMIT = 50;

/** The `history` tool: search and inspect pre-compaction session history and chat messages. */
export function historyTool(harness: Harness, options: ChatToolsOptions) {
  return defineTool({
    name: "history",
    description: words.HISTORY_DESCRIPTION,
    parameters: obj({
      action: opt(oneOf(["search", "read"] as const, { description: words.HISTORY_ACTION })),
      query: opt(str({ description: words.HISTORY_QUERY })),
      in: opt(str({ description: words.HISTORY_IN })),
      all: opt(bool({ description: words.HISTORY_ALL })),
      ref: opt(str({ description: words.HISTORY_REF })),
      before: opt(str({ description: words.HISTORY_BEFORE })),
      limit: opt(int({ minimum: 1, maximum: MAX_LIMIT, description: words.historyLimit(DEFAULT_SEARCH_LIMIT, DEFAULT_READ_LIMIT) })),
    }),
    outputLimits: { retain: "head" },
    async execute(args, api, context) {
      const action = args.action ?? (filled(args.query) === undefined ? "read" : "search");
      if (action === "search") return runSearch(harness, options, args, api, context);
      return runRead(harness, options, args, api, context);
    },
  });
}

const filled = (text: string | undefined): string | undefined => (text?.trim() === "" ? undefined : text);

type ReadArgs = { in?: string; ref?: string; before?: string; limit?: number };

async function runSearch(
  harness: Harness,
  options: ChatToolsOptions,
  args: SearchArgs,
  api: ToolExecutionApi,
  context: Context,
) {
  const current = await threadOfSession(api, api.conversationId, context);
  const sessions = await allSessions(harness, context);
  const found = await searchHistory(options, current, args, context.abortSignal, (scope, currentThreadId, terms, limit) =>
    searchSessionsForScope(harness, sessions, scope, currentThreadId, terms, limit, context),
  );
  if ("problem" in found) return failure(found.problem);
  return answer(found.found ? `${found.text}\n\n${words.READ_A_REF}` : found.text);
}

async function runRead(
  harness: Harness,
  options: ChatToolsOptions,
  args: ReadArgs,
  api: ToolExecutionApi,
  context: Context,
) {
  const ref = filled(args.ref);
  const before = filled(args.before);
  if (ref !== undefined && before !== undefined) {
    return failure(words.REF_OR_BEFORE);
  }
  const limit = args.limit ?? DEFAULT_READ_LIMIT;
  const current = await threadOfSession(api, api.conversationId, context);

  const rawRef = ref ?? before;
  const parsed = rawRef === undefined ? undefined : parseHistoryRef(rawRef);
  if (before !== undefined && (parsed === undefined || parsed.kind === "thread")) {
    return failure(words.invalidBefore(before));
  }
  if (ref !== undefined && parsed === undefined) {
    return failure(words.invalidRef(ref));
  }

  const live = options.chat();
  const target = await resolveReadTarget(parsed?.threadId, args.in, current, live, options, context.abortSignal);
  if ("problem" in target) return failure(target.problem);

  if (parsed?.kind === "message") {
    if (live === undefined) return failure(UNREACHABLE);
    return readChatSlice(live, options.files, target.threadId, target.label ?? target.threadId, parsed.seq, before !== undefined, limit, context);
  }

  const record = await sessionOfThread(harness, target.threadId, context);
  const conversation = await openConversation(harness, record, context);
  if (conversation === undefined) {
    return failure(words.noLocalSession(target.label ?? target.threadId, target.threadId));
  }

  const mode =
    parsed?.kind === "entry"
      ? before !== undefined
        ? ({ kind: "before", entryId: parsed.entryId } as const)
        : ({ kind: "around", entryId: parsed.entryId } as const)
      : ({ kind: "compaction" } as const);
  const window = await readSessionWindow(conversation, mode, limit, context);
  const label = target.label ?? sessionLabel(target.threadId, record, current?.threadId);
  if (window.entries.length === 0) {
    if (mode.kind === "before") {
      return answer(words.noEarlierEntries(formatEntryRef(mode.entryId, target.threadId, current?.threadId), label));
    }
    return answer(words.noEntries(label));
  }

  const heading =
    window.beforeCompaction !== undefined
      ? words.entriesBeforeCompaction(window.beforeCompaction, label)
      : words.entriesIn(label);
  const highlight = mode.kind === "around" ? mode.entryId : undefined;
  const lines = [heading, "", formatRenderedEntries(window.entries, target.threadId, current?.threadId, highlight)];
  const oldest = window.entries[0];
  if (window.hasEarlier && oldest !== undefined) {
    const beforeRef = formatEntryRef(oldest.id, target.threadId, current?.threadId);
    lines.push("", words.earlierEntries(beforeRef));
  }
  return answer(lines.join("\n"));
}

async function readChatSlice(
  live: LiveChat,
  files: KeptFiles,
  threadId: string,
  label: string,
  seq: number,
  isBefore: boolean,
  limit: number,
  context: Context,
) {
  const signal = callSignal(live, context.abortSignal);
  try {
    const found = isBefore
      ? await live.chat.read(threadId, seq, limit + 1, signal)
      : await live.chat.around(threadId, seq, limit, signal);
    const hasEarlier = isBefore ? found.length > limit : false;
    const shown = isBefore && hasEarlier ? found.slice(found.length - limit) : found;
    const oldest = shown[0];
    if (oldest === undefined) {
      return answer(isBefore ? noEarlierMessagesIn(label) : words.noMessagesAround(seq, label));
    }
    const nameOf = reactorNames(live.chat, shown);
    const placed = await filesOfMessages({ chat: live.chat, files, signal }, shown);
    const body = shown
      .map((message, index) => {
        const ref = formatMessageRef(message.seq, message.threadId);
        const mark = !isBefore && message.seq === seq ? words.MATCH : "";
        return `[${ref}]${mark} ${standing(message, nameOf, placed[index])}`;
      })
      .join("\n\n");
    const heading = label === threadId ? threadId : `${label} (${threadId})`;
    const lines = [words.chatMessagesIn(heading), "", body];
    if (hasEarlier || (!isBefore && oldest.seq > 1)) {
      const beforeRef = formatMessageRef(oldest.seq, threadId);
      lines.push("", words.earlierMessages(beforeRef));
    }
    return answer(lines.join("\n"));
  } catch (error) {
    const why = chatFailure(error, live, context.abortSignal);
    return failure("refused" in why ? requestRefused(why.refused) : UNREACHABLE);
  }
}

async function searchSessionsForScope(
  harness: Harness,
  sessions: Record<string, SessionRecord>,
  scope: Exclude<SearchScope, { problem: string }>,
  currentThreadId: string | undefined,
  terms: readonly string[],
  limit: number,
  context: Context,
): Promise<SessionHit[]> {
  let candidates: [string, SessionRecord][];
  if (scope.kind === "thread") {
    const one = sessionIn(sessions, scope.threadId);
    candidates = one === undefined ? [] : [[scope.threadId, one]];
  } else if (scope.kind === "channel") {
    candidates = Object.entries(sessions)
      .filter(([, record]) => record.channelId === scope.channelId)
      .sort((a, b) => orderSessions(a, b, currentThreadId));
  } else {
    candidates = Object.entries(sessions).sort((a, b) => orderSessions(a, b, currentThreadId));
  }

  const hits: SessionHit[] = [];
  for (const [threadId, record] of candidates) {
    const remaining = limit - hits.length;
    if (remaining <= 0) break;
    const conversation = await openConversation(harness, record, context);
    if (conversation === undefined) continue;
    const label = sessionLabel(threadId, record, currentThreadId);
    hits.push(...(await searchConversation(conversation, { threadId, label }, terms, remaining, context)));
  }
  return hits;
}

function orderSessions(
  a: [string, SessionRecord],
  b: [string, SessionRecord],
  currentThreadId: string | undefined,
): number {
  if (a[0] === currentThreadId) return -1;
  if (b[0] === currentThreadId) return 1;
  return b[1].conversationId - a[1].conversationId;
}
