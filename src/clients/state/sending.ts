import { type FileToSend, MAX_ATTACHED_BYTES, MAX_ATTACHMENTS, sendFile } from "../../contracts/chat/index.ts";
import { valueOf } from "../../contracts/gateway/index.ts";
import { Down, type Problem, problemOf } from "../network/index.ts";
import type { Drafting } from "./drafts.ts";
import type { Holdings } from "./holdings.ts";
import { type AgentEntry, agentEntries, type Item, type Model, type Notice, type Place, placeKey } from "./model.ts";
import type { Moves } from "./moves.ts";
import type { Store } from "./store.ts";

/** Starting a thread, and saying something in the open thread or in a new one. */
export interface Sending {
  /** Start a thread in `place`, or with the agent or in the room whose list is open. It comes to be with its first message. */
  startThread(place: Place | undefined): void;
  /**
   * Say something in the open thread, or in a new one, with `files`, and say
   * whether it was sent. Messages in one thread are posted one at a time, in
   * the order they were sent. If one fails, the ones waiting behind it fail
   * too, and resolve before it, latest first, so a client that puts each
   * failed message back ahead of what was typed since keeps them in order.
   * Sending the same again sends only what chat lacks of the files.
   */
  send(text: string, files?: readonly FileToSend[]): Promise<boolean>;
}

/** What went wrong with a change asked of chat: `error`, or that chat did not answer before `answered` ran out. */
export const chatProblem = (error: unknown, answered: AbortSignal): Problem =>
  problemOf(answered.aborted ? new Down({ kind: "unreachable", message: "chat server timed out" }) : error);

/** The agent on the roster with member ID `id`. */
function rosterAgent(model: Model, id: string): AgentEntry {
  const found = agentEntries(model).find((entry) => entry.id === id);
  if (found === undefined) throw new Error(`${id} is not on the roster.`);
  return found;
}

type Writable = Exclude<Place, { kind: "read-only" }>;

/** A message as it was last tried in a thread, so that sending the same again reuses its request IDs. */
interface Tried {
  text: string;
  files: readonly FileToSend[];
  requestId: string;
  uploads: string[];
}

/** A message waiting to be posted, whether it was written in a new thread, and where to say whether it was sent. */
interface Waiting {
  text: string;
  files: readonly FileToSend[];
  fromNew: boolean;
  answer: (sent: boolean) => void;
}

/**
 * The messages for one thread: its ID once chat has made it, the number of the
 * new thread it started as, if it did, what waits to be posted in order, and
 * the last message that failed.
 */
interface Outbox {
  place: Writable;
  thread: string | undefined;
  start: number | undefined;
  waiting: Waiting[];
  tried: Tried | undefined;
}

const emptyOutbox = (place: Writable, thread: string | undefined, start: number | undefined): Outbox => ({ place, thread, start, waiting: [], tried: undefined });

/**
 * Sending, which waits `sendMs` for the chat server before it says a message
 * was not sent. Sending the same again after a failure is the same message, in
 * the same new thread, so that nothing is posted twice.
 */
