import { filesWords, MAX_MESSAGE_LENGTH, type Message, type Thread } from "../../contracts/chat/index.ts";
import { filesOfMessages, inParts } from "../chat/index.ts";
import { standing, type Watch } from "../inputs/index.ts";
import { callSignal, chatFailure, type LiveChat } from "../links/index.ts";
import type { ChatToolsOptions } from "./options.ts";
import { type Here, reactorNames, resolveChannel, resolveThread } from "./place.ts";
import { type Sent, sendFiles } from "./send.ts";
import * as words from "./words.ts";

/** Runtime-agnostic context for executing a chat tool call. */
export interface ToolCall {
  /** Thread associated with the calling session. */
  readonly current: Here;
  /** Deterministic idempotency key for a chat RPC call (`kind` and optional `part` index). */
  requestId(kind: string, part?: number): string;
  /** Memoize thread creation under `name` so retries do not create duplicate threads. */
  once(name: string, make: () => Promise<Thread>): Promise<Thread>;
  /** Signal aborted when the tool call is cancelled. */
  readonly aborted: AbortSignal | undefined;
}

/** Result of executing a chat tool: response text, optional attachments for the turn reply, and an optional watch to register. */
export type ToolOutcome =
  | { kind: "answer"; text: string; forReply?: string[]; watch?: Omit<Watch, "id"> }
  | { kind: "failure"; text: string };

const said = (text: string): ToolOutcome => ({ kind: "answer", text });
const failed = (text: string): ToolOutcome => ({ kind: "failure", text });

export interface PostArgs {
  text: string;
  to?: string | undefined;
  quiet?: boolean | undefined;
  attach?: string[] | undefined;
}

/** Post a message (split across parts if needed) with optional attachments; posting to another agent's DM opens a reply watch. */
export async function post(options: ChatToolsOptions, call: ToolCall, { text, to, quiet, attach }: PostArgs): Promise<ToolOutcome> {
  const live = options.chat();
  if (live === undefined) return failed(words.UNREACHABLE);
  const parts = inParts(text, options.messageLimit ?? MAX_MESSAGE_LENGTH);
  const paths = attach ?? [];
  if (parts.length === 0 && paths.length === 0) return failed(words.EMPTY_MESSAGE);
  if (parts.length === 0) parts.push("");

  const signal = callSignal(live, call.aborted);
  let confirmed = 0;
  let asking = false;
  try {
    const place = await resolveThread({
      argument: "to",
      value: to,
      allowNewDm: true,
      current: call.current,
      chat: live.chat,
      self: live.self,
      roster: options.roster(),
      newThread: (make) => call.once("thread", make),
      signal,
    });
    if ("problem" in place) return failed(place.problem);

    let files: Sent[] = [];
    if (paths.length > 0) {
      const sending = await sendFiles({ chat: live.chat, home: options.home, requestId: (kind, part) => call.requestId(kind, part), signal }, paths, "post");
      if ("problem" in sending) return failed(sending.problem);
      files = sending.sent;
    }
    let first: Message | undefined;
    for (const [index, part] of parts.entries()) {
      signal.throwIfAborted();
      asking = true;
      const posted = await live.chat.post(place.threadId, part, call.requestId("post", index), signal, {
        quiet: quiet === true,
        attachments: index === parts.length - 1 ? files.map((file) => file.attachment) : [],
      });
      asking = false;
      first ??= posted;
      confirmed += 1;
    }

    const { current } = call;
    const targetAgent = place.dmWith?.kind === "agent" && !place.here ? place.dmWith : undefined;
    const count = words.posted(parts.length, files);
    const where = place.created ? words.newThreadAt(place.threadId, place.label) : place.label;
    if (targetAgent !== undefined && current !== undefined && first !== undefined) {
      const watch = {
        fromThread: current.threadId,
        fromChannel: current.channelId,
        onAgent: { id: targetAgent.id, name: targetAgent.name },
        toThread: place.threadId,
        startedAt: first.sentAt,
        start: words.startOf(text.trim() === "" ? filesWords(files) : text),
        message: first.id,
        event: first.event,
        seq: first.seq,
      };
      return { kind: "answer", text: words.postedWatching(count, where, targetAgent.name), watch };
    }
    return said(words.postedTo(count, where, place.here));
  } catch (error) {
    const why = chatFailure(error, live, call.aborted);
    if ("refused" in why) return failed(words.postRefused(confirmed, parts.length, why.refused));
    if (asking) return failed(words.lostWhilePosting(confirmed, parts.length));
    return failed(confirmed === 0 ? words.UNREACHABLE : words.lostAfterPosting(confirmed, parts.length));
  }
}

/** Upload files to chat for attachment to the turn's final reply. */
export async function attach(options: ChatToolsOptions, call: ToolCall, paths: readonly string[]): Promise<ToolOutcome> {
  const live = options.chat();
  if (live === undefined) return failed(words.UNREACHABLE);
  if (paths.length === 0) return failed(words.NO_FILES);
  const signal = callSignal(live, call.aborted);
  try {
    const result = await sendFiles({ chat: live.chat, home: options.home, requestId: (kind, part) => call.requestId(kind, part), signal }, paths, "attach");
    if ("problem" in result) return failed(result.problem);
    return { kind: "answer", text: words.attached(result.sent), forReply: result.sent.map((file) => file.attachment) };
  } catch (error) {
    const why = chatFailure(error, live, call.aborted);
    return failed("refused" in why ? words.filesRefused(why.refused) : words.UNREACHABLE);
  }
}

