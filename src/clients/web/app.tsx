/*
 * The page: the three levels laid out for the width it has, the address that
 * follows what is open, and the keys. It reads the views and calls the
 * state's moves, and holds only what a page has: which level is in front, the
 * tab and the file open, what is folded, what is shown in full, and the time
 * of day.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { compareShrimpy, linksWith } from "../../contracts/gateway/index.ts";
import { SHRIMPY_VERSION } from "../../lib/version/index.ts";
import { type Mode, WOOLS } from "../look/index.ts";
import type { LinkStatus } from "../network/index.ts";
import {
  agentEntries,
  agentNameOf,
  type ClientState,
  draftKey,
  harnessOf,
  type Item,
  type Model,
  type Place,
  placeKey,
  placeOfThread,
  sidesOf,
  writtenInOpen,
} from "../state/index.ts";
import {
  type AgentTab,
  agentsLevel,
  browserLabel,
  type FileRow,
  type Hit,
  type InFull,
  listLevel,
  messageLinks,
  type MessageRow,
  modelLines,
  nextTry,
  nothingOpen,
  pageLevel,
  type Row,
  searchLevel,
  type SectionName,
  SECTIONS,
  sessionLevel,
  tabHolding,
  threadLevel,
  windowTitle,
  writeTo,
} from "../view/index.ts";
import { addressOf, homeFileOf, type Route, routeOf, upFrom } from "./address.ts";
import { backLabel, entryState, queryOf, targetOf, type BackTarget, withQuery } from "./back.ts";
import { Files, fileSource, Viewer } from "./attached.tsx";
import { setCount } from "./badge.ts";
import { type Home, homeAt, NO_HOME, type Seek, useHome } from "./browse.tsx";
import type { Waiting } from "./composer.tsx";
import { ListView } from "./list.tsx";
import { Glyph } from "./marks.tsx";
import { PageView } from "./page.tsx";
import type { MessageHome } from "./prose.tsx";
import { edgeOf, GROUND_OF, layoutOf, type Lists, listsAt, notesOnShow, onPhone, onShow } from "./panes.ts";
import { askPush, onTapped, type Push, startPush } from "./push.ts";
import { Rail } from "./rail.tsx";
import { SearchView } from "./search.tsx";
import type { StillOpen } from "./still.tsx";
import { Empty, ReloadOffer, ThreadView } from "./thread.tsx";
import { WatchView } from "./watch.tsx";
import { CONTROLS, FOLD, keyHints, NEW_THREAD_KEY, pageOutOfDate, PICK_RESULT, SELF, UNFOLD } from "./words.ts";

/** When the page next tries to reach the gateway, as the pauses it gives the link say. */
export interface Retry {
  /** The moment of the next try, in milliseconds since the epoch, or undefined while none waits. */
  at(): number | undefined;
  subscribe(listener: () => void): () => void;
}

const CLOSED_STILL: StillOpen = { queued: false, proc: false, wait: false, trig: false };

/** What only the page holds. */
interface PageState {
  /** Which level is in front: agents and rooms, the open list, or what is open in it. */
  level: 1 | 2 | 3;
  /** The tab on show of an agent's list. */
  tab: AgentTab;
  /** The agent's page is in front, where a thread would be: on a phone it has a level of its own. */
  onPage: boolean;
  home: Home;
  inFull: InFull;
  /** Which rows of the thread's `.still` block are opened in place. */
  stillOpen: StillOpen;
  /** The agent whose work is open where several work in a thread. */
  work: string | undefined;
  /** The open thread's menu is open. */
  menu: boolean;
  /** The open thread's name is an input where it stands. */
  naming: boolean;
  /** The list whose archived threads are open in place, by `placeKey`. Another list opens with its own shut. */
  archived: string | undefined;
}

/** What the person chose last on this device, kept for the next time the page opens. */
function kept<T extends string>(name: string, fallback: T, allowed: readonly T[]): T {
  const value = stored(name);
  return allowed.find((each) => each === value) ?? fallback;
}

function keptAll<T extends string>(name: string, allowed: readonly T[]): Set<T> {
  const values = (stored(name) ?? "").split(",");
  return new Set(allowed.filter((each) => values.includes(each)));
}

function stored(name: string): string | null {
  try {
    return localStorage.getItem(`shrimpy-${name}`);
  } catch {
    return null;
  }
}

function keep(name: string, value: string): void {
  try {
    localStorage.setItem(`shrimpy-${name}`, value);
  } catch {
    // A browser that keeps nothing for the page forgets the choice when it closes.
  }
}

/** Where the page keeps what the gateway ran when it turned the page away and the page reloaded for it, for the tab's life. */
const RELOADED_FOR = "shrimpy-reloaded-for";

/**
 * Reload the page when the gateway turns it away for the release it runs,
 * since the gateway serves the page of its own release. A gateway that turns
 * the reloaded page away too is not reloaded for again until it lets the page
 * in, so a refusal a reload doesn't fix can't loop.
 */
function useReloadForRelease(gateway: LinkStatus): void {
  useEffect(() => {
    try {
      if (gateway.state === "up") return sessionStorage.removeItem(RELOADED_FOR);
      if (gateway.why.kind !== "refused" || linksWith(gateway.why.versions)) return;
      const theirs = JSON.stringify(gateway.why.versions);
      if (sessionStorage.getItem(RELOADED_FOR) === theirs) return;
      sessionStorage.setItem(RELOADED_FOR, theirs);
    } catch {
      // A browser that keeps nothing for the page could reload without end, so it shows the refusal instead.
      return;
    }
    location.reload();
  }, [gateway]);
}

