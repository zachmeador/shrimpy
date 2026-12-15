import { valueOf } from "../../contracts/gateway/index.ts";
import { type ChatCalls, Down } from "../network/index.ts";
import type { Holdings } from "./holdings.ts";
import { mutedIn, type Notice, openThreadOf } from "./model.ts";
import { chatProblem } from "./sending.ts";
import type { Store } from "./store.ts";
import { typedName } from "./written.ts";

type Change = Extract<Notice, { kind: "not-changed" }>["change"];

const MEMBERS_ONLY: readonly Change[] = ["rename", "archive", "unarchive"];

/** Renaming the open thread, archiving it or bringing it back, and pinning or muting it, which post nothing. */
export interface Renaming {
  rename(typed: string): Promise<void>;
  archive(archived: boolean): Promise<void>;
  pin(pinned: boolean): Promise<void>;
  mute(muted: boolean): Promise<void>;
}

/**
 * Renaming, archiving and pinning, each decided on the revision of the thread
 * the person saw, so that chat refuses it once the thread has changed since,
 * and muting, which is the person's own. What chat refuses, or doesn't answer
 * within `sendMs`, is said in a notice.
 */
export function createRenaming(store: Store, held: Holdings, sendMs: number): Renaming {
  /** Ask chat for `kind` of change to the open thread, which `ask` makes with the thread's ID and its revision as the person saw it, and say whether chat made it. */
  async function change(
    kind: Change,
    ask: (calls: ChatCalls, thread: string, revision: number, signal: AbortSignal) => Promise<unknown>,
  ): Promise<boolean> {
    const model = store.model();
    const { item } = model.open;
    const thread = openThreadOf(model);
    // Only a channel's members rename or archive its threads. In a channel the person only reads, which takes being an admin, they may still pin and mute.
    if (thread === undefined || item === undefined || (item.place.kind === "read-only" && MEMBERS_ONLY.includes(kind))) return false;
    const answered = AbortSignal.timeout(sendMs);
    try {
      if (model.chat.state === "down") throw new Down(model.chat.why);
      await ask(held.chat.calls, thread.id, thread.revision, answered);
      return true;
    } catch (error) {
      store.say({ kind: "not-changed", change: kind, problem: chatProblem(error, answered) });
      return false;
    }
  }

  return {
    async rename(typed) {
      const name = typedName(typed);
      // An empty name names nothing, and the name it has already changes nothing.
      if (name === "" || name === openThreadOf(store.model())?.name) return;
      await change("rename", async (calls, thread, revision, signal) => valueOf(await calls.rename(thread, name, revision, signal)));
    },
    async archive(archived) {
      if (openThreadOf(store.model())?.archived === archived) return;
      await change(archived ? "archive" : "unarchive", async (calls, thread, revision, signal) =>
        valueOf(await calls.archive(thread, archived, revision, signal)),
      );
    },
    async pin(pinned) {
      const model = store.model();
      const thread = openThreadOf(model);
      const place = model.open.item?.place;
      if (thread === undefined || place === undefined || (thread.pinned !== null) === pinned) return;
      const made = await change(pinned ? "pin" : "unpin", async (calls, id, revision, signal) => valueOf(await calls.pin(id, pinned, revision, signal)));
      const now = store.model();
      const channel = place.kind === "room" ? now.rooms[place.id] : place.kind === "read-only" ? now.readOnly[place.id] : undefined;
      if (made && !pinned && channel?.channel.kind === "room" && channel.threads.every((each) => each.pinned === null || each.id === thread.id)) {
        store.say({ kind: "no-pin-left", room: channel.channel.name });
      }
    },
    async mute(muted) {
      const thread = openThreadOf(store.model());
      if (thread === undefined || mutedIn(store.model(), thread.id) === muted) return;
      await change(muted ? "mute" : "unmute", async (calls, id, _revision, signal) => valueOf(await calls.mute(id, muted, signal)));
    },
  };
}
