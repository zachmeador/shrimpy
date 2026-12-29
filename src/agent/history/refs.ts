import { isThreadId } from "../../contracts/chat/index.ts";

const NUMBERED = /^([em])(\d+)$/;

/** A reference accepted by `history({ action: "read" })`: a hit returned by `history({ action: "search" })`, or a whole thread. */
export type HistoryRef =
  | { readonly kind: "entry"; readonly threadId?: string; readonly entryId: number }
  | { readonly kind: "message"; readonly threadId?: string; readonly seq: number }
  | { readonly kind: "thread"; readonly threadId: string };

/**
 * Parse a `history` ref (`e87`, `th_...#e87`, `m418`, `th_...#m418`, or `th_...`), or undefined if invalid. `e0` is
 * valid: a Claude Code or agy agent's entries are numbered from 0 in each thread.
 */
export function parseHistoryRef(raw: string): HistoryRef | undefined {
  const text = raw.trim();
  if (isThreadId(text)) return { kind: "thread", threadId: text };
  const hash = text.indexOf("#");
  const threadId = hash === -1 ? undefined : text.slice(0, hash);
  if (threadId !== undefined && !isThreadId(threadId)) return undefined;
  const match = NUMBERED.exec(text.slice(hash + 1));
  if (match === null) return undefined;
  const number = Number(match[2]);
  if (!Number.isSafeInteger(number)) return undefined;
  const inThread = threadId === undefined ? {} : { threadId };
  if (match[1] === "m") return { kind: "message", ...inThread, seq: number };
  return { kind: "entry", ...inThread, entryId: number };
}

/** Format a session entry ref: short (`e87`) in the current thread, qualified (`th_...#e87`) elsewhere. */
export const formatEntryRef = (entryId: number, threadId: string, currentThreadId?: string): string =>
  threadId === currentThreadId ? `e${String(entryId)}` : `${threadId}#e${String(entryId)}`;

/** Format a chat message ref (`th_...#m418`). */
export const formatMessageRef = (seq: number, threadId: string): string => `${threadId}#m${String(seq)}`;
