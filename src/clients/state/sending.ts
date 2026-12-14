import { type FileToSend, MAX_ATTACHED_BYTES, MAX_ATTACHMENTS, sendFile } from "../../contracts/chat/index.ts";
import { valueOf } from "../../contracts/gateway/index.ts";
import { Down, type Problem, problemOf } from "../network/index.ts";
import type { Drafting } from "./drafts.ts";
import type { Holdings } from "./holdings.ts";
import { type AgentEntry, agentEntries, type Model, type Notice, type Place, placeKey } from "./model.ts";
import type { Moves } from "./moves.ts";
import type { Store } from "./store.ts";

/** Starting a thread, and saying something in the open thread or in a new one. */
export interface Sending {
  /** Start a thread in `place`, or with the agent or in the room whose list is open. It comes to be with its first message. */
  startThread(place: Place | undefined): void;
  /**
   * Say something in the open thread, or in a new one, with `files`, and say
   * whether it was sent. The person's draft is theirs to put back when it was
   * not. Sending the same again sends only what chat lacks of the files.
   */
  send(text: string, files?: readonly FileToSend[]): Promise<boolean>;
}

/** What went wrong with a change asked of chat: `error`, or that chat did not answer before `answered` ran out. */
export const chatProblem = (error: unknown, answered: AbortSignal): Problem =>
  problemOf(answered.aborted ? new Down({ kind: "unreachable", message: "the chat server did not answer" }) : error);

/** The agent on the roster with member ID `id`. */
function rosterAgent(model: Model, id: string): AgentEntry {
  const found = agentEntries(model).find((entry) => entry.id === id);
  if (found === undefined) throw new Error(`${id} is not on the roster.`);
  return found;
}

/**
 * Sending, which waits `sendMs` for the chat server before it says a message
 * was not sent. Sending the same again after a failure is the same message, in
 * the same new thread, so that nothing is posted twice.
 */
export function createSending(store: Store, held: Holdings, moves: Moves, drafting: Drafting, sendMs: number): Sending {
  // The thread a person started and could not send a first message in, so that trying again does not make another.
  let started: { place: string; threadId: string } | undefined;
  // The message being sent, so that sending the same again after a failure is the same message.
  let pending: { threadId: string; text: string; requestId: string; files: readonly FileToSend[]; uploads: string[] } | undefined;
  // Which new thread is open, so that a first message that arrives late does not open it over something else.
  let newThreads = 0;
  const startsIn = new Map<string, number>();
  const startsOf = (place: Place): number => startsIn.get(placeKey(place)) ?? 0;

  /**
   * The ID of the channel a new thread goes in: the person's DM with the agent,
   * which is made if they have none, or the room, which a client never makes.
   */
  async function channelOf(place: Exclude<Place, { kind: "read-only" }>, signal: AbortSignal): Promise<string> {
    const model = store.model();
    if (place.kind === "room") {
      if (model.rooms[place.id] === undefined) throw new Error("You are not in that room.");
      return place.id;
    }
    const dm = model.dms[place.id];
    if (dm !== undefined) return dm.channel.id;
    return valueOf(await held.chat.calls.openDm(rosterAgent(model, place.id).id, signal)).id;
  }

  /** The thread a message in `place` goes in: the open one, the new one it was tried in before, or one made now. */
  async function threadIn(place: Exclude<Place, { kind: "read-only" }>, open: string | undefined, signal: AbortSignal): Promise<string> {
    const threadId = open ?? (started?.place === placeKey(place) ? started.threadId : undefined);
    if (threadId !== undefined) return threadId;
    const channelId = await channelOf(place, signal);
    const made = valueOf(await held.chat.calls.createThread(channelId, null, signal)).id;
    started = { place: placeKey(place), threadId: made };
    return made;
  }

  return {
    startThread(place) {
      newThreads += 1;
      started = undefined;
      const at = moves.start(place);
      if (at !== undefined) startsIn.set(placeKey(at), startsOf(at) + 1);
    },
    async send(text, files = []) {
      const { item } = store.model().open;
      if (item === undefined) return false;
      const { place } = item;
      // The chat server refuses a write in a channel the person only reads, so nothing is asked of it.
      if (place.kind === "read-only") return false;
      const newThread = newThreads;
      const startsHere = startsOf(place);
      // A chat server that has stopped answering must not leave the message in limbo. Sending it again is safe either way.
      let answered = AbortSignal.timeout(sendMs);
      const call = (): AbortSignal => (answered = AbortSignal.timeout(sendMs));
      try {
        const { chat } = store.model();
        if (chat.state === "down") throw new Down(chat.why);
        const threadId = await threadIn(place, item.thread, answered);
        const same = pending?.threadId === threadId && pending.text === text && sameFiles(pending.files, files);
        const message = same && pending !== undefined ? pending : { threadId, text, requestId: crypto.randomUUID(), files, uploads: files.map(() => crypto.randomUUID()) };
        pending = message;
        const sender = {
          upload: async (file: { name: string; mediaType: string; size: number }, request: string) => valueOf(await held.chat.calls.upload(file, request, call())),
          uploadPiece: async (attachment: string, offset: number, data: Uint8Array) =>
            valueOf(await held.chat.calls.uploadPiece(attachment, offset, data, call())),
        };
        const attachments: string[] = [];
        for (const [index, file] of files.entries()) attachments.push(await sendFile(sender, file, message.uploads[index] ?? crypto.randomUUID()));
        valueOf(await held.chat.calls.post(threadId, text, message.requestId, call(), attachments));
        pending = undefined;
        // A message that is sent ends what `/status` read.
        store.endStatus();
        if (item.thread === undefined) {
          started = undefined;
          if (startsOf(place) === startsHere) drafting.started(place, threadId);
          if (newThreads === newThread) moves.started(threadId);
        }
        return true;
      } catch (error) {
        store.say({ kind: "not-sent", problem: chatProblem(error, answered) });
        return false;
      }
    },
  };
}

/** Whether two sets of files are the same ones, in the same order, as a person sending again sends them. */
const sameFiles = (a: readonly FileToSend[], b: readonly FileToSend[]): boolean =>
  a.length === b.length && a.every((file, index) => file === b[index]);

/**
 * Why `file` can't join the files that wait to be sent, `waiting`, or undefined
 * when it can: a message carries `MAX_ATTACHMENTS` files and `MAX_ATTACHED_BYTES`
 * of them at most.
 */
export function notAttachable(waiting: readonly { size: number }[], file: { name: string; size: number }): Notice | undefined {
  if (waiting.length >= MAX_ATTACHMENTS) return { kind: "not-attached", name: file.name, size: file.size, why: "many" };
  const total = waiting.reduce((sum, each) => sum + each.size, file.size);
  return total > MAX_ATTACHED_BYTES ? { kind: "not-attached", name: file.name, size: file.size, why: "big" } : undefined;
}
