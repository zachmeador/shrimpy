import type { ModelId } from "../../contracts/agent/index.ts";
import type { ChatInput, HeardEvent, Watch, WatchResult } from "../inputs/index.ts";

/** A non-waking message heard in a thread while the session is mid-turn. */
export interface HeardDraft {
  readonly threadId: string;
  readonly event: HeardEvent;
  readonly at: number;
}

/**
 * What chat needs from the agent's records: feed cursor, taking chat events up,
 * passive mid-turn hearing, open watches and settling them, and stopping/choosing
 * a model for commands.
 */
export interface Admissions {
  cursor(): Promise<number | undefined>;
  readingStore(store: string): Promise<boolean>;
  setCursor(seq: number): Promise<void>;
  admit(draft: Omit<ChatInput, "earlier" | "missed" | "breadcrumbs">, position?: number): Promise<void>;
  isBusy(threadId: string): Promise<boolean>;
  hear(draft: HeardDraft, position?: number): Promise<boolean>;
  heardSeqs(threadId: string): Promise<readonly number[]>;
  watches(): Promise<readonly Watch[]>;
  settleWatch(id: string, result: WatchResult, at: number, position: number): Promise<void>;
  looked(threadId: string): Promise<number | undefined>;
  stopWork(threadId: string): Promise<void>;
  modelOf(threadId: string): Promise<{ used: ModelId; home: ModelId }>;
  useModel(thread: { threadId: string; channelId: string }, model: ModelId | null): Promise<{ before: ModelId; now: ModelId }>;
}
