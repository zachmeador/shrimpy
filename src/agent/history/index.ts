/**
 * Runtime-agnostic history search combining chat search with a runtime-provided
 * local session search callback. Pi's `history` tool lives in `durable.ts`.
 * Must not import Pi or harness internals.
 */
export type { SessionHitSummary } from "./format.ts";
export { DEFAULT_SEARCH_LIMIT, type SearchArgs, searchHistory, type SessionSearch } from "./search.ts";
export { HISTORY_ALL, HISTORY_IN, HISTORY_QUERY } from "./words.ts";
