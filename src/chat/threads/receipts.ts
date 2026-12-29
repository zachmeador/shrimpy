import { type ChatEvent, type LeftReceipt, MAX_PAGE_SIZE, type Member } from "../../contracts/chat/index.ts";
import { identifiers, receipt as checkReceipt } from "../input/index.ts";
import { refuse } from "../../lib/refusal/index.ts";
import { visibleEvent } from "./access.ts";
import type { ChatDeps } from "./deps.ts";

/**
 * Leave the caller's receipt on events, in place of any it left on them
 * before. Only an agent leaves receipts, and only on events in channels it
 * belongs to, never on the event of a receipt. A reply must be a message the
 * caller wrote in the same thread as the message each event names. If any event
 * is refused, none gets the receipt. The store writes the event that records
 * each receipt that is new or different, and none for one that changes nothing.
 * A failed receipt that was written may be worth telling you.
 */
export function leaveReceipt(deps: ChatDeps, caller: Member, eventIds: string[], given: LeftReceipt): null {
  if (caller.kind !== "agent") refuse("Only an agent can leave a receipt.");
  const ids = identifiers(eventIds, "events", MAX_PAGE_SIZE);
  const left = checkReceipt(given, "receipt");
  const written = deps.store.transaction((tx) => {
    const at = deps.now();
    const reply = left.reply === null ? null : (tx.message(left.reply) ?? null);
    const named: ChatEvent[] = [];
    for (const id of ids) {
      const event = visibleEvent(tx, deps, caller, id);
      if (event.kind === "receipted") refuse(`${id} is a receipt, and a receipt can't be left on one.`);
      if (left.reply !== null && (reply?.author.id !== caller.id || reply.threadId !== event.threadId)) {
        refuse(`${left.reply} is not a message you wrote in the same thread as ${id}.`);
      }
      if (tx.leaveReceipt(event, caller.id, { status: left.status, reply, detail: left.detail }, at)) named.push(event);
    }
    return named;
  });
  if (left.status === "failed" && written.length > 0) deps.notifier.failed(caller, written, left.detail ?? "");
  return null;
}
