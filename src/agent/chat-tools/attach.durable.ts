import { defineTool } from "@earendil-works/pi-durable";
import { arr, obj, str } from "@earendil-works/pi-schema";
import { attach } from "./calls.ts";
import type { ChatToolsOptions } from "./options.ts";
import { callOf, resultOf } from "./tool-call.durable.ts";
import * as words from "./words.ts";

/**
 * The `attach` tool: send files to chat now, for the reply the turn ends with,
 * which carries the files of every `attach` call of its turn.
 */
export function attachTool(options: ChatToolsOptions) {
  return defineTool({
    name: "attach",
    description: words.ATTACH_DESCRIPTION,
    parameters: obj({ paths: arr(str({ description: words.FILE_PATHS })) }),
    executionMode: "sequential",
    async execute({ paths }, api, context) {
      return resultOf(await attach(options, await callOf(options.recordsId, api, context), paths));
    },
  });
}
