import { defineTool } from "@earendil-works/pi-durable";
import { bool, int, obj, oneOf, opt, str } from "@earendil-works/pi-schema";
import type { Watches } from "../watches/durable.ts";
import { MAX_READ_LIMIT, DEFAULT_READ_LIMIT, THREAD_ACTIONS, thread } from "./calls.ts";
import type { ChatToolsOptions } from "./options.ts";
import { callOf, resultOf } from "./tool-call.durable.ts";
import * as words from "./words.ts";

export function threadTool(options: ChatToolsOptions, watches: Watches) {
  return defineTool({
    name: "thread",
    description: words.THREAD_DESCRIPTION,
    parameters: obj({
      action: oneOf(THREAD_ACTIONS, { description: words.THREAD_ACTION }),
      to: opt(str({ description: words.THREAD_TO })),
      thread: opt(str({ description: words.THREAD_THREAD })),
      name: opt(str({ description: words.THREAD_NAME })),
      archived: opt(bool({ description: words.THREAD_ARCHIVED })),
      limit: opt(int({ minimum: 1, maximum: MAX_READ_LIMIT, description: words.readLimit(DEFAULT_READ_LIMIT, MAX_READ_LIMIT) })),
      before: opt(int({ minimum: 0, description: words.THREAD_BEFORE })),
    }),
    outputLimits: { retain: "tail" },
    executionMode: "sequential",
    async execute(args, api, context) {
      const call = await callOf(options.recordsId, api, context);
      return resultOf(await thread(options, call, args, (threadId) => watches.dropForThread(threadId)));
    },
  });
}
