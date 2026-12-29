import type { Effort, ModelId } from "../../contracts/agent/index.ts";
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
  /** Formatted fixed model string for external-harness agents, or undefined for Pi agents. */
  fixedModel(): string | undefined;
  /** Effective reasoning effort for `threadId`, formatted for display. */
  effortOf(threadId: string): Promise<string>;
  /** Set or clear (`null`) a thread's reasoning effort override and return the formatted before/after values. */
  useEffort(thread: { threadId: string; channelId: string }, effort: Effort | null): Promise<{ before: string; now: string }>;
}
