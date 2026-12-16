import type { TestContext } from "node:test";
import type { Host } from "@earendil-works/chord";
import type { Message } from "../../../contracts/chat/index.ts";
import type { Principal, Revocation } from "../../../contracts/gateway/index.ts";
import { stopAfter, useRuntimeDir } from "../../../lib/testing/index.ts";
import type { Outstanding } from "../../inputs/index.ts";
import { type ChatCalls, type ChatLink, openChatLink } from "../../links/index.ts";
import { type ChatServer, SCOUT, startChatServer } from "../../testing/index.ts";
import { type ChatDelivery, createDelivery, type DeliveryOptions } from "../index.ts";
import { type Talk, talkTo } from "../../../contracts/chat/testing/index.ts";

type Method = "post" | "leaveReceipt";

/** What goes wrong between the agent and chat, at the agent's end. */
export interface Faults {
  /** Make the next `times` calls of `method` fail with `error`, before they reach chat. */
  fail(method: Method, error: Error, times?: number): void;
  /** Let the next post reach chat, and then fail it before its answer comes back. */
  loseAnswerToNextPost(): void;
  /** How many times `method` was called, failed calls included. */
  calls(method: Method): number;
  /** Hold the next answer to `events` once chat has given it: `answered` resolves then, and `release` lets it through. */
  holdNextEvents(): { answered: Promise<void>; release(): void };
}

export interface ChatRig extends Talk {
  readonly chat: ChatServer;
  /** The agent's way to chat. */
  readonly link: ChatLink;
  /** A delivery over that link. */
  readonly delivery: ChatDelivery;
  readonly faults: Faults;
  /** What the link and the delivery reported. */
  readonly errors: Error[];
  /** The names of the objects the link asked for, in order, such as "shrimpy.chat". */
  readonly asked: string[];
  /** The event a message of yours made, as the agent would have taken it up. */
  outstanding(message: Message): Outstanding;
}

/**
 * The agent Scout's way to chat, and a delivery over it, wired to the real chat
 * server and gateway, with you to talk to it. Scout is a member of the roster
 * here, linked to the gateway as an agent's program is, without being a running
 * agent. The delivery and the link are stopped when the test ends.
 */
export async function startChatRig(t: TestContext, options: Pick<DeliveryOptions, "messageLimit"> = {}): Promise<ChatRig> {
  useRuntimeDir(t);
  const chat = await startChatServer(t);
  const scout = await chat.agent(SCOUT);
  const talk = await talkTo(t, SCOUT);
  const errors: Error[] = [];
  const asked: string[] = [];
  const faults = planFaults();

  const link = openChatLink((error) => errors.push(error), (calls) => faulty(calls, faults));
  link.follow(noting(scout.host, asked));
  const delivery = createDelivery({
    recordsId: "rec_test",
    onError: (error) => errors.push(error),
    ...(options.messageLimit === undefined ? {} : { messageLimit: options.messageLimit }),
  });
  delivery.attach(link);
  // Stops run newest first: the delivery stops before the link it uses.
  stopAfter(t, () => link.close());
  stopAfter(t, () => delivery.close());

  return {
    ...talk,
    chat,
    link,
    delivery,
    faults: faults.faults,
    errors,
    asked,
    outstanding: (message) => ({
      event: { kind: "posted", id: message.event, seq: message.seq, author: message.author.name, sentAt: message.sentAt, text: message.text },
      threadId: message.threadId,
      channelId: message.channelId,
      earlier: [],
      cancelled: [],
      missed: [],
    }),
  };
}

/** `host`, noting in `asked` the name of each object it is asked to get or hold. */
function noting(host: Host<Principal, Revocation>, asked: string[]): Host<Principal, Revocation> {
  return new Proxy(host, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key, target);
      if (typeof value !== "function") return value;
      const method = value as (...args: unknown[]) => unknown;
      if (key !== "get" && key !== "hold") return method.bind(target);
      return (type: { readonly name: string }, ...rest: unknown[]): unknown => {
        asked.push(type.name);
        return method.call(target, type, ...rest);
      };
    },
  });
}

interface FaultPlan {
  failures: Map<Method, { error: Error; times: number }>;
  counts: Map<Method, number>;
  loseAnswer: boolean;
  held: { answered(): void; released: Promise<void> } | undefined;
  /** What a test is handed to set faults. */
  faults: Faults;
}

function planFaults(): FaultPlan {
  const plan: FaultPlan = {
    failures: new Map(),
    counts: new Map(),
    loseAnswer: false,
    held: undefined,
    faults: {
      fail(method, error, times = 1) {
        plan.failures.set(method, { error, times });
      },
      loseAnswerToNextPost() {
        plan.loseAnswer = true;
      },
      calls: (method) => plan.counts.get(method) ?? 0,
      holdNextEvents() {
        let answer = (): void => undefined;
        let release = (): void => undefined;
        const answered = new Promise<void>((resolve) => (answer = resolve));
        const released = new Promise<void>((resolve) => (release = resolve));
        plan.held = { answered: answer, released };
        return { answered, release };
      },
    },
  };
  return plan;
}

/** Chat's calls, with the calls of the plan going wrong. Everything else goes to chat as it is. */
function faulty(calls: ChatCalls, plan: FaultPlan): ChatCalls {
  const begin = (method: Method): void => {
    plan.counts.set(method, (plan.counts.get(method) ?? 0) + 1);
    const failure = plan.failures.get(method);
    if (failure === undefined || failure.times === 0) return;
    failure.times -= 1;
    throw failure.error;
  };
  return {
    ...calls,
    async post(threadId, text, requestId, signal) {
      begin("post");
      const posted = await calls.post(threadId, text, requestId, signal);
      if (plan.loseAnswer) {
        plan.loseAnswer = false;
        throw new Error("The answer to the post was lost.");
      }
      return posted;
    },
    leaveReceipt(messageIds, receipt, signal) {
      begin("leaveReceipt");
      return calls.leaveReceipt(messageIds, receipt, signal);
    },
    async events(after, limit, signal) {
      const held = plan.held;
      plan.held = undefined;
      const answer = await calls.events(after, limit, signal);
      if (held !== undefined) {
        held.answered();
        await held.released;
      }
      return answer;
    },
  };
}
