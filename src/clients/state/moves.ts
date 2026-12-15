import type { Holdings } from "./holdings.ts";
import { type AgentEntry, type Item, nextSide, NOTHING_READ, type Place, placeKey, placeOf, readOnlyEntries, sidesOf } from "./model.ts";
import type { Store } from "./store.ts";

/**
 * What the person opens: an agent's list or a room's, a thread in it, a new
 * thread, and which side of a thread is on show. Each says what is open, and
 * what is held follows from that.
 */
export interface Moves {
  selectAgent(id: string): void;
  selectChannel(place: Extract<Place, { kind: "room" | "read-only" }>): void;
  /** Open one of the threads of the open list. */
  open(threadId: string): void;
  /** Open a thread from the list of the agent with member ID `agentId`. */
  openFrom(agentId: string, threadId: string): void;
  openAt(list: Place, threadId: string, at: NonNullable<Item["at"]>): void;
  latest(): void;
  /** Close what is open in the open list. */
  close(): void;
  /** Start a thread in `place`, or in the open list's own place when none is given, and say what was opened. It comes to be with its first message. */
  start(place: Place | undefined): Item | undefined;
  /** The new thread numbered `start` came to be as `threadId`, with its first message. If it is still open, it stays open as that thread. */
  started(start: number | undefined, threadId: string): void;
  /** The thread that the new thread numbered `start` came to be as, once it has. */
  threadOf(start: number): string | undefined;
  turnOver(): void;
  /** In a thread, put the view of the agent with member ID `agent` on show, if it is one of its sides. */
  showView(agent: string): void;
  /**
   * With one agent and no room to choose from, open the agent's list, once chat has said which channels the person
   * has, and a new thread in it too when the moves were made to start one there.
   */
  land(entries: AgentEntry[]): void;
}

export function createMoves(store: Store, held: Holdings, startOnLanding = false): Moves {
  let landed = false;
  let starts = 0;
  const startedAs = new Map<number, string>();

  /** Open `item` in the list that is open. */
  const openItem = (item: Item): void => {
    const { list } = store.model().open;
    if (list === undefined) return;
    landed = true;
    store.set({ open: { list, item }, notice: undefined });
  };

  /** Open `list`, which closes what was open in another. The list that is open stays as it is, with what is open in it. */
  const openList = (list: Place): void => {
    landed = true;
    const { open } = store.model();
    if (open.list !== undefined && placeKey(open.list) === placeKey(list)) return;
    store.set({ open: { list, item: undefined }, home: NOTHING_READ, notice: undefined });
  };

  const moves: Moves = {
    selectAgent: (id) => openList({ kind: "agent", id }),
    selectChannel: (place) => openList(place),
    open(threadId) {
      const model = store.model();
      const { list } = model.open;
      if (list === undefined) return;
      // A thread that can't be had says so again when it is opened again.
      const thread = held.thread();
      if (thread?.id === threadId) thread.told = undefined;
      openItem({ kind: "thread", place: placeOf(model, list, threadId), thread: threadId, side: undefined });
    },
    openFrom(agentId, threadId) {
      const model = store.model();
      landed = true;
      const list: Place = { kind: "agent", id: agentId };
      const sameList = model.open.list !== undefined && placeKey(model.open.list) === placeKey(list);
      const thread = held.thread();
      if (thread?.id === threadId) thread.told = undefined;
      store.set({
        open: { list, item: { kind: "thread", place: placeOf(model, list, threadId), thread: threadId, side: undefined } },
        ...(sameList ? {} : { home: NOTHING_READ }),
        notice: undefined,
      });
    },
    openAt(list, threadId, at) {
      landed = true;
      const model = store.model();
      const sameList = model.open.list !== undefined && placeKey(model.open.list) === placeKey(list);
      store.set({
        open: { list, item: { kind: "thread", place: placeOf(model, list, threadId), thread: threadId, side: undefined, at } },
        ...(sameList ? {} : { home: NOTHING_READ }),
        notice: undefined,
      });
    },
    latest() {
      const { open } = store.model();
      const { item } = open;
      if (item?.at === undefined) return;
      store.set({ open: { ...open, item: { ...item, at: undefined } } });
    },
    close() {
      const { list, item } = store.model().open;
      if (list === undefined || item === undefined) return;
      store.set({ open: { list, item: undefined }, notice: undefined });
    },
    start(given) {
      const place = given ?? store.model().open.list;
      // A channel the person only reads takes no new thread.
      if (place === undefined || place.kind === "read-only") return undefined;
      starts += 1;
      const item: Item = { kind: "thread", place, thread: undefined, side: undefined, start: starts };
      openItem(item);
      return item;
    },
    started(start, threadId) {
      if (start !== undefined) startedAs.set(start, threadId);
      const { open } = store.model();
      const { item } = open;
      if (item === undefined || item.thread !== undefined || item.start !== start) return;
      store.set({ open: { ...open, item: { ...item, thread: threadId } }, notice: undefined });
    },
    threadOf: (start) => startedAs.get(start),
    turnOver() {
      const model = store.model();
      const { open } = model;
      const { item } = open;
      if (item?.thread === undefined) return;
      const side = nextSide(model);
      if (side === item.side) return;
      store.set({ open: { ...open, item: { ...item, side } }, notice: undefined });
    },
    showView(agent) {
      const model = store.model();
      const { open } = model;
      const { item } = open;
      if (item?.thread === undefined || item.side === agent || !sidesOf(model).includes(agent)) return;
      store.set({ open: { ...open, item: { ...item, side: agent } }, notice: undefined });
    },
    land(entries) {
      if (landed || held.chat.shown() === undefined || entries.length === 0) return;
      landed = true;
      const model = store.model();
      const [only] = entries;
      const channelsToChoose = Object.keys(model.rooms).length + readOnlyEntries(model).length;
      if (only === undefined || entries.length !== 1 || channelsToChoose !== 0 || model.open.list !== undefined) return;
      moves.selectAgent(only.id);
      if (startOnLanding) moves.start(undefined);
    },
  };
  return moves;
}
