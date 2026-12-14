import { type Item, type Place, placeKey } from "./model.ts";

export const draftKey = (item: Pick<Item, "place" | "thread">): string => `${placeKey(item.place)}\n${item.thread ?? "new"}`;

export interface Drafting {
  drafts<D>(): Map<string, D>;
  started(place: Place, threadId: string): void;
}

export function createDrafting(): Drafting {
  const kept: Map<string, unknown>[] = [];
  return {
    drafts<D>() {
      const drafts = new Map<string, D>();
      kept.push(drafts);
      return drafts;
    },
    started(place, threadId) {
      const from = draftKey({ place, thread: undefined });
      const to = draftKey({ place, thread: threadId });
      for (const drafts of kept) {
        if (!drafts.has(from) || drafts.has(to)) continue;
        drafts.set(to, drafts.get(from));
        drafts.delete(from);
      }
    },
  };
}
