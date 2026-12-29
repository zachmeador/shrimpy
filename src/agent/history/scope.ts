import { isThreadId } from "../../contracts/chat/index.ts";
import { type ChatToolsOptions, type Here, resolveChannel, resolveThread, THIS_THREAD } from "../chat-tools/index.ts";
import { callSignal, type LiveChat } from "../links/index.ts";
import * as words from "./words.ts";

/** Where a `history({ action: "search" })` call looks. */
export type SearchScope =
  | { kind: "all"; label: string }
  | { kind: "thread"; threadId: string; channelId?: string; label: string }
  | { kind: "channel"; channelId: string; label: string }
  | { problem: string };

/** Which thread a `history({ action: "read" })` call inspects. */
export type ReadTarget =
  | { threadId: string; label?: string }
  | { problem: string };

/** Bind shared tool context once so channel/thread lookups stay concise. */
function makeResolver(live: LiveChat, options: ChatToolsOptions, current: Here, aborted: AbortSignal | undefined) {
  const shared = {
    includeReadOnly: true,
    current,
    chat: live.chat,
    self: live.self,
    roster: options.roster(),
    signal: callSignal(live, aborted),
  };
  return {
    thread: (value: string) => resolveThread({ ...shared, argument: "in", value, allowNewDm: false }),
    channel: (value: string) => resolveChannel({ ...shared, value, openDmIfMissing: false }),
  };
}

/** Resolve the `in` / `all` scope of `history({ action: "search" })`. */
export async function resolveSearchScope(
  rawIn: string | undefined,
  all: boolean,
  current: Here,
  live: LiveChat | undefined,
  options: ChatToolsOptions,
  aborted: AbortSignal | undefined,
): Promise<SearchScope> {
  if (all) return { kind: "all", label: words.ALL_PLACES };
  const written = rawIn?.trim() ?? "";
  if (written === "") {
    if (current === undefined) {
      return { problem: words.NO_THREAD_TO_SEARCH };
    }
    return { kind: "thread", threadId: current.threadId, channelId: current.channelId, label: THIS_THREAD };
  }
  if (isThreadId(written)) {
    if (live === undefined) return { kind: "thread", threadId: written, label: written };
    const resolved = await makeResolver(live, options, current, aborted).thread(written);
    return "problem" in resolved
      ? resolved
      : { kind: "thread", threadId: resolved.threadId, channelId: resolved.channelId, label: resolved.label };
  }
  if (live === undefined) {
    return { problem: words.NAMES_NEED_CHAT };
  }
  const resolve = makeResolver(live, options, current, aborted);
  // `#room` (matching a room name directly) and `@name` (no `/`) search the whole channel; `#room/<thread>` and `@name/<thread>` search one thread.
  if (written.startsWith("#")) {
    const asChannel = await resolve.channel(written);
    if (!("problem" in asChannel)) return { kind: "channel", channelId: asChannel.channel.id, label: asChannel.label };
    if (!written.includes("/")) return asChannel;
    const asThread = await resolve.thread(written);
    return "problem" in asThread
      ? asThread
      : { kind: "thread", threadId: asThread.threadId, channelId: asThread.channelId, label: asThread.label };
  }
  if (written.startsWith("@") && written.length > 1) {
    if (!written.includes("/")) {
      const asChannel = await resolve.channel(written);
      return "problem" in asChannel
        ? asChannel
        : { kind: "channel", channelId: asChannel.channel.id, label: asChannel.label };
    }
    const asThread = await resolve.thread(written);
    return "problem" in asThread
      ? asThread
      : { kind: "thread", threadId: asThread.threadId, channelId: asThread.channelId, label: asThread.label };
  }
  return { problem: words.BAD_IN };
}

/** Resolve the target thread of `history({ action: "read" })` from ref, `in`, or current thread. */
export async function resolveReadTarget(
  explicitThread: string | undefined,
  rawIn: string | undefined,
  current: Here,
  live: LiveChat | undefined,
  options: ChatToolsOptions,
  aborted: AbortSignal | undefined,
): Promise<ReadTarget> {
  if (explicitThread !== undefined) return { threadId: explicitThread };
  const written = rawIn?.trim() ?? "";
  if (written !== "") {
    if (isThreadId(written)) return { threadId: written };
    if (live === undefined) {
      return { problem: words.BARE_ID_WITHOUT_CHAT };
    }
    const resolved = await makeResolver(live, options, current, aborted).thread(written);
    return "problem" in resolved ? resolved : { threadId: resolved.threadId, label: resolved.label };
  }
  if (current !== undefined) return { threadId: current.threadId, label: THIS_THREAD };
  return { problem: words.NO_THREAD_TO_READ };
}
