import { isThreadId } from "../../contracts/chat/index.ts";

const NUMBERED = /^([em])(\d+)$/;

/** A reference returned by `history({ action: "search" })` and accepted by `history({ action: "read" })`. */
export type HistoryRef =
  | { readonly kind: "entry"; readonly threadId?: string; readonly entryId: number }
  | { readonly kind: "message"; readonly threadId?: string; readonly seq: number };

/** Parse a `history` ref (`e87`, `th_...#e87`, `m418`, or `th_...#m418`), or undefined if invalid. */
export function parseHistoryRef(raw: string): HistoryRef | undefined {
  const text = raw.trim();
  const hash = text.indexOf("#");
  const threadId = hash === -1 ? undefined : text.slice(0, hash);
  if (threadId !== undefined && !isThreadId(threadId)) return undefined;
  const match = NUMBERED.exec(text.slice(hash + 1));
  if (match === null) return undefined;
  const number = Number(match[2]);
  if (!Number.isSafeInteger(number)) return undefined;
  const inThread = threadId === undefined ? {} : { threadId };
  if (match[1] === "m") return { kind: "message", ...inThread, seq: number };
  return number > 0 ? { kind: "entry", ...inThread, entryId: number } : undefined;
}

/** Format a session entry ref: short (`e87`) in the current thread, qualified (`th_...#e87`) elsewhere. */
export const formatEntryRef = (entryId: number, threadId: string, currentThreadId?: string): string =>
  threadId === currentThreadId ? `e${String(entryId)}` : `${threadId}#e${String(entryId)}`;

/** Format a chat message ref (`th_...#m418`). */
export const formatMessageRef = (seq: number, threadId: string): string => `${threadId}#m${String(seq)}`;
