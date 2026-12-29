/**
 * Runtime-agnostic history search combining chat search with a runtime-provided
 * local session search callback. Pi's `history` tool lives in `durable.ts`.
 * Must not import Pi or harness internals.
 */
export type { SessionHitSummary } from "./format.ts";
export { DEFAULT_SEARCH_LIMIT, type EntryPlace, type OlderEntries, type SearchArgs, searchHistory, type SessionQuery, type SessionSearch } from "./search.ts";
export { HISTORY_ALL, HISTORY_IN, HISTORY_QUERY, HISTORY_SEARCH_BEFORE } from "./words.ts";
