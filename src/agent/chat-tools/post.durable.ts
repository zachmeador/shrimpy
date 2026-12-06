import { defineTool } from "@earendil-works/pi-durable";
import { arr, bool, obj, opt, str } from "@earendil-works/pi-schema";
import { filesWords, MAX_MESSAGE_LENGTH, type Message, type Thread } from "../../contracts/chat/index.ts";
import { inParts } from "../chat/index.ts";
import { answer, failure, toolRequestId } from "../host/durable.ts";
import { callSignal, chatFailure } from "../links/index.ts";
import { threadOfSession } from "../records/durable.ts";
import type { Watches } from "../watches/durable.ts";
import type { ChatToolsOptions } from "./options.ts";
import { resolveThread } from "./place.durable.ts";
import { type Sent, sendFiles } from "./send.durable.ts";
import * as words from "./words.ts";

export function postTool(options: ChatToolsOptions, watches: Watches) {
  const limit = options.messageLimit ?? MAX_MESSAGE_LENGTH;
  return defineTool({
    name: "post",
    description: words.POST_DESCRIPTION,
    parameters: obj({
      text: str({ description: words.POST_TEXT }),
      to: opt(str({ description: words.POST_TO })),
      quiet: opt(bool({ description: words.POST_QUIET })),
      attach: opt(arr(str({ description: words.FILE_PATHS }), { description: words.POST_ATTACH })),
    }),
    executionMode: "sequential",
    async execute({ text, to, quiet, attach }, api, context) {
      const live = options.chat();
      if (live === undefined) return failure(words.UNREACHABLE);
      const parts = inParts(text, limit);
      const paths = attach ?? [];
      if (parts.length === 0 && paths.length === 0) return failure(words.EMPTY_MESSAGE);
      if (parts.length === 0) parts.push("");

      const signal = callSignal(live, context);
      let confirmed = 0;
      let asking = false;
      try {
        const place = await resolveThread({
          argument: "to",
          value: to,
          allowNewDm: true,
          conversationId: api.conversationId,
          read: api,
          chat: live.chat,
          self: live.self,
          roster: options.roster(),
          newThread: async (make) => {
            const memo = await api.memo<Thread>("thread", context);
            return memo ?? api.memo("thread", await make(), context);
          },
          context,
          signal,
        });
        if ("problem" in place) return failure(place.problem);

        let files: Sent[] = [];
        if (paths.length > 0) {
          const sending = await sendFiles({ chat: live.chat, home: options.home, recordsId: options.recordsId, api, signal }, paths, "post");
          if ("problem" in sending) return failure(sending.problem);
          files = sending.sent;
        }
        let first: Message | undefined;
        for (const [index, part] of parts.entries()) {
          signal.throwIfAborted();
          asking = true;
          const posted = await live.chat.post(place.threadId, part, toolRequestId("post", options.recordsId, api, index), signal, {
            quiet: quiet === true,
            attachments: index === parts.length - 1 ? files.map((file) => file.attachment) : [],
          });
          asking = false;
          first ??= posted;
          confirmed += 1;
        }

        const current = await threadOfSession(api, api.conversationId, context);
        const targetAgent = place.dmWith?.kind === "agent" && !place.here ? place.dmWith : undefined;
        const count = words.posted(parts.length, files);
        const where = place.created ? words.newThreadAt(place.threadId, place.label) : place.label;
        if (targetAgent !== undefined && current !== undefined && first !== undefined) {
          await watches.open(
            api,
            {
              id: `watch_${String(api.taskId)}`,
              fromThread: current.threadId,
              fromChannel: current.channelId,
              onAgent: { id: targetAgent.id, name: targetAgent.name },
              toThread: place.threadId,
              startedAt: first.sentAt,
              start: words.startOf(text.trim() === "" ? filesWords(files) : text),
              message: first.id,
              event: first.event,
              seq: first.seq,
            },
            context,
          );
          return answer(words.postedWatching(count, where, targetAgent.name));
        }
        return answer(words.postedTo(count, where, place.here));
      } catch (error) {
        const why = chatFailure(error, live, context);
        if ("refused" in why) {
          return failure(words.postRefused(confirmed, parts.length, why.refused));
        }
        if (asking) {
          return failure(words.lostWhilePosting(confirmed, parts.length));
        }
        return failure(confirmed === 0 ? words.UNREACHABLE : words.lostAfterPosting(confirmed, parts.length));
      }
    },
  });
}
