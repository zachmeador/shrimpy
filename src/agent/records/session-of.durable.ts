import type { Context } from "@earendil-works/chord/context";
import type { DocumentReader } from "@earendil-works/pi-durable";
import { type SessionRecord, SessionsDoc } from "./documents.durable.ts";

export function sessionIn(sessions: Record<string, SessionRecord>, threadId: string): SessionRecord | undefined {
  return Object.hasOwn(sessions, threadId) ? sessions[threadId] : undefined;
}

export async function sessionOfThread(read: DocumentReader, threadId: string, context: Context): Promise<SessionRecord | undefined> {
  return sessionIn((await read.snapshot(SessionsDoc, context))?.sessions ?? {}, threadId);
}
