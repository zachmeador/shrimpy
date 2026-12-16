import type { Context } from "@earendil-works/chord/context";
import type { AssistantMessage, ImageContent, ToolResultMessage, UserMessage } from "@earendil-works/pi-ai";
import {
  AssistantEntry,
  CompactionEntry,
  type Conversation,
  defineEntry,
  type EntryId,
  type EntryRecord,
  ResetEntry,
  SystemEntry,
  type ToolDiagnostic,
  ToolResultEntry,
  UserEntry,
} from "@earendil-works/pi-durable";
import { partsWithoutLeakedReasoning, withoutLeakedReasoning } from "../../contracts/agent/index.ts";
import type { VersionChange } from "../inputs/index.ts";
import { textOf } from "./content.ts";

/**
 * A non-waking message posted or edited in a thread while this session was
 * mid-turn. Submitted as a passive Pi `write` entry so the model sees it at
 * the next tool boundary without starting a new turn if the current one ends.
 */
export const HeardEntry = defineEntry<{
  eventId: string;
  seq: number;
  clipped?: true;
}>("shrimpy.heard");

export const UpdatedEntry = defineEntry<VersionChange>("shrimpy.updated");

export const RestartedEntry = defineEntry("shrimpy.restarted");

type EntryKind = "user" | "heard" | "updated" | "restarted" | "assistant" | "system" | "tool_result" | "compaction" | "reset";

const KINDS = new Map<string, EntryKind>([
  [UserEntry.kind, "user"],
  [HeardEntry.kind, "heard"],
  [UpdatedEntry.kind, "updated"],
  [RestartedEntry.kind, "restarted"],
  [AssistantEntry.kind, "assistant"],
  [SystemEntry.kind, "system"],
  [ToolResultEntry.kind, "tool_result"],
  [CompactionEntry.kind, "compaction"],
  [ResetEntry.kind, "reset"],
]);

export const kindOf = (entry: EntryRecord): EntryKind | undefined => KINDS.get(entry.kind);

export type ReadToolResult = {
  readonly kind: "tool_result";
  readonly message: ToolResultMessage;
  readonly diagnostics: readonly ToolDiagnostic[];
  readonly output: ToolResultMessage["content"];
};

export type ReadEntry =
  | { readonly kind: "user" | "heard" | "updated" | "restarted"; readonly message: UserMessage }
  | { readonly kind: "assistant"; readonly message: AssistantMessage }
  | ReadToolResult
  | { readonly kind: "compaction" | "reset"; readonly at: number | undefined };

export function readEntry(entry: EntryRecord): ReadEntry | undefined {
  const kind = kindOf(entry);
  const message = entry.model?.[0];
  switch (kind) {
    case "user":
    case "heard":
    case "updated":
    case "restarted":
      return message?.role === "user" ? { kind, message } : undefined;
    case "assistant":
      return message?.role === "assistant" ? { kind, message } : undefined;
    case "tool_result": {
      if (message?.role !== "toolResult") return undefined;
      const data = entry.data as { diagnostics?: readonly ToolDiagnostic[] } | undefined;
      const diagnostics = data?.diagnostics ?? [];
      return { kind, message, diagnostics, output: outputOf(message.content, diagnostics) };
    }
    case "compaction":
    case "reset":
      return { kind, at: message?.timestamp };
    default:
      return undefined;
  }
}

function outputOf(content: ToolResultMessage["content"], diagnostics: readonly ToolDiagnostic[]): ToolResultMessage["content"] {
  const last = content.at(-1);
  const harness = diagnostics.length > 0 && last?.type === "text" && last.text.startsWith("<harness>\n") && last.text.endsWith("\n</harness>");
  return harness ? content.slice(0, -1) : content;
}

export function imagesIn(entry: EntryRecord): ImageContent[] {
  const content = entry.model?.[0]?.content;
  return Array.isArray(content) ? content.filter((block): block is ImageContent => block.type === "image") : [];
}

export function contentWithoutLeakedReasoning(content: AssistantMessage["content"], inRoom: boolean): AssistantMessage["content"] {
  const texts = content.flatMap((block) => (block.type === "text" ? [block.text] : []));
  if (texts.length === 0) return content;
  const cleaned = partsWithoutLeakedReasoning(texts, inRoom);
  if (cleaned === undefined) return content;
  let textIndex = 0;
  return content.flatMap<AssistantMessage["content"][number]>((block) => {
    if (block.type !== "text") return [block];
    const next = cleaned[textIndex++]!;
    if (next === block.text) return [block];
    return next === "" ? [] : [{ ...block, text: next }];
  });
}

/** The words of an answer entry, read for the room or DM it was written in, or nothing if the entry holds no answer. */
export function answerText(answer: EntryRecord | undefined, inRoom: boolean): string {
  const read = answer === undefined ? undefined : readEntry(answer);
  return read?.kind === "assistant" ? withoutLeakedReasoning(textOf(read.message.content), inRoom) : "";
}

export async function entryById(conversation: Conversation, id: number, context: Context): Promise<EntryRecord | undefined> {
  const page = await conversation.entries({ minEntryId: id as EntryId, maxEntryId: id as EntryId }, 1, undefined, context);
  return page.items[0];
}
