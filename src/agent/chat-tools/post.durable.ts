import { defineTool } from "@earendil-works/pi-durable";
import { arr, bool, obj, opt, str } from "@earendil-works/pi-schema";
import type { Watches } from "../watches/durable.ts";
import { post } from "./calls.ts";
import type { ChatToolsOptions } from "./options.ts";
import { callOf, resultOf } from "./tool-call.durable.ts";
import * as words from "./words.ts";

export function postTool(options: ChatToolsOptions, watches: Watches) {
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
    async execute(args, api, context) {
      const outcome = await post(options, await callOf(options.recordsId, api, context), args);
      if (outcome.kind === "answer" && outcome.watch !== undefined) {
        await watches.open(api, { id: `watch_${String(api.taskId)}`, ...outcome.watch }, context);
      }
      return resultOf(outcome);
    },
  });
}
