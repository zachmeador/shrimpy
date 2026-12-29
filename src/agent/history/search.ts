import { MAX_SEARCH_QUERY_LENGTH, MAX_SEARCH_TERMS, type SearchHit } from "../../contracts/chat/index.ts";
import { parseSearchTerms } from "../../lib/text/index.ts";
import { type ChatToolsOptions, type Here, UNREACHABLE } from "../chat-tools/index.ts";
import { callSignal, chatFailure, readableChannels } from "../links/index.ts";
import { formatChatHit, formatSessionHit, type SessionHitSummary } from "./format.ts";
import { resolveSearchScope, type SearchScope } from "./scope.ts";
import * as words from "./words.ts";

export const DEFAULT_SEARCH_LIMIT = 15;

export type SearchArgs = { query?: string | undefined; in?: string | undefined; all?: boolean | undefined; limit?: number | undefined };

/** Callback that searches local agent sessions within `scope`, returning up to `limit` hits matching all `terms`. */
export type SessionSearch = (
  scope: Exclude<SearchScope, { problem: string }>,
  currentThreadId: string | undefined,
  terms: readonly string[],
  limit: number,
) => Promise<SessionHitSummary[]>;

/**
 * Execute a runtime-agnostic `history` search across local sessions (via
 * `sessions`) and chat messages in the resolved scope. Falls back to local-only
 * results with a note when chat is unavailable.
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

  const limit = args.limit ?? DEFAULT_SEARCH_LIMIT;
  const live = options.chat();
  const scope = await resolveSearchScope(args.in, args.all === true, current, live, options, aborted);
  if ("problem" in scope) return scope;
  const sessionHits = await sessions(scope, current?.threadId, terms, limit);

  let chatHits: SearchHit[] = [];
  let chatNote: string | undefined;
  if (live === undefined) {
    if (scope.kind === "channel") return { problem: UNREACHABLE };
    chatNote = words.LOCAL_ONLY;
  } else {
    const signal = callSignal(live, aborted);
    try {
      const request =
        scope.kind === "all"
          ? { query: rawQuery, limit }
          : scope.kind === "channel"
            ? { query: rawQuery, channel: scope.channelId, limit }
            : { query: rawQuery, thread: scope.threadId, limit };
      chatHits = await live.chat.search(request, signal);
    } catch (error) {
      const why = chatFailure(error, live, aborted);
      if ("refused" in why) {
        if (sessionHits.length === 0) return { problem: words.searchRefused(why.refused) };
        chatNote = words.searchRefusedLocalOnly(why.refused);
      } else if (sessionHits.length === 0) {
        return { problem: UNREACHABLE };
      } else {
        chatNote = words.LOST_DURING_SEARCH;
      }
    }
  }

  if (sessionHits.length === 0 && chatHits.length === 0) return { text: words.noMatches(rawQuery, scope.label, chatNote), found: false };

  const sections: string[] = [words.matchesIn(rawQuery, scope.label)];
  if (chatNote !== undefined) sections.push(words.note(chatNote));
  if (sessionHits.length > 0) {
    sections.push("", words.SESSION_HITS, ...sessionHits.map((hit) => formatSessionHit(hit, current?.threadId)));
  }
  if (chatHits.length > 0 && live !== undefined) {
    const channels = readableChannels(live.chat);
    sections.push("", words.CHAT_HITS, ...chatHits.map((hit) => formatChatHit(hit, channels, live.self.id, current?.threadId, terms)));
  }
  return { text: sections.join("\n"), found: true };
}
