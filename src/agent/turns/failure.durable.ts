import type { Context } from "@earendil-works/chord/context";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { Conversation, EntryRecord } from "@earendil-works/pi-durable";
import type { TurnFailure } from "../../contracts/agent/index.ts";
import { type SignInOf, signInFailure } from "../host/durable.ts";
import { answerEnding, readEntry } from "../transcript/durable.ts";

export interface FailedRequest {
  readonly answer: AssistantMessage | undefined;
  readonly signInOf: SignInOf;
}

/**
 * Why a turn ended without an answer, or why an input was left without one, in
 * the contract's words, from what the engine gives: the reason and detail of a
 * run that failed, or of an input it left unanswered. A reason the agent has no
 * word for is `other`, with the engine's reason and detail as the detail, so a
 * client never sees the engine's reason as a value and nothing it said is lost.
 */
export function failureOf(ended: { readonly reason: string; readonly detail?: unknown }, failed?: FailedRequest): TurnFailure {
  const detail = describe(ended.detail);
  switch (ended.reason) {
    case "model_error":
      return (detail === null || failed === undefined ? undefined : signInFailure(detail, failed.answer, failed.signInOf)) ?? { reason: "model_failed", detail };
    case "no_model":
      return { reason: "no_model", detail };
    case "aborted":
      return { reason: "stopped", detail };
    // Cut off each time the model was answering, more often than its retries allow, or cut off too often anywhere in the turn.
    case "interrupted":
    case "restart_limit":
      return { reason: "kept_crashing", detail };
    case "faulted":
      return { reason: "internal_error", detail };
    // No definition can take the work up again: a run says so with why as its detail, and its inputs say why alone.
    case "orphaned":
      return { reason: "updated", detail };
    case "missing_task":
    case "task_too_old":
    case "migration_failed":
      return { reason: "updated", detail: detail ?? ended.reason };
    case "run_failed":
      return { reason: "turn_ahead_failed", detail };
    default:
      return { reason: "other", detail: detail === null ? ended.reason : `${ended.reason}: ${detail}` };
  }
}

const NEWEST = 20;

export async function failedRequestIn(session: Pick<Conversation, "entries">, signInOf: SignInOf, context: Context): Promise<FailedRequest> {
  const { items } = await session.entries({ order: "descending" }, NEWEST, undefined, context);
  return { answer: failedAnswer(items), signInOf };
}

export function failedAnswer(newestFirst: Iterable<EntryRecord>): AssistantMessage | undefined {
  for (const entry of newestFirst) {
    const read = readEntry(entry);
    if (read?.kind === "assistant") return answerEnding(read.message.stopReason) === "failed" ? read.message : undefined;
  }
  return undefined;
}

/** What the engine says about why an input went unanswered, as text. */
function describe(detail: unknown): string | null {
  if (detail === undefined || detail === null) return null;
  return typeof detail === "string" ? detail : JSON.stringify(detail);
}
