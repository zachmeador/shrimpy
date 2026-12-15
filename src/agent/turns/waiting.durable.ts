import type { Context } from "@earendil-works/chord/context";
import type { ConversationId, Harness, SubmissionId } from "@earendil-works/pi-durable";
import { type Outstanding, requestIdOf } from "../inputs/index.ts";
import { TURN_TASK } from "./turn-task.durable.ts";

export async function waitingIn(harness: Harness, conversationId: ConversationId, context: Context): Promise<Map<SubmissionId, Outstanding>> {
  const { tasks, submissions } = await harness.inspect(context);
  const followed = new Map<string, Outstanding>();
  for (const { record } of tasks) {
    if (record.kind !== TURN_TASK || record.conversationId !== conversationId) continue;
    const input = record.input as Outstanding;
    followed.set(requestIdOf(input), input);
  }
  const waiting = new Map<SubmissionId, Outstanding>();
  for (const submission of submissions) {
    if (submission.conversationId !== conversationId || submission.status !== "queued" || submission.requestId === undefined) continue;
    const input = followed.get(submission.requestId);
    if (input !== undefined) waiting.set(submission.id, input);
  }
  return waiting;
}
