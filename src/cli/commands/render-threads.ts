import {
  attachedLine,
  type Channel,
  channelLabel,
  type Member,
  namer,
  NO_MESSAGES,
  receiptWords,
  roomLabel,
  taggedTitle,
  type Thread,
  type ThreadItem,
  wakeLineWords,
} from "../../contracts/chat/index.ts";
import { oneLine } from "../../lib/plain/index.ts";
import { localTime } from "../../lib/time/index.ts";
import { indent } from "./render.ts";
import { renderTable } from "./table.ts";

/** The threads of a channel as a table: ID, when last updated, who is working in it now, and its name or preview. */
export function renderThreads(threads: Thread[], channel: Channel): string[] {
  const nameOf = namer(channel.members);
  const rows = threads.map((thread) => [
    thread.id,
    localTime(thread.updatedAt),
    thread.working.map((mark) => nameOf(mark.memberId)).join(", "),
    taggedTitle(thread),
  ]);
  return renderTable(["thread", "updated", "working", "name"], rows);
}

export interface Placed {
  thread: Thread;
  channel: Channel;
}

export function renderRecentThreads(placed: Placed[]): string[] {
  const rows = placed.map(({ thread, channel }) => [
    thread.id,
    localTime(thread.updatedAt),
    channel.kind === "room" ? roomLabel(channel.name) : oneLine(channel.name),
    thread.working.map((mark) => namer(channel.members)(mark.memberId)).join(", "),
    taggedTitle(thread),
  ]);
  return renderTable(["thread", "updated", "where", "working", "name"], rows);
}

/** What a thread item says as `read` prints it: its text and a line for each file that came with it, that it was deleted, or its wake line. */
function bodyOf(item: ThreadItem): string {
  if (item.kind === "wake") {
    const at = item.wake.kind === "trigger" ? item.wake.firedAt : item.wake.at;
    return wakeLineWords(item.wake, localTime(at));
  }
  if (item.deleted) return "(deleted)";
  return [item.text.trimEnd(), ...item.attachments.map(attachedLine)].filter((line) => line !== "").join("\n");
}

/**
 * A thread to read, with its messages and wake lines as they now stand, oldest
 * first: who said what and when, the files that came with it, and each item's
 * ID. An edited message says when, a deleted one says it was deleted, a
 * trigger's line says which trigger fired and when, and the emoji on a message
 * are listed with who put them there. Below an item, a line for each agent that
 * failed, stopped or skipped it. An answer is the message that follows, and a
 * silent receipt is data nobody is shown, so neither gets a line. At the end, a
 * line for each member working in it now.
 */
export function renderThread(thread: Thread, messages: ThreadItem[], channel: Channel, you: Member): string[] {
  const nameOf = namer(channel.members);
  const lines = [`Thread ${thread.id} in ${channelLabel(channel, you.id)}: ${taggedTitle(thread)}`];
  if (messages.length === 0) lines.push("", NO_MESSAGES);
  for (const item of messages) {
    const edited = item.kind === "message" && item.editedAt !== null && !item.deleted ? `  edited ${localTime(item.editedAt)}` : "";
    lines.push(
      "",
      `${item.author.name}  ${localTime(item.sentAt)}  ${item.id}${edited}`,
      ...indent(bodyOf(item)),
    );
    if (item.kind === "message" && item.reactions.length > 0) {
      const reactions = item.reactions.map((reaction) => `${reaction.emoji} ${reaction.memberIds.map(nameOf).join(", ")}`);
      lines.push(...indent(reactions.join("  ")));
    }
    for (const receipt of item.receipts) {
      const note = receiptWords(receipt, nameOf(receipt.memberId));
      if (note !== undefined) lines.push(`-- ${note} --`);
    }
  }
  for (const mark of thread.working) {
    lines.push("", `-- ${nameOf(mark.memberId)} is working (since ${localTime(mark.since)}) --`);
  }
  return lines;
}