export function createSending(store: Store, held: Holdings, moves: Moves, drafting: Drafting, sendMs: number): Sending {
  const outboxes = new Map<string, Outbox>();
  const newThreadIn = new Map<string, Outbox>();

  /**
   * The ID of the channel a new thread goes in: the person's DM with the agent,
   * which is made if they have none, or the room, which a client never makes.
   */
  async function channelOf(place: Writable, signal: AbortSignal): Promise<string> {
    const model = store.model();
    if (place.kind === "room") {
      if (model.rooms[place.id] === undefined) throw new Error("Not a member of that room.");
      return place.id;
    }
    const dm = model.dms[place.id];
    if (dm !== undefined) return dm.channel.id;
    return valueOf(await held.chat.calls.openDm(rosterAgent(model, place.id).id, signal)).id;
  }

  /** The outbox for the open item: its thread's, or the new thread's while it has no thread yet. */
  function outboxOf(place: Writable, { thread, start }: Item): Outbox {
    const known = thread === undefined ? newThreadIn.get(placeKey(place)) : outboxes.get(thread);
    if (known !== undefined && (thread !== undefined || known.start === start)) return known;
    const made = emptyOutbox(place, thread, start);
    if (thread === undefined) newThreadIn.set(placeKey(place), made);
    else outboxes.set(thread, made);
    return made;
  }

  /** Make the outbox's new thread in chat, and keep its ID for the messages after it. */
  async function make(outbox: Outbox, signal: AbortSignal): Promise<string> {
    const made = valueOf(await held.chat.calls.createThread(await channelOf(outbox.place, signal), null, signal)).id;
    outbox.thread = made;
    outboxes.set(made, outbox);
    return made;
  }

  /** Post a message in the outbox's thread, making the thread first if it is new, and say what went wrong, if anything. */
  async function post(outbox: Outbox, { text, files, fromNew }: Waiting): Promise<Problem | undefined> {
    // A chat server that has stopped answering must not leave the message in limbo. Sending it again is safe either way.
    let answered = AbortSignal.timeout(sendMs);
    const call = (): AbortSignal => (answered = AbortSignal.timeout(sendMs));
    try {
      const { chat } = store.model();
      if (chat.state === "down") throw new Down(chat.why);
      const threadId = outbox.thread ?? (await make(outbox, answered));
      const { tried } = outbox;
      const same = tried !== undefined && tried.text === text && sameFiles(tried.files, files);
      const message = same ? tried : { text, files, requestId: crypto.randomUUID(), uploads: files.map(() => crypto.randomUUID()) };
      outbox.tried = message;
      const sender = {
        upload: async (file: { name: string; mediaType: string; size: number }, request: string) => valueOf(await held.chat.calls.upload(file, request, call())),
        uploadPiece: async (attachment: string, offset: number, data: Uint8Array) =>
          valueOf(await held.chat.calls.uploadPiece(attachment, offset, data, call())),
      };
      const attachments: string[] = [];
      for (const [index, file] of files.entries()) attachments.push(await sendFile(sender, file, message.uploads[index] ?? crypto.randomUUID()));
      valueOf(await held.chat.calls.post(threadId, text, message.requestId, call(), attachments));
      outbox.tried = undefined;
      // A message that is sent ends what `/status` read.
      store.endStatus();
      if (fromNew) {
        if (newThreadIn.get(placeKey(outbox.place)) === outbox) drafting.started(outbox.place, threadId);
        moves.started(outbox.start, threadId);
      }
      return undefined;
    } catch (error) {
      return chatProblem(error, answered);
    }
  }

  /** Post what waits in the outbox, first to last, until it is empty or a message fails and takes the rest with it. */
  async function deliver(outbox: Outbox): Promise<void> {
    for (let next = outbox.waiting[0]; next !== undefined; next = outbox.waiting[0]) {
      const problem = await post(outbox, next);
      if (problem === undefined) {
        outbox.waiting.shift();
        next.answer(true);
        continue;
      }
      store.say({ kind: "not-sent", problem });
      for (const failed of outbox.waiting.splice(0).reverse()) failed.answer(false);
    }
    if (outbox.thread !== undefined && outbox.tried === undefined) outboxes.delete(outbox.thread);
  }

  return {
    startThread(place) {
      const opened = moves.start(place);
      if (opened !== undefined && opened.place.kind !== "read-only") newThreadIn.set(placeKey(opened.place), emptyOutbox(opened.place, undefined, opened.start));
    },
    async send(text, files = []) {
      const { item } = store.model().open;
      if (item === undefined) return false;
      const { place } = item;
      // The chat server refuses a write in a channel the person only reads, so nothing is asked of it.
      if (place.kind === "read-only") return false;
      moves.latest();
      const outbox = outboxOf(place, item);
      return new Promise<boolean>((answer) => {
        outbox.waiting.push({ text, files, fromNew: item.thread === undefined, answer });
        if (outbox.waiting.length === 1) void deliver(outbox);
      });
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
