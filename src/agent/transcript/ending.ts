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
