import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { EntryRecord } from "@earendil-works/pi-durable";
import { readEntry } from "../transcript/durable.ts";

/** The words of an answer, without thinking or tool calls. */
export function assistantText(message: AssistantMessage): string {
  let text = "";
  for (const block of message.content) {
    if (block.type === "text") text += block.text;
  }
  return text;
}

/** The words of an answer entry, or nothing if the entry holds no answer. */
export function answerText(answer: EntryRecord | undefined): string {
  const read = answer === undefined ? undefined : readEntry(answer);
  return read?.kind === "assistant" ? assistantText(read.message) : "";
}
