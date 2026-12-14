import { defineTool } from "@earendil-works/pi-durable";
import { bool, int, obj, oneOf, opt, str } from "@earendil-works/pi-schema";
import { type Thread } from "../../contracts/chat/index.ts";
import { filesOfMessages } from "../chat/index.ts";
import { answer, failure } from "../host/durable.ts";
import { standing } from "../inputs/index.ts";
import { callSignal, chatFailure } from "../links/index.ts";
import type { Watches } from "../watches/durable.ts";
import type { ChatToolsOptions } from "./options.ts";
import { reactorNames, resolveChannel, resolveThread } from "./place.durable.ts";
import * as words from "./words.ts";

const DEFAULT_READ_LIMIT = 20;
const MAX_READ_LIMIT = 100;

export function threadTool(options: ChatToolsOptions, watches: Watches) {
  return defineTool({
    name: "thread",
    description: words.THREAD_DESCRIPTION,
    parameters: obj({
      action: oneOf(["list", "read", "create", "rename", "archive"] as const, { description: words.THREAD_ACTION }),
      to: opt(str({ description: words.THREAD_TO })),
      thread: opt(str({ description: words.THREAD_THREAD })),
      name: opt(str({ description: words.THREAD_NAME })),
      archived: opt(bool({ description: words.THREAD_ARCHIVED })),
      limit: opt(int({ minimum: 1, maximum: MAX_READ_LIMIT, description: words.readLimit(DEFAULT_READ_LIMIT, MAX_READ_LIMIT) })),
      before: opt(int({ minimum: 0, description: words.THREAD_BEFORE })),
    }),
    outputLimits: { retain: "tail" },
    executionMode: "sequential",
    async execute({ action, to, thread, name, archived, limit, before }, api, context) {
      const live = options.chat();
      if (live === undefined) return failure(words.UNREACHABLE);
      const signal = callSignal(live, context);

      try {
        switch (action) {
          case "list": {
            const target = await resolveChannel({
              value: to,
              openDmIfMissing: false,
              includeReadOnly: true,
              conversationId: api.conversationId,
              read: api,
              chat: live.chat,
              self: live.self,
              roster: options.roster(),
              context,
              signal,
            });
            if ("problem" in target) return failure(target.problem);
            const all = await live.chat.threads(target.channel.id, signal);
            if (all.length === 0) return answer(words.noThreadsIn(target.label));
            const active = all.filter((t) => !t.archived);
            const arch = all.filter((t) => t.archived);
            const lines = [words.threadsIn(target.label)];
            if (active.length > 0) lines.push(words.threadBullets(active));
            else lines.push(words.NO_ACTIVE_THREADS);
            if (arch.length > 0) lines.push("", words.archivedThreads(arch.length), words.threadBullets(arch));
            return answer(lines.join("\n"));
          }

          case "read": {
            const place = await resolveThread({
              argument: "thread",
              value: thread ?? to,
              allowNewDm: false,
              includeReadOnly: true,
              conversationId: api.conversationId,
              read: api,
              chat: live.chat,
              self: live.self,
              roster: options.roster(),
              context,
              signal,
            });
            if ("problem" in place) return failure(place.problem);
            const count = limit ?? DEFAULT_READ_LIMIT;
            const found = await live.chat.read(place.threadId, before ?? null, count + 1, signal);
            const older = found.length > count;
            const shown = older ? found.slice(found.length - count) : found;
            const oldest = shown[0];
            if (oldest === undefined) {
              return answer(before === undefined ? words.noMessagesIn(place.label) : words.noEarlierMessagesIn(place.label));
            }
            const nameOf = reactorNames(live.chat, shown);
            const files = await filesOfMessages({ chat: live.chat, files: options.files, signal }, shown);
            const body = shown.map((message, index) => standing(message, nameOf, files[index])).join("\n\n");
            const lines = [words.messagesIn(place.label, place.threadId), "", body];
            if (older) {
              lines.push("", words.olderMessages(place.threadId, oldest.seq));
            }
            return answer(lines.join("\n"));
          }

          case "create": {
            const target = await resolveChannel({
              value: to,
              openDmIfMissing: true,
              conversationId: api.conversationId,
              read: api,
              chat: live.chat,
              self: live.self,
              roster: options.roster(),
              context,
              signal,
            });
            if ("problem" in target) return failure(target.problem);
            const title = name?.trim() === "" ? null : (name?.trim() ?? null);
            const existing = await api.memo<Thread>("created", context);
            const made = existing ?? (await api.memo("created", await live.chat.createThread(target.channel.id, title, signal), context));
            return answer(words.createdThread(made.id, made.name, target.label));
          }

          case "rename": {
            const trimmed = name?.trim() ?? "";
            if (trimmed === "") return failure(words.EMPTY_RENAME);
            const place = await resolveThread({
              argument: "thread",
              value: thread,
              allowNewDm: false,
              conversationId: api.conversationId,
              read: api,
              chat: live.chat,
              self: live.self,
              roster: options.roster(),
              context,
              signal,
            });
            if ("problem" in place) return failure(place.problem);
            const updated = await live.chat.rename(place.threadId, trimmed, place.revision, signal);
            return answer(words.renamed(updated.id, updated.name ?? trimmed));
          }

          case "archive": {
            const wantArchived = archived ?? true;
            const place = await resolveThread({
              argument: "thread",
              value: thread,
              allowNewDm: false,
              conversationId: api.conversationId,
              read: api,
              chat: live.chat,
              self: live.self,
              roster: options.roster(),
              context,
              signal,
            });
            if ("problem" in place) return failure(place.problem);
            const updated = await live.chat.archive(place.threadId, wantArchived, place.revision, signal);
            if (wantArchived) await watches.dropForThread(place.threadId);
            return answer(words.archived(wantArchived, updated.id));
          }
        }
      } catch (error) {
        const why = chatFailure(error, live, context);
        return failure("refused" in why ? words.requestRefused(why.refused) : words.UNREACHABLE);
      }
    },
  });
}
