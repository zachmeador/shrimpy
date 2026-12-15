import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { AnswerEnding } from "../../contracts/agent/index.ts";

export function answerEnding(stopReason: AssistantMessage["stopReason"]): AnswerEnding {
  switch (stopReason) {
    case "stop":
      return "finished";
    case "toolUse":
      return "called_tools";
    case "length":
      return "too_long";
    case "error":
      return "failed";
    case "aborted":
      return "interrupted";
    default:
      return "other";
  }
}

/**
 * How a stored answer ended, from the engine's stop reason, with what the
 * engine said about it. A stop reason the agent has no word for is `other`,
 * with the engine's own word preserved in `detail`.
 */
export function answerEnded(message: AssistantMessage): { how: AnswerEnding; detail: string | null } {
  const how = answerEnding(message.stopReason);
  const said = message.errorMessage ?? null;
  if (how !== "other") return { how, detail: said };
  return { how, detail: said === null ? message.stopReason : `${message.stopReason}: ${said}` };
}

export function toolCallsNotRun(stopReason: AssistantMessage["stopReason"]): string | undefined {
  switch (answerEnding(stopReason)) {
    case "called_tools":
      return undefined;
    case "interrupted":
      return "Not run: the answer was interrupted.";
    case "failed":
      return "Not run: the answer failed.";
    case "too_long":
      return "Not run: the answer was cut off.";
    default:
      return "Not run: the answer did not call tools.";
  }
}