export const THREAD_ACTIONS = ["list", "read", "create", "rename", "archive"] as const;

export interface ThreadArgs {
  action: (typeof THREAD_ACTIONS)[number];
  to?: string | undefined;
  thread?: string | undefined;
  name?: string | undefined;
  archived?: boolean | undefined;
  limit?: number | undefined;
  before?: number | undefined;
}

export const DEFAULT_READ_LIMIT = 20;
export const MAX_READ_LIMIT = 100;

/** Execute a `thread` tool action (`list`, `read`, `create`, `rename`, `archive`). Archiving drops watches on that thread. */
export async function thread(
  options: ChatToolsOptions,
  call: ToolCall,
  args: ThreadArgs,
  dropWatchesOn: (threadId: string) => Promise<void>,
): Promise<ToolOutcome> {
  const live = options.chat();
  if (live === undefined) return failed(words.UNREACHABLE);
  const signal = callSignal(live, call.aborted);
  try {
    return await threadAction(live, options, call, args, signal, dropWatchesOn);
  } catch (error) {
    const why = chatFailure(error, live, call.aborted);
    return failed("refused" in why ? words.requestRefused(why.refused) : words.UNREACHABLE);
  }
}

async function threadAction(
  live: LiveChat,
  options: ChatToolsOptions,
  call: ToolCall,
  { action, to, thread: which, name, archived, limit, before }: ThreadArgs,
  signal: AbortSignal,
  dropWatchesOn: (threadId: string) => Promise<void>,
): Promise<ToolOutcome> {
  const where = { current: call.current, chat: live.chat, self: live.self, roster: options.roster(), signal };
  switch (action) {
    case "list": {
      const target = await resolveChannel({ ...where, value: to, openDmIfMissing: false, includeReadOnly: true });
      if ("problem" in target) return failed(target.problem);
      const all = await live.chat.threads(target.channel.id, signal);
      if (all.length === 0) return said(words.noThreadsIn(target.label));
      const active = all.filter((each) => !each.archived);
      const arch = all.filter((each) => each.archived);
      const lines = [words.threadsIn(target.label)];
      if (active.length > 0) lines.push(words.threadBullets(active));
      else lines.push(words.NO_ACTIVE_THREADS);
      if (arch.length > 0) lines.push("", words.archivedThreads(arch.length), words.threadBullets(arch));
      return said(lines.join("\n"));
    }

    case "read": {
      const place = await resolveThread({ ...where, argument: "thread", value: which ?? to, allowNewDm: false, includeReadOnly: true });
      if ("problem" in place) return failed(place.problem);
      const count = limit ?? DEFAULT_READ_LIMIT;
      const found = await live.chat.read(place.threadId, before ?? null, count + 1, signal);
      const older = found.length > count;
      const shown = older ? found.slice(found.length - count) : found;
      const oldest = shown[0];
      if (oldest === undefined) return said(before === undefined ? words.noMessagesIn(place.label) : words.noEarlierMessagesIn(place.label));
      const nameOf = reactorNames(live.chat, shown);
      const files = await filesOfMessages({ chat: live.chat, files: options.files, signal }, shown);
      const body = shown.map((message, index) => standing(message, nameOf, files[index])).join("\n\n");
      const lines = [words.messagesIn(place.label, place.threadId), "", body];
      if (older) lines.push("", words.olderMessages(place.threadId, oldest.seq));
      return said(lines.join("\n"));
    }

    case "create": {
      const target = await resolveChannel({ ...where, value: to, openDmIfMissing: true });
      if ("problem" in target) return failed(target.problem);
      const title = name?.trim() === "" ? null : (name?.trim() ?? null);
      const made = await call.once("created", () => live.chat.createThread(target.channel.id, title, signal));
      return said(words.createdThread(made.id, made.name, target.label));
    }

    case "rename": {
      const trimmed = name?.trim() ?? "";
      if (trimmed === "") return failed(words.EMPTY_RENAME);
      const place = await resolveThread({ ...where, argument: "thread", value: which, allowNewDm: false });
      if ("problem" in place) return failed(place.problem);
      const updated = await live.chat.rename(place.threadId, trimmed, place.revision, signal);
      return said(words.renamed(updated.id, updated.name ?? trimmed));
    }

    case "archive": {
      const wantArchived = archived ?? true;
      const place = await resolveThread({ ...where, argument: "thread", value: which, allowNewDm: false });
      if ("problem" in place) return failed(place.problem);
      const updated = await live.chat.archive(place.threadId, wantArchived, place.revision, signal);
      if (wantArchived) await dropWatchesOn(place.threadId);
      return said(words.archived(wantArchived, updated.id));
    }
  }
}
