import type { Reference } from "@earendil-works/chord";
import type { Message, Receipt, Thread, ThreadItem } from "../../contracts/chat/index.ts";
import { contextOf } from "../../contracts/gateway/index.ts";
import { asError } from "../../lib/errors/index.ts";

/** How waiting for a receipt ended, when nobody gave up. */
export type Waited =
  /** The member left a receipt. `reply` is the message it points at, when the thread still shows it. */
  | { kind: "receipt"; receipt: Receipt; reply: Message | undefined }
  /** The thread has had so many messages since that the live view no longer shows the one being waited on. */
  | { kind: "moved-on" };

/**
 * Watch a held thread until `memberId` leaves a receipt on the post of
 * `message`, and say what it was. A receipt on a later edit of the message is
 * another receipt, and not the one waited for. The receipt is thread data like
 * any other, so this reads what the agent did from the thread, never from the
 * agent. Rejects when `signal` aborts, and stops watching either way.
 */
export async function waitForReceipt(
  thread: Pick<Reference<typeof Thread>, "messages">,
  message: Pick<Message, "id" | "event">,
  memberId: string,
  signal: AbortSignal,
): Promise<Waited> {
  const watch = await thread.messages.watch(contextOf(signal));
  return new Promise<Waited>((resolve, reject) => {
    let done = false;
    const finish = (settle: () => void): void => {
      if (done) return;
      done = true;
      void watch.stop();
      signal.removeEventListener("abort", abandon);
      settle();
    };
    function abandon(): void {
      finish(() => reject(asError(signal.reason)));
    }
    const look = (messages: readonly ThreadItem[]): void => {
      const waited = lookFor(messages, message, memberId);
      if (waited !== undefined) finish(() => resolve(waited));
    };
    if (signal.aborted) return abandon();
    signal.addEventListener("abort", abandon, { once: true });
    look(watch.value);
    watch.start(async (call) => {
      if (call.kind === "value") look(call.value);
    });
    void watch.closed.then(() => finish(() => reject(new Error("The thread was let go of before the receipt came."))));
  });
}

function lookFor(messages: readonly ThreadItem[], wanted: Pick<Message, "id" | "event">, memberId: string): Waited | undefined {
  const message = messages.find((candidate) => candidate.id === wanted.id);
  if (message === undefined) return { kind: "moved-on" };
  const receipt = message.receipts.find((candidate) => candidate.memberId === memberId && candidate.event === wanted.event);
  if (receipt === undefined) return undefined;
  const reply =
    receipt.reply === null ? undefined : messages.find((candidate): candidate is Message => candidate.kind === "message" && candidate.id === receipt.reply);
  return { kind: "receipt", receipt, reply };
}
