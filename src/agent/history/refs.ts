import { isThreadId } from "../../contracts/chat/index.ts";

const NUMBERED = /^(?:e(\d+)(?:\+(\d+))?|m(\d+))$/;

/** A reference accepted by `history({ action: "read" })`: a hit returned by `history({ action: "search" })`, or a whole thread. */
export type HistoryRef =
  | { readonly kind: "entry"; readonly threadId?: string; readonly entryId: number; readonly from: number }
  | { readonly kind: "message"; readonly threadId?: string; readonly seq: number }
  | { readonly kind: "thread"; readonly threadId: string };

/**
 * Parse a `history` ref (`e87`, `th_...#e87`, `m418`, `th_...#m418`, or `th_...`), or undefined if invalid. `e87+5200`
 * is entry 87 from character 5200 of its text. `e0` is valid: a Claude Code or agy agent's entries are numbered from 0
 * in each thread.
 */
export function parseHistoryRef(raw: string): HistoryRef | undefined {
  const text = raw.trim();
  if (isThreadId(text)) return { kind: "thread", threadId: text };
  const hash = text.indexOf("#");
  const threadId = hash === -1 ? undefined : text.slice(0, hash);
  if (threadId !== undefined && !isThreadId(threadId)) return undefined;
  const match = NUMBERED.exec(text.slice(hash + 1));
  if (match === null) return undefined;
  const [, entry, from = 0, message] = match;
  const number = Number(entry ?? message);
  if (!Number.isSafeInteger(number)) return undefined;
  const inThread = threadId === undefined ? {} : { threadId };
  if (entry === undefined) return { kind: "message", ...inThread, seq: number };
  return { kind: "entry", ...inThread, entryId: number, from: Number(from) };
}

/** Format a session entry ref: short (`e87`) in the current thread, qualified (`th_...#e87`) elsewhere, and with the character to start from (`e87+5200`) unless that is 0. */
export function formatEntryRef(entryId: number, threadId: string, currentThreadId?: string, from = 0): string {
  const ref = `e${String(entryId)}${from === 0 ? "" : `+${String(from)}`}`;
  return threadId === currentThreadId ? ref : `${threadId}#${ref}`;
}

/** Format a chat message ref (`th_...#m418`). */
export const formatMessageRef = (seq: number, threadId: string): string => `${threadId}#m${String(seq)}`;
