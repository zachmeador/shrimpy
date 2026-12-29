import { EFFORTS, isEffort } from "../../contracts/agent/index.ts";
import { DEFAULT_WORD } from "../../contracts/chat/index.ts";
import type { Admissions } from "./admissions.ts";

const UNCLEAR = `Usage: /effort, /effort <${EFFORTS.join("|")}>, or /effort ${DEFAULT_WORD}`;

/**
 * Handle `/effort` in a thread and return the single-line confirmation reply:
 * bare `/effort` shows the active level, an effort level overrides it from the
 * next turn, and `default` restores the agent default. The replies for a level
 * that stays the same are also true when the command is repeated, since a command
 * whose reply wasn't confirmed runs again.
 */
export async function actOnEffort(admissions: Admissions, thread: { threadId: string; channelId: string }, words: string): Promise<string> {
  const word = words.toLowerCase();
  if (word === "") return `Effort: ${await admissions.effortOf(thread.threadId)}.`;
  const wanted = word === DEFAULT_WORD ? null : isEffort(word) ? word : undefined;
  if (wanted === undefined) return UNCLEAR;
  const { before, now } = await admissions.useEffort(thread, wanted);
  if (before !== now) return `Switched effort to ${now} (was ${before}).`;
  return wanted === null ? `Effort reset to the agent's default (${now}).` : `Effort set to ${now} for this thread.`;
}
