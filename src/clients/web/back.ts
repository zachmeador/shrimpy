/*
 * Back-button navigation for the web client. From a file in an agent's home,
 * Back jumps past other files viewed in the same home to the last non-file
 * page, moving through existing history entries via `history.go` so browser
 * Back/Forward stays consistent without loops. The search closes when something
 * else is opened from it, so its entry keeps what is typed for Back to find
 * again.
 */
import { LABELS } from "../view/index.ts";
import { homeFileOf, type Route, routeOf } from "./address.ts";
import { CONTROLS, backFrom, backTo } from "./words.ts";

/** Back target stored in `history.state` for file-viewer entries: destination URL and step count. */
export interface BackTarget {
  out: string;
  steps: number;
}

/**
 * Compute the `history.state` payload for a new navigation entry.
 * For files in an agent's home, carry forward the last non-file entry from the
 * same home and increment `steps`; for other routes, record `prev` as `up`.
 */
export function entryState(here: Route, prev: string, before: unknown): { up?: string; out?: string; steps?: number } {
  const file = homeFileOf(here);
  if (file === undefined) return { up: prev };
  const kept = targetOf(before);
  const prevFile = homeFileOf(routeOf(prev));
  if (prevFile !== undefined && prevFile.agent === file.agent && kept !== undefined) return { out: kept.out, steps: kept.steps + 1 };
  return { out: prev, steps: 1 };
}

/** Extract the stored `BackTarget` from a `history.state` value, if present. */
export function targetOf(state: unknown): BackTarget | undefined {
  const entry = state as { out?: string; steps?: number } | null;
  return entry?.out !== undefined && entry.steps !== undefined ? { out: entry.out, steps: entry.steps } : undefined;
}

/** The `history.state` of a search entry, with what is typed in it. */
export const withQuery = (state: unknown, query: string): object => ({ ...(state as object | null), query });

/** Extract the query kept in a search entry's `history.state`, empty when there is none. */
export const queryOf = (state: unknown): string => (state as { query?: string } | null)?.query ?? "";

/** Display basename for a home path, preserving a trailing slash on folders. */
const leafOf = (path: string): string =>
  path === "" ? LABELS.home : `${path.replace(/\/$/, "").split("/").at(-1) ?? path}${path.endsWith("/") ? "/" : ""}`;

/** Accessible label for the Back button given its target route and an agent name lookup. */
export function backLabel(route: Route, agentName: (agent: string) => string): string {
  if (route.kind === "agents") return CONTROLS.backToAgents;
  if (route.kind === "search") return route.thread === undefined ? CONTROLS.back : CONTROLS.backToConversation;
  if (route.kind === "list" && route.list.kind === "agent") {
    const name = agentName(route.list.id);
    const { shown, tab } = route;
    if (shown?.kind === "page") return backFrom("page", name);
    if (shown?.kind === "thread") return CONTROLS.backToConversation;
    if (shown?.kind === "file") return backTo(leafOf(shown.path));
    return tab === "files" ? backFrom("files", name) : backFrom("threads", name);
  }
  if (route.kind === "thread") return CONTROLS.backToConversation;
  return CONTROLS.back;
}
