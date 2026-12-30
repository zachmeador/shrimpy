/*
 * Where the page is, as its address says it: how far in, whose list, and what
 * in it, so that a thread can be linked to, a reload opens it again, and Back
 * goes where it was. An address is a path, one part to each step:
 *
 *   /                                      agents and rooms
 *   /agents/<id>, /rooms/<id>, /reading/<id>   a list: an agent's, a room's, a channel only read
 *   …/observe, …/files                      an agent's other tabs
 *   …/page                                  an agent's page
 *   …/home/<path>, …/home/<path>/            a file of its home, and a folder
 *   …/threads/<id>, …/threads/<id>/view     a thread, and the agent's view of it
 *   …/new                                   a thread not started yet
 *   /threads/<id>                           a thread by its ID alone, as a notification opens it
 *   /search                                 the search of agents and messages
 *   /search/threads/<id>, …/view            a thread it opened, and the agent's view of it
 */
import type { Place } from "../state/index.ts";
import type { AgentTab } from "../view/index.ts";

/** What is on show beside a list. A thread's address doesn't name the tab of an agent's list, since the thread opens the tab that holds it. */
type Shown =
  /** A thread, or a new one with no ID yet, and whether the agent's view of it is on show. */
  | { kind: "thread"; thread: string | undefined; view: boolean }
  /** The agent's page, which stands where a thread would. */
  | { kind: "page" }
  /** A file of the agent's home, by its path there, where its page was. */
  | { kind: "file"; path: string };

export type Route =
  | { kind: "agents" }
  | { kind: "list"; list: Place; tab: AgentTab; shown: Shown | undefined }
  /** A thread whose list is not known yet: the page finds it, and its address becomes the thread's in that list. */
  | { kind: "thread"; thread: string }
  | { kind: "search"; thread: { id: string; view: boolean } | undefined };

const LISTS: Record<Place["kind"], string> = { agent: "agents", room: "rooms", "read-only": "reading" };

/** Return the agent ID and home path if `route` points to an agent home file. */
export function homeFileOf(route: Route): { agent: string; path: string } | undefined {
  return route.kind === "list" && route.list.kind === "agent" && route.shown?.kind === "file" ? { agent: route.list.id, path: route.shown.path } : undefined;
}

/** Parent route one level up: watch view -> thread, home file -> files tab, thread/page -> list or search, list/search -> agents. */
export function upFrom(route: Route): Route {
  if (route.kind === "search") return route.thread === undefined ? { kind: "agents" } : { kind: "search", thread: route.thread.view ? { ...route.thread, view: false } : undefined };
  if (route.kind !== "list") return { kind: "agents" };
  const { shown } = route;
  if (shown === undefined) return { kind: "agents" };
  if (shown.kind === "thread" && shown.view) return { ...route, shown: { ...shown, view: false } };
  if (shown.kind === "file") return { ...route, tab: "files", shown: undefined };
  return { ...route, shown: undefined };
}

const part = (text: string): string => encodeURIComponent(text);

/** The address of `route`. */
export function addressOf(route: Route): string {
  if (route.kind === "agents") return "/";
  if (route.kind === "thread") return `/threads/${part(route.thread)}`;
  if (route.kind === "search") return route.thread === undefined ? "/search" : `/search/threads/${part(route.thread.id)}${route.thread.view ? "/view" : ""}`;
  const base = `/${LISTS[route.list.kind]}/${part(route.list.id)}`;
  const { shown } = route;
  if (shown === undefined) return route.tab === "chat" ? base : `${base}/${route.tab}`;
  switch (shown.kind) {
    case "thread":
      return shown.thread === undefined ? `${base}/new` : `${base}/threads/${part(shown.thread)}${shown.view ? "/view" : ""}`;
    case "page":
      return `${base}/page`;
    case "file":
      return `${base}/home/${shown.path.split("/").map(part).join("/")}`;
  }
}

/** The route an address stands for: agents and rooms, for one the page doesn't know. */
export function routeOf(address: string): Route {
  let parts: string[];
  try {
    parts = address.split("/").filter((each) => each !== "").map(decodeURIComponent);
  } catch {
    return { kind: "agents" };
  }
  const [first, id, step, ...rest] = parts;
  if (first === "threads" && id !== undefined && step === undefined) return { kind: "thread", thread: id };
  if (first === "search" && id === undefined) return { kind: "search", thread: undefined };
  if (first === "search" && id === "threads" && step !== undefined) return { kind: "search", thread: { id: step, view: rest[0] === "view" } };
  const kind = (Object.keys(LISTS) as Place["kind"][]).find((each) => LISTS[each] === first);
  if (kind === undefined || id === undefined) return { kind: "agents" };
  const list: Place = { kind, id };
  const chat = { kind: "list", list, tab: "chat" } as const;
  if (step === undefined) return { ...chat, shown: undefined };
  if (kind === "agent" && (step === "observe" || step === "files")) return { ...chat, tab: step, shown: undefined };
  if (kind === "agent" && step === "page") return { ...chat, shown: { kind: "page" } };
  if (kind === "agent" && step === "home")
    return {
      ...chat,
      tab: "files",
      shown: { kind: "file", path: rest.length === 0 ? "" : `${rest.join("/")}${address.endsWith("/") ? "/" : ""}` },
    };
  if (step === "new" && kind !== "read-only") return { ...chat, shown: { kind: "thread", thread: undefined, view: false } };
  const [named, more] = rest;
  if (step === "threads" && named !== undefined) return { ...chat, shown: { kind: "thread", thread: named, view: more === "view" } };
  return { ...chat, shown: undefined };
}
