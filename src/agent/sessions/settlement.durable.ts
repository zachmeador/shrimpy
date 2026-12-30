import type { Context } from "@earendil-works/chord/context";
import type { Conversation, Harness, SettledSubmissionRecord, SubmissionId } from "@earendil-works/pi-durable";
import type { Settlement } from "../../contracts/agent/index.ts";
import { refuse } from "../../lib/refusal/index.ts";
import type { SignInOf } from "../host/durable.ts";
import { threadOfSession } from "../records/durable.ts";
import { answerText, entryById } from "../transcript/durable.ts";
import { type FailedRequest, failedRequestIn, failureOf, truncationFailure } from "../turns/durable.ts";

/** Wait for a submission of `conversation` to end, and say how it ended. */
export async function waitForSettlement(
  harness: Harness,
  conversation: Conversation,
  submissionId: number,
  signInOf: SignInOf | undefined,
  context: Context,
): Promise<Settlement> {
  const submission = await harness.submission(submissionId as SubmissionId, context);
  // Submissions are numbered across the whole home, so check this one belongs to the session.
  if (submission === undefined || (await submission.status(context)).conversationId !== conversation.id) {
    refuse(`Unknown submission: ${submissionId}`);
  }
  const settled = await submission.wait(context);
  if (settled.status === "done" && settled.answer !== undefined) {
    const inRoom = (await threadOfSession(harness, conversation.id, context))?.place?.kind === "room";
    const answer = await entryById(conversation, settled.answer, context);
    const failure = await truncationFailure(answer, conversation, inRoom, context);
    return failure === undefined ? toSettlement(settled, answerText(answer, inRoom)) : { status: "unanswered", ...failure };
  }
  return toSettlement(settled, undefined, signInOf === undefined ? undefined : await failedRequestIn(conversation, signInOf, context));
}

/** `words` are the words of the answer a `done` submission points to. */
function toSettlement(record: SettledSubmissionRecord, words: string | undefined, failed?: FailedRequest): Settlement {
  if (record.status === "done") return { status: "answered", text: words ?? "" };
  const failure = failureOf(record, failed);
  if (failure.reason === "stopped") return { status: "cancelled" };
  return { status: "unanswered", ...failure };
}
