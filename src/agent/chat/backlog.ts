import type { Channel, Member, Message } from "../../contracts/chat/index.ts";
import { cutEnd } from "../../lib/text/index.ts";
import { attachedOf, type Backlog, type Fired, type Said, written } from "../inputs/index.ts";
import type { ChatCalls } from "../links/index.ts";
import { audienceOf } from "./audience.ts";

/** Characters of messages the model is shown of what it missed. */
const BACKLOG_BUDGET = 20_000;

/** Messages asked for at a time. */
const PAGE = 200;
/** The blank line between two messages as the model reads them. */
const BETWEEN = 2;
/** A message cut to fewer characters than this is not worth showing: it is counted among the ones that are cut. */
const LEAST_CLIPPED = 200;

/**
 * The messages of a thread that the agent has not looked at, which come before
 * the event that woke it: the newest page of them, and whether there may be
 * more beyond the page. What the agent posted there from its other sessions is
 * among them. The thread's own session saw what the agent's receipts name, the
 * messages it took up and its replies, and its triggers' lines; those and
 * messages taken back are left out, and so is `except`, a message that the
 * event itself is about and shows.
 */
export async function readUnseen(options: {
  chat: ChatCalls;
  self: Member;
  threadId: string;
  /** The position of the event: only what came before it is read. */
  before: number;
  /** Where the agent last looked, or undefined if it never has. */
  since: number | undefined;
  /** Sequence numbers already written into the session as passive heard entries past `since`. */
  heard?: ReadonlySet<number>;
  except: string;
  signal: AbortSignal;
}): Promise<{ unseen: Message[]; more: boolean }> {
  const { chat, self, threadId, before, since, heard, except, signal } = options;
  const isUnseen = (message: Message): boolean => since === undefined || message.seq > since;
  const page = await chat.read(threadId, before, PAGE, signal);
  const receipted = page.flatMap((message) => message.receipts.filter((receipt) => receipt.memberId === self.id).map((receipt) => [message.id, receipt.reply]));
  const named = new Set(receipted.flat());
  const seen = (message: Message): boolean => named.has(message.id) || (message.author.id === self.id && message.wake !== null);
  const unseen = page.filter((message) => isUnseen(message) && !seen(message) && !heard?.has(message.seq) && !message.deleted && message.id !== except);

  // The page is the newest messages. Whether more of what is unseen lies beyond it takes one look at what is just before it.
  const oldest = page[0];
  if (oldest === undefined || !isUnseen(oldest)) return { unseen, more: false };
  const [older] = await chat.read(threadId, oldest.seq, 1, signal);
  return { unseen, more: older !== undefined && isUnseen(older) };
}

/**
 * What the model is shown of `unseen`, oldest first: as many of the newest, in
 * whole, as fit in the budget, and then the next one cut short if there is room
 * for enough of it to be worth showing. What is left out is counted. `more` says
 * there were messages beyond the ones read, so the count is a least.
 */
export function backlogOf(unseen: readonly Message[], more: boolean, self: Member, channel: Channel): Backlog {
  const messages = unseen.map((message) => said(message, self, channel));
  const shown: (Said | Fired)[] = [];
  let left = BACKLOG_BUDGET;
  let index = messages.length;
  while (index > 0) {
    const message = messages[index - 1];
    if (message === undefined) break;
    const size = written(message).length + BETWEEN;
    if (size <= left) {
      shown.unshift(message);
      left -= size;
      index -= 1;
      continue;
    }
    const clipped = message.kind === "posted" ? clippedTo(message, left) : undefined;
    if (clipped !== undefined) {
      shown.unshift(clipped);
      left = Math.max(0, left - (written(clipped).length + BETWEEN));
      index -= 1;
    }
    break;
  }
  return {
    messages: shown,
    cut: index + (more ? 1 : 0),
    ...(more ? { atLeast: true as const } : {}),
    budgetChars: BACKLOG_BUDGET,
    usedChars: BACKLOG_BUDGET - left,
  };
}

/** The characters `messages` take as the model reads them, each with the blank line after it. */
export const charactersOf = (messages: readonly (Said | Fired)[]): number =>
  messages.reduce((total, message) => total + written(message).length + BETWEEN, 0);

/** A message as the model reads one that arrives: with the files that came with it, in a room with who it was for, and when it was edited if it was. A wake line carries what woke the agent. */
function said(message: Message, self: Member, channel: Channel): Said | Fired {
  if (message.wake !== null) {
    return { kind: "fired", id: message.event, seq: message.seq, wake: message.wake };
  }
  return {
    kind: "posted",
    id: message.event,
    seq: message.seq,
    author: message.author.name,
    sentAt: message.sentAt,
    text: message.text,
    ...attachedOf(message.attachments),
    ...(channel.kind === "room" ? { to: audienceOf(self, message.author, message.mentions, channel) } : {}),
    ...(message.editedAt === null ? {} : { editedAt: message.editedAt }),
  };
}

/** The start of the message that fits in `left` characters with what says it was cut, or undefined when too little would be left of it. */
function clippedTo(message: Said, left: number): Said | undefined {
  const marked: Said = { ...message, text: "", clipped: true };
  const room = left - written(marked).length - BETWEEN;
  return room < LEAST_CLIPPED ? undefined : { ...marked, text: cutEnd(message.text, room, { ending: "…" }) };
}
