import { MAX_SEARCH_LIMIT, type SearchHit, type ThreadItem } from "../../contracts/chat/index.ts";
import { valueOf } from "../../contracts/gateway/index.ts";
import { pause } from "../../lib/retry/index.ts";
import { parseSearchTerms } from "../../lib/text/index.ts";
import { Down, problemOf } from "../network/index.ts";
import { amongNewest, type Holdings } from "./holdings.ts";
import { placeOfThread } from "./model.ts";
import type { Moves } from "./moves.ts";
import type { Store } from "./store.ts";

const PAUSE_MS = 250;
const AROUND = 60;

export interface Searching {
  search(query: string): void;
  closeSearch(): void;
  openHit(hit: SearchHit): void;
  stop(): void;
}

export function createSearching(store: Store, held: Holdings, moves: Moves, sendMs: number): Searching {
  let asking: AbortController | undefined;
  let opening: AbortController | undefined;

  const stopAsking = (): void => {
    asking?.abort();
    asking = undefined;
  };

  async function ask(query: string, stopped: AbortSignal): Promise<void> {
    try {
      const { chat } = store.model();
      if (chat.state === "down") throw new Down(chat.why);
      const hits = valueOf(await held.chat.calls.search(query, MAX_SEARCH_LIMIT, AbortSignal.any([stopped, AbortSignal.timeout(sendMs)])));
      if (!stopped.aborted) store.set({ search: { query, hits, problem: undefined } });
    } catch (error) {
      if (!stopped.aborted) store.set({ search: { query, hits: undefined, problem: problemOf(error) } });
    }
  }

  async function aroundOf(threadId: string, seq: number, stopped: AbortSignal): Promise<ThreadItem[] | undefined> {
    try {
      const answer = await held.chat.calls.around(threadId, seq, AROUND, AbortSignal.any([stopped, AbortSignal.timeout(sendMs)]));
      return answer.kind === "done" ? answer.value : undefined;
    } catch {
      return undefined;
    }
  }

  return {
    search(query) {
      stopAsking();
      const before = store.model().search;
      const found = parseSearchTerms(query).length > 0;
      store.set({ search: { query, hits: found ? before?.hits : undefined, problem: undefined } });
      if (!found) return;
      const asked = new AbortController();
      asking = asked;
      void pause(PAUSE_MS, asked.signal).then(() => {
        if (!asked.signal.aborted) void ask(query, asked.signal);
      });
    },
    closeSearch() {
      stopAsking();
      if (store.model().search !== undefined) store.set({ search: undefined });
    },
    openHit(hit) {
      const { threadId, id, seq } = hit.message;
      const place = placeOfThread(store.model(), threadId);
      if (place === undefined) return;
      opening?.abort();
      const reading = new AbortController();
      opening = reading;
      moves.openAt(place, threadId, { message: id, seq });
      void aroundOf(threadId, seq, reading.signal).then((messages) => {
        const open = held.thread();
        if (reading.signal.aborted || store.model().open.item?.at?.message !== id || open?.id !== threadId) return;
        if (messages !== undefined) {
          open.around = { at: id, messages };
          store.changed();
        } else if (!amongNewest(open, id)) moves.latest();
      });
    },
    stop() {
      stopAsking();
      opening?.abort();
      opening = undefined;
    },
  };
}
