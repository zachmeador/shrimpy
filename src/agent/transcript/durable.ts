/**
 * What the engine's transcript of a session holds, in Shrimpy's own terms, for
 * every module that shows, searches or follows a session: one entry by its ID,
 * which kind an entry is, under a name of Shrimpy's own that clients see, and
 * the message it holds, the kind Shrimpy adds for a message heard in the middle
 * of a turn, the text of a message's content and of an answer's entry, the
 * images of an entry in their order, how an answer ended, from its stop reason,
 * and a tool's own output, apart from the `<harness>` block the engine ends its
 * result with. It must not know what any of them makes of it: what a client is
 * shown, what the `history` tool answers or what a request's view lists.
 */
export { textOf } from "./content.ts";
export { answerEnded, answerEnding, toolCallsNotRun } from "./ending.ts";
export {
  answerText,
  contentWithoutLeakedReasoning,
  entryById,
  HeardEntry,
  imagesIn,
  kindOf,
  type ReadEntry,
  readEntry,
  type ReadToolResult,
  RestartedEntry,
  UpdatedEntry,
} from "./entries.durable.ts";
