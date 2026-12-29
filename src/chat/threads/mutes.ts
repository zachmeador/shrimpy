import type { Member } from "../../contracts/chat/index.ts";
import { identifier } from "../input/index.ts";
import { refuse } from "../../lib/refusal/index.ts";
import { readableThread } from "./access.ts";
import type { ChatDeps } from "./deps.ts";

export const mutesThreads = (caller: Member): boolean => caller.kind === "person";

export function muteThread(deps: ChatDeps, caller: Member, thread: string, muted: boolean): null {
  if (!mutesThreads(caller)) refuse("Only a person mutes threads.");
  const threadId = identifier(thread, "thread");
  deps.store.transaction((tx) => {
    tx.muteThread(caller.id, readableThread(tx, deps, caller, threadId).thread, muted);
  });
  return null;
}
