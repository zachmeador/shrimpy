import { configure, type Tx } from "@earendil-works/pi-durable";
import { type SessionDefaults, sessionAgent } from "./defaults.durable.ts";
import { type SessionRecord, SessionsDoc } from "./documents.durable.ts";
import { sessionIn } from "./session-of.durable.ts";
import type { SessionThread } from "./thread-of.durable.ts";

/**
 * Find the session behind `thread`, or make it, in the commit `tx` belongs to.
 */
export async function openSession(tx: Tx, defaults: SessionDefaults, thread: SessionThread): Promise<SessionRecord> {
  const sessions = (await tx.doc(SessionsDoc)).sessions;
  const found = sessionIn(sessions, thread.threadId);
  if (found !== undefined) return found;
  const conversationId = (await tx.createConversation({ ownership: { kind: "ownerless" } })).id;
  await configure(tx, conversationId, sessionAgent(defaults, undefined));
  sessions[thread.threadId] = {
    conversationId,
    channelId: thread.channelId,
    unacted: [],
    missed: [],
    shown: {},
  };
  return sessions[thread.threadId]!;
}