/**
 * The state's model, drawn again at each change. What changed between the
 * first drawing and listening, as the link coming up while the page is first
 * drawn does, is taken when listening starts.
 */
function useModel(state: ClientState): Model {
  const [model, setModel] = useState(() => state.model());
  useEffect(() => {
    setModel(state.model());
    return state.subscribe(setModel);
  }, [state]);
  return model;
}

/** The moment it is, a new one each second while `often`, and each half minute otherwise. */
function useNow(often: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), often ? 1000 : 30_000);
    return () => clearInterval(timer);
  }, [often]);
  return now;
}

/** How wide the element `ref` holds is, as it changes. */
function useWidth(ref: { readonly current: HTMLElement | null }): number {
  const [width, setWidth] = useState(innerWidth);
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const seen = new ResizeObserver(([entry]) => {
      const size = entry?.contentBoxSize[0]?.inlineSize;
      if (size !== undefined) setWidth(size);
    });
    seen.observe(element);
    return () => seen.disconnect();
  }, [ref]);
  return width;
}

/** Whether the page is on show, as the browser says. */
function useVisible(): boolean {
  const [visible, setVisible] = useState(document.visibilityState === "visible");
  useEffect(() => {
    const seen = (): void => setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", seen);
    return () => document.removeEventListener("visibilitychange", seen);
  }, []);
  return visible;
}

const samePlace = (a: Place | undefined, b: Place | undefined): boolean => a?.kind === b?.kind && a?.id === b?.id;

/** The key of the thread pane, which is rebuilt only for another thread: a new thread keeps its pane, and its input, once it exists. */
const paneKey = (item: Item): string => (item.start === undefined ? draftKey(item) : `${placeKey(item.place)}\nstart ${String(item.start)}`);

/** Where the page is, from what the state has open and the level in front. */
function routeNow(model: Model, page: PageState): Route {
  const { list, item } = model.open;
  if (page.level >= 2 && model.search !== undefined) {
    return { kind: "search", thread: page.level === 3 && item?.thread !== undefined ? { id: item.thread, view: item.side !== undefined } : undefined };
  }
  if (page.level === 1 || list === undefined) return { kind: "agents" };
  const { file } = page.home;
  if (page.level === 3 && file !== undefined && list.kind === "agent") return { kind: "list", list, tab: page.tab, shown: { kind: "file", path: file.path } };
  if (page.level === 3 && page.onPage && list.kind === "agent") return { kind: "list", list, tab: page.tab, shown: { kind: "page" } };
  if (page.level === 2 || item === undefined) return { kind: "list", list, tab: page.tab, shown: undefined };
  return { kind: "list", list, tab: page.tab, shown: { kind: "thread", thread: item.thread, view: item.side !== undefined } };
}

/** Whether a route opens an agent's page. */
const pageIn = (route: Route): boolean => route.kind === "list" && route.shown?.kind === "page";

/** What a route puts in front of the page's own state: its level, the tab, the page, and the home with the file it opens. */
function frontOf(route: Route, before: PageState, seek?: Seek): Pick<PageState, "level" | "tab" | "onPage" | "home"> {
  return {
    level: levelOf(route),
    tab: route.kind === "list" ? route.tab : before.tab,
    onPage: pageIn(route),
    home: homeAt(route, before.home, seek),
  };
}

/** The level a route puts in front. */
function levelOf(route: Route): PageState["level"] {
  if (route.kind === "agents") return 1;
  if (route.kind === "thread") return 3;
  if (route.kind === "search") return route.thread === undefined ? 2 : 3;
  return route.shown === undefined ? 2 : 3;
}

/** How many of a tool's last lines a brief call shows beside a thread. */
const OUTPUT_LINES = 2;

/** How long a route to a thread waits to learn which channel the thread is in, before it is opened all the same. */
const WAIT_MS = 8000;

/** How long the typing in the search pauses before the browser's history keeps the words. Safari refuses more than 100 changes to the history in 10 seconds. */
const KEEP_MS = 500;

/** What the address names, waiting to be opened, and whether it may still wait to learn where its thread is. */
interface Pending {
  route: Route;
  patient: boolean;
}

const addressBefore = (): string | undefined => (history.state as { up?: string } | null)?.up;

const nearEnd = (scroll: HTMLElement): boolean => scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 48;

/** Whether a row of that kind opens a list: an agent's, a room's, or a channel's only read. */
const opensList = (kind: Row["kind"]): kind is Place["kind"] => kind === "agent" || kind === "room" || kind === "read-only";

/** The member IDs of the agents that are running. */
const runningOf = (model: Model): Set<string> => new Set(agentEntries(model).flatMap((entry) => (entry.running ? [entry.id] : [])));

