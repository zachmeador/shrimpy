import type { Context } from "@earendil-works/chord/context";
import type { ToolExecutionApi } from "@earendil-works/pi-durable";
import type { Thread } from "../../contracts/chat/index.ts";
import { answer, failure, toolRequestId } from "../host/durable.ts";
import { threadOfSession } from "../records/durable.ts";
import type { ForReply } from "../turns/durable.ts";
import type { ToolCall, ToolOutcome } from "./calls.ts";

/** Adapt a Pi durable tool execution into a runtime-agnostic `ToolCall`. */
export async function callOf(recordsId: string, api: ToolExecutionApi, context: Context): Promise<ToolCall> {
  return {
    current: await threadOfSession(api, api.conversationId, context),
    requestId: (kind, part) => toolRequestId(kind, recordsId, api, part),
    once: async (name, make) => (await api.memo<Thread>(name, context)) ?? api.memo(name, await make(), context),
    aborted: context.abortSignal,
  };
}

/** Convert a `ToolOutcome` into a Pi durable tool result. */
export function resultOf(outcome: ToolOutcome) {
  if (outcome.kind === "failure") return failure(outcome.text);
  if (outcome.forReply === undefined) return answer(outcome.text);
  const details: ForReply = { forReply: outcome.forReply };
  return { output: [{ type: "text" as const, text: outcome.text }], details };
}
