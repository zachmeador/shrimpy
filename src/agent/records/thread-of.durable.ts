import type { Context } from "@earendil-works/chord/context";
import type { DocumentReader } from "@earendil-works/pi-durable";
import type { Place } from "../inputs/index.ts";
import { SessionsDoc } from "./documents.durable.ts";

/** The thread a session is behind, and that thread's channel. */
export interface SessionThread {
  threadId: string;
  channelId: string;
}

/** The thread the session `conversationId` is behind, with where it is as chat last said, or undefined if not found. */
export async function threadOfSession(
  read: DocumentReader,
  conversationId: number,
  context: Context,
): Promise<(SessionThread & { place?: Place }) | undefined> {
  const sessions = (await read.snapshot(SessionsDoc, context))?.sessions ?? {};
  for (const [threadId, record] of Object.entries(sessions)) {
    if (record.conversationId === conversationId) return { threadId, channelId: record.channelId, ...(record.place === undefined ? {} : { place: record.place }) };
  }
  return undefined;
}