export function App({ state, retry, refusal }: { state: ClientState; retry: Retry; refusal: string | undefined }) {
  const model = useModel(state);
  useReloadForRelease(model.gateway);
  const [viewing, setViewing] = useState<FileRow | undefined>(undefined);
  const [page, setPage] = useState<PageState>(() => {
    const route = routeOf(location.pathname);
    const start: PageState = {
      level: 1,
      tab: "chat",
      onPage: false,
      home: NO_HOME,
      inFull: { toolCalls: false, thinking: false },
      stillOpen: CLOSED_STILL,
      work: undefined,
      menu: false,
      naming: false,
      archived: undefined,
    };
    return { ...start, ...frontOf(route, start) };
  });
  const [mode, setMode] = useState<Mode>(() => kept("mode", matchMedia("(prefers-color-scheme: light)").matches ? "day" : "dusk", ["dusk", "day"]));
  // The two lists folded into a strip of sigils, and brought back over the thread for a moment.
  const [folding, setFolding] = useState<Lists>(() => kept("fold", "open", ["open", "folded"]));
  const [shut, setShut] = useState<ReadonlySet<SectionName>>(() => keptAll("shut", SECTIONS));
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set(stored("groups")?.split("\n")));
  const [only, setOnly] = useState<string[]>([]);
  const [nextAt, setNextAt] = useState(retry.at());
  useEffect(() => {
    setNextAt(retry.at());
    return retry.subscribe(() => setNextAt(retry.at()));
  }, [retry]);
  const visible = useVisible();
  const [push, setPush] = useState<Push>("none");
  useEffect(() => {
    void startPush().then(setPush);
  }, []);
  const stale = model.gateway.state === "down" && model.listing !== undefined;
  const now = useNow(stale);
  const drafts = useMemo(() => state.drafts<string>(), [state]);
  const trays = useMemo(() => state.drafts<Waiting[]>(), [state]);
  const files = useMemo(() => fileSource(state), [state]);
  const app = useRef<HTMLDivElement>(null);

  // What the address names, until the state has it open: the address the page was opened at, or went Back or Forward
  // to, which may wait a while to learn where a thread is, or what the person chose, which never waits.
  const [pending, setPending] = useState<Pending | undefined>(() => ({ route: routeOf(location.pathname), patient: true }));
  // The next change of address is one the person made, which Back undoes.
  const pushing = useRef(false);
  // The next Back is the app's own, up a level, which keeps what is typed in an open search.
  const goingUp = useRef(false);
  // Back target for the current file-viewer entry, read from history.state.
  const [backTarget, setBackTarget] = useState<BackTarget | undefined>(() => targetOf(history.state));

  /** Open what `route` names, a list and what is shown in it, as far as the state can yet: true once it has. */
  const settle = (route: Extract<Route, { kind: "list" }>, waited: boolean): boolean => {
    const { list, shown } = route;
    // A thread from an agent's list is opened once its channel is known, so that it is opened in the channel it is in.
    if (shown?.kind === "thread" && shown.thread !== undefined && list.kind === "agent" && placeOfThread(state.model(), shown.thread) === undefined && !waited) {
      return false;
    }
    const { open } = state.model();
    // Atomic open when jumping straight to an agent's thread, avoiding an intermediate close.
    if (shown?.kind === "thread" && shown.thread !== undefined && list.kind === "agent") {
      if (!samePlace(open.list, list) || open.item?.thread !== shown.thread) state.openFrom(list.id, shown.thread);
    } else {
      if (!samePlace(open.list, list)) {
        if (list.kind === "agent") state.selectAgent(list.id);
        else if (list.kind === "room") state.selectRoom(list.id);
        else state.selectReadOnly(list.id);
      }
      const { item } = state.model().open;
      // The agent's page, and a file of its home, stand where a thread would while none is open.
      if (shown?.kind === "page" || shown?.kind === "file") {
        if (item !== undefined) state.closeItem();
        return true;
      }
      if (shown?.kind !== "thread") return true;
      if (shown.thread === undefined) {
        if (item === undefined || item.thread !== undefined) state.startThread();
        return true;
      }
      if (item === undefined || item.thread !== shown.thread) state.openThread(shown.thread);
    }
    const side = (): boolean => state.model().open.item?.side !== undefined;
    if (side() === shown.view) return true;
    // The conversation comes back at once, as the thread opened afresh, or at the message a search opened it at. An
    // agent's view is on show once an agent has a session behind the thread to show, the agent whose list it is first.
    if (!shown.view && state.model().open.item?.at === undefined) state.openThread(shown.thread);
    else if (!shown.view) {
      for (let left = sidesOf(state.model()).length + 1; left > 0 && side(); left -= 1) state.turnOver();
    } else if (sidesOf(state.model()).length > 0) state.turnOver();
    return side() === shown.view || waited;
  };

  // A route that may wait waits a while, and is then opened all the same.
  useEffect(() => {
    if (pending?.patient !== true) return;
    const timer = setTimeout(() => setPending((nowPending) => (nowPending === pending ? { ...nowPending, patient: false } : nowPending)), WAIT_MS);
    return () => clearTimeout(timer);
  }, [pending]);

  // What the address names is opened each time the model changes, once the state knows enough to open it. This and the
  // address below are layout effects, so that a move is finished before the next key or click. An effect that waits for
  // the paint could run once the next move has started, and undo it or keep it out of the browser's history.
  useLayoutEffect(() => {
    if (pending === undefined) return;
    const { route, patient } = pending;
    if (route.kind === "search") {
      if (state.model().search === undefined) state.search(queryOf(history.state));
    } else if (state.model().search !== undefined) state.closeSearch();
    const thread = route.kind === "thread" ? { id: route.thread, view: false } : route.kind === "search" ? route.thread : undefined;
    if (thread !== undefined) {
      // A thread by its ID alone is opened in its list, once chat says which channel it is in.
      const list = placeOfThread(state.model(), thread.id);
      if (list === undefined && patient) return;
      if (list === undefined) setPage((before) => ({ ...before, level: route.kind === "search" ? 2 : 1 }));
      else if (!settle({ kind: "list", list, tab: "chat", shown: { kind: "thread", thread: thread.id, view: thread.view } }, !patient)) return;
    } else if (route.kind === "list" && !settle(route, !patient)) {
      return;
    }
    setPending(undefined);
  });

  // Back and Forward go where the address says, and put back what was typed in a search there.
  useEffect(() => {
    const popped = (): void => {
      const route = routeOf(location.pathname);
      const kept = queryOf(history.state);
      if (route.kind === "search" && !goingUp.current && state.model().search?.query !== kept) state.search(kept);
      goingUp.current = false;
      setBackTarget(targetOf(history.state));
      setPending({ route, patient: true });
      setPage((before) => ({ ...before, ...frontOf(route, before), stillOpen: CLOSED_STILL }));
    };
    addEventListener("popstate", popped);
    return () => removeEventListener("popstate", popped);
  }, [state]);

  const here = routeNow(model, page);
  // The level in front follows what the state opens and closes by itself while nothing waits to be opened: it opens the only agent's list, and closes a room deleted while open.
  const listOpen = useRef(model.open.list !== undefined);
  useEffect(() => {
    const open = model.open.list !== undefined;
    if (open && !listOpen.current && pending === undefined && page.level === 1) setPage((before) => ({ ...before, level: 2 }));
    listOpen.current = open;
    const level = levelOf(here);
    if (pending === undefined && level < page.level) setPage((before) => ({ ...before, level }));
  });

  // The address follows what is open: a change the person made is one Back undoes, and any other takes the address's place.
  const address = addressOf(here);
  const query = model.search?.query;
  useLayoutEffect(() => {
    if (pending !== undefined) return;
    const pushNow = pushing.current;
    pushing.current = false;
    if (address === location.pathname) return;
    if (!pushNow) return history.replaceState(history.state, "", address);
    const entry = entryState(here, location.pathname, history.state);
    history.pushState(query === undefined ? entry : withQuery(entry, query), "", address);
  });

  /** Keep what is typed in the search in its entry in the browser's history, for Back and a reload to find. */
  const keepQuery = (): void => {
    const { search } = state.model();
    if (search !== undefined) history.replaceState(withQuery(history.state, search.query), "");
  };
  // The entry loses the words it kept as soon as they change, and keeps the new ones once the typing pauses.
  useLayoutEffect(() => {
    if (query === undefined || pending !== undefined) return;
    const before = queryOf(history.state);
    if (query === before) return;
    if (before !== "") history.replaceState(withQuery(history.state, ""), "");
    const timer = setTimeout(keepQuery, KEEP_MS);
    return () => clearTimeout(timer);
  }, [query, address, pending]);

  // A notification tapped while the page is open opens its thread here.
  const tapped = useRef<(thread: string) => void>(() => undefined);
  useEffect(() => onTapped((thread) => tapped.current(thread)), []);

  // A thread opens its agent's list on the tab that holds it.
  const holding = tabHolding(model);
  const opening = JSON.stringify([model.open.list ?? null, model.open.item?.thread ?? null]);
  useEffect(() => {
    if (holding !== undefined) setPage((before) => (before.tab === holding ? before : { ...before, tab: holding }));
  }, [opening, holding]);

  // The person is looking at a thread while it is in front and the page is on show.
  const looking = visible && page.level === 3 && page.home.file === undefined && !page.onPage && model.open.item !== undefined;
  useEffect(() => state.look(looking), [state, looking]);

  /** Navigate to `route` by pushing a history entry and updating the file-viewer back target. */
  const go = (route: Route, seek?: Seek): void => {
    pushing.current = true;
    keepQuery();
    if (addressOf(route) !== location.pathname) setBackTarget(targetOf(entryState(route, location.pathname, history.state)));
    setPending({ route, patient: false });
    setPage((before) => ({
      ...before,
      ...frontOf(route, before, seek),
      stillOpen: CLOSED_STILL,
      work: undefined,
      menu: false,
      naming: false,
    }));
  };

  /** Navigate up one level (skipping earlier files in the same home when viewing a file). */
  const back = (): void => {
    if (homeFileOf(here) !== undefined && backTarget !== undefined) {
      history.go(-backTarget.steps);
      return;
    }
    const up = upFrom(here);
    if (addressOf(up) === addressOf(here)) return;
    if (addressBefore() === addressOf(up)) {
      goingUp.current = true;
      return history.back();
    }
    setPending({ route: up, patient: false });
    setPage((before) => ({ ...before, ...frontOf(up, before), stillOpen: CLOSED_STILL, menu: false, naming: false }));
  };

  const list = model.open.list;
  const item = model.open.item;
  const startThread = (): void => {
    const place = page.level === 3 && item !== undefined ? item.place : list;
    if (place === undefined || place.kind === "read-only") return;
    go({ kind: "list", list: list ?? place, tab: "chat", shown: { kind: "thread", thread: undefined, view: false } });
    state.startThread(place);
  };

  const at = { now, self: SELF };
  const agents = agentsLevel(model, { ...at, only });
  tapped.current = (thread) => go({ kind: "thread", thread });
  useEffect(() => void setCount(navigator, agents.unread).catch(() => undefined), [agents.unread]);
  const workingAgents = agents.rows.filter((row) => row.kind === "agent" && row.working).length;
  useEffect(() => {
    document.title = windowTitle(workingAgents, agents.unread);
  }, [workingAgents, agents.unread]);
  const listView = page.level >= 2 ? listLevel(model, { ...at, tab: page.tab }) : undefined;
  const searching = model.search !== undefined;
  const searchView = searching && page.level >= 2 ? searchLevel(model, at) : undefined;
  const listAgent = list?.kind === "agent" ? list.id : undefined;
  const reached = listAgent !== undefined && model.agents[listAgent]?.link.state === "up";
  const home = useHome({
    state,
    model,
    at,
    home: page.home,
    change: (changed) => setPage((before) => ({ ...before, home: changed(before.home) })),
    list,
    reached,
    fileInFront: page.level === 3,
    tabOnShow: listView?.ofAgent === true && page.tab === "files" && searchView === undefined,
    go,
    drafts,
  });
  const shownDoc = home.doc;
  const openHome = useRef(home.open);
  openHome.current = home.open;
  const harnessed = Object.keys(model.agents).filter((id) => harnessOf(model, id) !== null).join("\n");
  const homes = useMemo(() => {
    const made = new Map<string, MessageHome | undefined>();
    return (agent: string): MessageHome | undefined => {
      if (made.has(agent)) return made.get(agent);
      const links = messageLinks(model, agent);
      const fresh: MessageHome | undefined =
        links === undefined ? undefined : { links, open: (path, heading) => openHome.current(agent, path, { heading }) };
      made.set(agent, fresh);
      return fresh;
    };
  }, [model.home.index, listAgent, harnessed]);
  const homeOf = (row: MessageRow): MessageHome | undefined => (row.kind === "message" && row.agent ? homes(row.member) : undefined);
  // An agent's page stands where a thread would while none is in front.
  const onPage = !searching && page.level >= 2 && list?.kind === "agent" && shownDoc === undefined && (page.level === 2 || page.onPage || item === undefined);
  const front = page.level === 3 && shownDoc === undefined && !onPage;
  const thread = front ? threadLevel(model, { ...at, inFull: page.inFull, outputLines: OUTPUT_LINES }) : undefined;
  const running = useMemo(() => runningOf(model), [model]);
  const startable = listView?.startable === true;
  const newThread = shownDoc !== undefined ? (startable ? () => home.startAbout(shownDoc.path) : undefined) : thread !== undefined ? (thread.writable ? startThread : undefined) : searchView === undefined && startable ? startThread : undefined;
  const retryLine = stale && nextAt !== undefined && nextAt > now ? nextTry(Math.ceil((nextAt - now) / 1000)) : undefined;

  // Fetch running command output tails whenever the thread's processes drawer is open.
  const openProcKey = page.stillOpen.proc ? (thread?.still.processes ?? []).map((proc) => `${proc.agent}\0${proc.id}`).join("\n") : "";
  useEffect(() => {
    if (openProcKey === "") return;
    const stops = openProcKey.split("\n").flatMap((pair) => {
      const [agentId, procId] = pair.split("\0");
      return agentId === undefined || procId === undefined ? [] : [state.followProcessOutput(agentId, procId)];
    });
    return () => {
      for (const stop of stops) stop();
    };
  }, [state, openProcKey]);

  const agentPage = onPage ? pageLevel(model, at) : undefined;
  const shownPage = agentPage;

  const turnable = thread?.turnable === true;
  const turned = front && item?.side !== undefined;
  const watching = turned ? sessionLevel(model, { ...at, inFull: { toolCalls: true, thinking: true } }) : undefined;

  // Each level says what is not working on it, and the page shows a note once, in the first pane on screen that has
  // it: the rail, the list, then the thread and the agent's view beside it. On a phone each level is on its own.
  const layout = layoutOf(useWidth(app));
  const lists = listsAt(layout, folding);
  const shown = onShow(layout, { level: page.level, turned: watching !== undefined, lists });
  const edge = edgeOf(layout, shown);
  useLayoutEffect(() => {
    document.documentElement.dataset.mode = mode;
    document.documentElement.dataset.edge = edge;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", WOOLS[mode][GROUND_OF[edge]]);
  }, [mode, edge]);
  // The gateway serves the page of its own release, so one newer than the page is taken by reloading, on any level.
  const gatewayRuns = model.listing?.versions?.shrimpy;
  const outOfDate = gatewayRuns !== undefined && (compareShrimpy(gatewayRuns, SHRIMPY_VERSION) ?? 0) > 0 ? pageOutOfDate(gatewayRuns) : undefined;
  const everywhere = (notes: string[]): string[] => (outOfDate === undefined ? notes : [outOfDate, ...notes]);
  const railNotes = everywhere([...(refusal === undefined ? [] : [refusal]), ...agents.notes]);
  const listNotes = searchView !== undefined ? everywhere(searchView.notes) : listView === undefined ? [] : everywhere(listView.notes);
  const said = notesOnShow(shown, {
    rail: railNotes,
    list: listNotes,
    thread:
      thread !== undefined
        ? everywhere(thread.notes)
        : agentPage !== undefined
          ? everywhere(agentPage.notes)
          : shownDoc !== undefined
            ? everywhere(shownDoc.notes)
            : listView !== undefined
              ? listNotes
              : railNotes,
    watch: watching === undefined ? [] : everywhere(watching.notes),
  });

  /** Put the next agent's view of the thread beside it, or over it on a phone, and after the last take it away. */
  const turn = (): void => {
    if (!front || item === undefined || list === undefined) return;
    if (!turned) {
      if (!turnable) return;
      if (searching && item.thread !== undefined) go({ kind: "search", thread: { id: item.thread, view: true } });
      else go({ kind: "list", list, tab: page.tab, shown: { kind: "thread", thread: item.thread, view: true } });
      return;
    }
    const sides = sidesOf(model);
    // After the last agent's view comes the conversation, which is where the views were opened from.
    if (item.side === sides.at(-1)) back();
    else state.turnOver();
  };

  const toggleFold = (): void => {
    setFolding((before) => {
      const next = before === "open" ? "folded" : "open";
      keep("fold", next);
      return next;
    });
  };
  const unpeek = (): void => setFolding((before) => (before === "peeking" ? "folded" : before));

  // Folded, the lists come back over the thread while the pointer or the focus is on them, or at a tap on the strip.
  const over = useRef(false);
  const peekTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const peekIn = (on: boolean, wait: number): void => {
    clearTimeout(peekTimer.current);
    if (lists !== "open") peekTimer.current = setTimeout(() => setFolding((before) => (before === "open" ? before : on ? "peeking" : "folded")), wait);
  };
  const panes = useRef<HTMLDivElement>(null);
  const peeking = {
    onPointerEnter: (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      over.current = true;
      peekIn(true, 90);
    },
    onPointerLeave: (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      over.current = false;
      peekIn(false, 320);
    },
    onFocusIn: () => peekIn(true, 0),
    onFocusOut: (event: FocusEvent) => {
      const next = event.relatedTarget as Node | null;
      const inLists = [...(panes.current?.querySelectorAll(".rail, .list") ?? [])].some((pane) => next !== null && pane.contains(next));
      if (!over.current && !inLists) peekIn(false, 0);
    },
  };

  // The keys: Esc goes back a level, Ctrl+N starts a thread, Ctrl+. puts the agent's view beside the thread or over it,
  // and Ctrl+\ folds the lists.
  const keys = useRef<(event: KeyboardEvent) => void>(() => undefined);
  keys.current = (event) => {
    if (event.key === "Escape" && page.menu) {
      event.preventDefault();
      setPage((before) => ({ ...before, menu: false }));
    } else if (event.key === "Escape" && lists === "peeking") {
      event.preventDefault();
      unpeek();
    } else if (event.key === "Escape" && page.level > 1) {
      event.preventDefault();
      back();
    } else if (event.ctrlKey && event.key === "n" && newThread !== undefined) {
      event.preventDefault();
      newThread();
    } else if (event.ctrlKey && event.key === ".") {
      event.preventDefault();
      turn();
    } else if (event.ctrlKey && event.key === "\\") {
      event.preventDefault();
      toggleFold();
    }
  };
  useEffect(() => {
    const pressed = (event: KeyboardEvent): void => keys.current(event);
    document.addEventListener("keydown", pressed);
    return () => document.removeEventListener("keydown", pressed);
  }, []);

  // A tap anywhere but on the thread's menu, or the button that opens it, shuts the menu.
  useEffect(() => {
    if (!page.menu) return;
    const tappedMenu = (event: PointerEvent): void => {
      if (event.target instanceof Element && event.target.closest('.menu, [aria-haspopup="menu"]') !== null) return;
      setPage((before) => ({ ...before, menu: false }));
    };
    document.addEventListener("pointerdown", tappedMenu);
    return () => document.removeEventListener("pointerdown", tappedMenu);
  }, [page.menu]);

  // What is said in a thread scrolls to its newest unless the person has scrolled up to read, and a thread a search
  // opened scrolls once to the message it found, a third of the way down, and follows its newest from there.
  useLayoutEffect(() => {
    for (const scroll of app.current?.querySelectorAll<HTMLElement>('[data-follow="end"]') ?? []) {
      const hit = scroll.dataset.at === scroll.dataset.scrolled ? null : scroll.querySelector<HTMLElement>(".msg.hit");
      if (hit === null) {
        if (scroll.dataset.near !== "false") scroll.scrollTop = scroll.scrollHeight;
        continue;
      }
      scroll.dataset.scrolled = scroll.dataset.at;
      scroll.scrollTop += hit.getBoundingClientRect().top - scroll.getBoundingClientRect().top - scroll.clientHeight / 3;
      scroll.dataset.near = String(nearEnd(scroll));
    }
  });
  useEffect(() => {
    const seen = (event: Event): void => {
      const scroll = event.target as HTMLElement;
      if (scroll.dataset.follow === "end") scroll.dataset.near = String(nearEnd(scroll));
    };
    const root = app.current;
    root?.addEventListener("scroll", seen, true);
    return () => root?.removeEventListener("scroll", seen, true);
  }, []);

  /** Search for `query` with the search in front, as the person opened it with `/search` or from the rail, over the thread while the lists are folded. */
  const searchFor = (query: string): void => {
    if (lists !== "open") setFolding("peeking");
    go({ kind: "search", thread: undefined });
    state.search(query);
  };

  const openHit = (hit: Hit): void => {
    if (lists !== "open") setFolding("folded");
    state.openHit(hit.hit);
    go({ kind: "search", thread: { id: hit.hit.message.threadId, view: false } });
  };

  const choose = (row: Row): void => {
    const { kind } = row;
    // A list chosen from the strip stays over the thread, for a thread to be chosen from it.
    if (lists !== "open") setFolding(opensList(kind) ? "peeking" : "folded");
    if (opensList(kind)) go({ kind: "list", list: { kind, id: row.id }, tab: "chat", shown: undefined });
    else if (kind === "recent") {
      const place = placeOfThread(state.model(), row.id);
      if (place !== undefined) go({ kind: "list", list: place, tab: "chat", shown: { kind: "thread", thread: row.id, view: false } });
      if (item?.thread === row.id) state.openThread(row.id);
    } else if (list !== undefined) {
      go({ kind: "list", list, tab: page.tab, shown: { kind: "thread", thread: row.id, view: false } });
      // A thread opened again opens afresh, with its conversation on show.
      if (item?.thread === row.id) state.openThread(row.id);
    }
  };

  /** Open a thread from the list of `agentId`, letting `tabHolding` pick chat or observe. */
  const jump = (agentId: string, threadId: string): void => {
    unpeek();
    go({ kind: "list", list: { kind: "agent", id: agentId }, tab: "chat", shown: { kind: "thread", thread: threadId, view: false } });
  };

  const dmAgent = item?.place.kind === "agent" ? item.place.id : undefined;
  const models = useMemo(
    () =>
      dmAgent === undefined
        ? undefined
        : async () => {
            const found = await state.models();
            const defaultModel = state.model().agents[dmAgent]?.defaultModel;
            return found === undefined || defaultModel === undefined ? undefined : modelLines(found, defaultModel, agentNameOf(state.model(), dmAgent));
          },
    [state, dmAgent],
  );

  const openPage = (): void => {
    if (list?.kind === "agent") go({ kind: "list", list, tab: page.tab, shown: { kind: "page" } });
  };

  let pane;
  if (shownDoc !== undefined) {
    const here = routeNow(state.model(), page);
    pane = home.pane({
      notes: said("thread"),
      retry: retryLine,
      startable,
      backLabel: backLabel(backTarget === undefined ? upFrom(here) : routeOf(backTarget.out), (id) => agentNameOf(model, id)),
      back,
      page: openPage,
    });
  } else if (shownPage !== undefined) {
    pane = (
      <PageView
        key={listAgent}
        state={state}
        page={{ ...shownPage, notes: said("thread") }}
        startable={startable}
        small={onPhone(layout)}
        reached={reached}
        retry={retryLine}
        back={back}
        start={startThread}
        choose={(path) => {
          if (listAgent !== undefined) home.open(listAgent, path);
        }}
        jump={jump}
      />
    );
  } else if (front && item !== undefined && thread !== undefined) {
    const key = draftKey(item);
    pane = (
      <ThreadView
        key={paneKey(item)}
        thread={{ ...thread, notes: said("thread") }}
        threadId={item.thread}
        dm={item.place.kind === "agent"}
        stale={model.chat.state === "down"}
        turned={turned}
        retry={retryLine}
        inFull={page.inFull}
        work={page.work}
        stillOpen={page.stillOpen}
        placeholder={writeTo(thread.who)}
        menu={page.menu}
        naming={page.naming}
        composer={{
          drafts,
          trays,
          draftKey: key,
          draftKeyNow: () => state.draftKeyOf(item),
          models,
          // `/rename` alone turns the name into an input, where the thread can be renamed, and `/search` puts the search in front.
          submit: (text, files) => {
            const written = files.length > 0 ? undefined : writtenInOpen(state.model(), text);
            if (written?.do === "name" && thread.nameable) {
              setPage((before) => ({ ...before, menu: false, naming: true }));
              return Promise.resolve(true);
            }
            const sent = state.write(text, files);
            if (written?.do === "search") void sent.then((taken) => taken && searchFor(written.query));
            return sent;
          },
          note: (notice) => state.note(notice),
          keys: keyHints({ newThread: thread.writable, turnOver: turnable }),
        }}
        back={back}
        turn={turn}
        toggleMenu={() => setPage((before) => ({ ...before, menu: !before.menu }))}
        name={(naming, typed) => {
          setPage((before) => ({ ...before, menu: false, naming }));
          if (typed !== undefined) void state.rename(typed);
        }}
        archive={() => {
          setPage((before) => ({ ...before, menu: false }));
          void state.archive(!thread.archived);
        }}
        pin={() => {
          setPage((before) => ({ ...before, menu: false }));
          void state.pin(!thread.pinned);
        }}
        mute={() => {
          setPage((before) => ({ ...before, menu: false }));
          void state.mute(!thread.muted);
        }}
        join={() => void state.joinRoom()}
        latest={() => {
          if (item.thread !== undefined) state.openThread(item.thread);
        }}
        toggleFull={(which) => setPage((before) => ({ ...before, inFull: { ...before.inFull, [which]: !before.inFull[which] } }))}
        toggleStill={(which) => setPage((before) => ({ ...before, stillOpen: { ...before.stillOpen, [which]: !before.stillOpen[which] } }))}
        openWork={(agent) => setPage((before) => ({ ...before, work: agent }))}
        view={setViewing}
        homeOf={homeOf}
        jump={jump}
        killProcess={(agentId, procId) => void state.killProcess(agentId, procId)}
        cancelWatch={(agentId, watchId) => void state.cancelWatch(agentId, watchId)}
        cancelTrigger={(agentId, triggerId) => void state.cancelTrigger(agentId, triggerId)}
        switchTrigger={(agentId, name, on) => void state.switchTrigger(agentId, name, on)}
        stopWorking={() => {
          for (const each of thread.workingAgents) void state.stopSession(each.id);
        }}
      />
    );
  } else {
    // Nothing is open in the thread's place, whatever the state still holds open behind the list in front.
    const words = searchView !== undefined ? PICK_RESULT : (nothingOpen({ open: { list: page.level === 1 ? undefined : list, item: undefined } }, NEW_THREAD_KEY) ?? "");
    pane = <Empty words={words} notes={said("thread")} retry={retryLine} />;
  }

  return (
    <Files.Provider value={files}>
      <ReloadOffer.Provider value={outOfDate}>
        <div
          class="app"
          ref={app}
          data-mode={mode}
          data-panes={shown.panes.join(" ")}
          data-turned={String(watching !== undefined)}
          data-stale={String(stale)}
          data-fold={String(lists !== "open")}
          data-peek={String(lists === "peeking")}
          data-strip={String(shown.strip)}
        >
          <div class="panes" ref={panes}>
            <aside
              class="pane rail"
              {...peeking}
              onClickCapture={(event) => {
                // On a touch screen the first tap on the folded lists' strip brings them back, and chooses nothing.
                if (!shown.strip || lists === "open") return;
                event.preventDefault();
                event.stopPropagation();
                setFolding("peeking");
              }}
            >
              <Rail
                agents={agents}
                running={running}
                current={page.level >= 2 && !searching ? list?.id : undefined}
                thread={front ? item?.thread : undefined}
                searching={searching}
                search={() => searchFor(model.search?.query ?? "")}
                notes={railNotes}
                retry={retryLine}
                me={model.me?.name}
                device={browserLabel(navigator.userAgent)}
                mode={mode}
                corner={
                  <button class="ib fold-btn" type="button" aria-pressed={lists !== "open"} title={lists === "open" ? FOLD : UNFOLD} aria-label={lists === "open" ? FOLD : UNFOLD} onClick={toggleFold}>
                    <Glyph name="panes" />
                  </button>
                }
                footer={
                  push === "ask" ? (
                    <button class="ib" type="button" title={CONTROLS.notify} aria-label={CONTROLS.notify} onClick={() => void askPush().then(setPush, () => setPush("ask"))}>
                      <Glyph name="bell" />
                    </button>
                  ) : null
                }
                shut={shut}
                opened={opened}
                only={only}
                strip={shown.strip}
                choose={choose}
                widen={() => go({ kind: "agents" })}
                toggleGroup={(name) =>
                  setOpened((before) => {
                    const next = new Set(before);
                    if (!next.delete(name)) next.add(name);
                    // A group's name is one line, and can have a comma in it.
                    keep("groups", [...next].join("\n"));
                    return next;
                  })
                }
                toggleShut={(name) =>
                  setShut((before) => {
                    const next = new Set(before);
                    if (!next.delete(name)) next.add(name);
                    keep("shut", [...next].join(","));
                    return next;
                  })
                }
                setOnly={setOnly}
                toggleMode={() =>
                  setMode((before) => {
                    const next = before === "dusk" ? "day" : "dusk";
                    keep("mode", next);
                    return next;
                  })
                }
              />
            </aside>
            <section class="pane list" {...peeking}>
              {searchView !== undefined && (
                <SearchView
                  search={{ ...searchView, notes: said("list") }}
                  current={front ? item?.at?.message : undefined}
                  running={running}
                  retry={retryLine}
                  back={back}
                  type={(query) => state.search(query)}
                  choose={choose}
                  open={openHit}
                />
              )}
              {searchView === undefined && listView !== undefined && (
                <ListView
                  list={{ ...listView, notes: said("list") }}
                  tab={page.tab}
                  archivedOpen={list !== undefined && page.archived === placeKey(list)}
                  current={front ? item?.thread : undefined}
                  retry={retryLine}
                  back={back}
                  start={startThread}
                  open={choose}
                  page={openPage}
                  toggleArchived={() => {
                    if (list === undefined) return;
                    const key = placeKey(list);
                    setPage((before) => ({ ...before, archived: before.archived === key ? undefined : key }));
                  }}
                  setTab={(tab) => setPage((before) => ({ ...before, tab }))}
                  body={home.tab(said("list"), retryLine)}
                />
              )}
            </section>
            <section class="pane thread" onPointerDown={unpeek}>
              {pane}
            </section>
            <section class="pane watch" onPointerDown={unpeek}>
              {watching !== undefined && (
                <WatchView session={{ ...watching, notes: said("watch") }} thread={item?.thread} close={back} show={(agent) => state.showView(agent)} view={setViewing} retry={retryLine} />
              )}
            </section>
          </div>
          {viewing !== undefined && (
            <Viewer row={viewing} close={() => setViewing(undefined)} />
          )}
          {home.viewer}
        </div>
      </ReloadOffer.Provider>
    </Files.Provider>
  );
}
