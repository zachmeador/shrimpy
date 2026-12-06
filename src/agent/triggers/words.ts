import { oneLine } from "../../lib/plain/index.ts";
import { withoutPeriod } from "../../lib/text/index.ts";
import { howLong, localTime } from "../../lib/time/index.ts";
import { CAN_END_TURN } from "../inputs/index.ts";

export const TRIGGER_DESCRIPTION =
  "Schedule, list, pause, resume, or remove triggers. " +
  "Use action: \"add\" with in/at for a one-time wakeup (defaults to this thread) or with name + every/cron for a recurring trigger (defaults to this thread unless then: \"note\"). " +
  "Use pause/resume with a standing trigger's name, and remove with either a standing trigger's name or a one-time trigger's ID (once_...).";

export const TRIGGER_ACTION = "What to do: add, list, pause, resume, or remove a trigger.";
export const TRIGGER_NAME = "Trigger name (for standing add/pause/resume/remove) or one-time ID once_... (for remove).";
export const TRIGGER_IN = "One-time delay, e.g. 30s, 5m, 2h, 1d.";
export const TRIGGER_AT = "One-time ISO 8601 timestamp with offset, e.g. 2026-10-05T09:00:00-04:00.";
export const TRIGGER_EVERY = "Recurring interval, e.g. 15m, 1h, 1d (at least 1m).";
export const TRIGGER_CRON = "Five-field cron schedule, e.g. \"0 8 * * *\".";
export const TRIGGER_TIMEZONE = "IANA time zone for cron, e.g. America/New_York.";
export const TRIGGER_PROMPT = "Instructions to wake with when the trigger fires (optional only for then: note).";
export const TRIGGER_THREAD = "Target thread ID (th_...). Defaults to the current thread (omit for then: note).";
export const TRIGGER_OVERLAP = "For recurring triggers: skip or allow overlapping occurrences (default skip).";
export const TRIGGER_CHECK = "One-line shell check command run before waking on a recurring trigger.";
export const TRIGGER_WHEN = "What counts as news for check (default changed).";
export const TRIGGER_THEN = "wake this thread (default) or note to breadcrumbs/<name>.md.";
export const TRIGGER_TIMEOUT = "Check timeout, e.g. 30s or 2m (default 1m, max 10m).";

export const NO_TRIGGERS = "No triggers are set.";
export const STANDING_TRIGGERS = "Standing triggers:";
export const ON = "on";
export const OFF = "off";
export const breadcrumb = (name: string): string => `breadcrumbs/${name}.md`;
export const inThread = (threadId: string): string => `thread ${threadId}`;
export const PAUSED = "paused";
export const nextAt = (time: number): string => `next ${localTime(time)}`;
export const ONCE_TRIGGERS = "One-time triggers:";
export const onceRow = (id: string, due: number, threadId: string, prompt: string): string => `- ${id} at ${localTime(due)} in ${threadId}: ${oneLine(prompt)}`;

export const NOT_BOTH = "Give in/at for a one-time trigger, or every/cron for a recurring trigger — not both.";
export const SAY_WHEN = "Say when it runs: give in/at for a one-time trigger, or name + every/cron for a recurring trigger.";
export const RECURRING_ONLY = "check, when, then, and overlap are for recurring triggers (every/cron), not one-time triggers (in/at).";
export const NO_PROMPT = "Write a prompt: what you want to do when the one-time trigger fires.";
export const promptTooLong = (length: number, most: number): string => `The prompt is ${length} characters, and the most is ${most}.`;
export const NO_THREAD = "This session has no thread; give thread: th_....";
export const notAThreadId = (wanted: string): string => `thread: ${wanted} should be a thread ID such as th_4k9x2m7q0b3d.`;
export const tooManyWaiting = (waiting: number): string => `${waiting} one-time triggers are already waiting in that thread, which is the most allowed.`;
export const IN_THIS_THREAD = "in this thread";
export const inThatThread = (threadId: string): string => `in thread ${threadId}`;
export const scheduledOnce = (id: string, where: string, due: number, wait: number): string =>
  `Scheduled one-time trigger ${id} ${where} for ${localTime(due)} (in ${howLong(wait)}). ${CAN_END_TURN}`;

export const NO_NAME = "Give a name for the recurring trigger (e.g. name: \"daily-research\").";
export const nextRun = (time: number): string => ` Next run: ${localTime(time)}.`;
export const savedTrigger = (replaced: boolean, name: string, schedule: string, where: string, next: string): string =>
  `${replaced ? "Updated" : "Scheduled"} trigger ${name} (${schedule}, ${where}).${next}`;
export const nothingWritten = (why: string): string => `Nothing was written: ${why}.`;
export const couldNotSave = (name: string, why: string): string => `Could not save trigger ${name}: ${why}`;

export const nameToSwitch = (enabled: boolean): string => `Give name to ${enabled ? "resume" : "pause"} a standing trigger.`;
export function switched(changed: boolean, enabled: boolean, name: string): string {
  const verb = enabled ? "Resumed" : "Paused";
  const state = enabled ? "already on" : "already paused";
  return changed ? `${verb} trigger ${name}.` : `Trigger ${name} is ${state}.`;
}
export const notChanged = (name: string, why: string): string => `triggers/${name}.md was not changed: ${why}.`;
export const couldNotChange = (name: string, why: string): string => `Could not change trigger ${name}: ${why}`;

export const NAME_TO_REMOVE = "Give name (or one-time ID once_...) to remove a trigger.";
export const cancelledOnce = (id: string): string => `Cancelled one-time trigger ${id}.`;
export const removed = (name: string): string => `Removed trigger ${name}.`;
export const couldNotRemove = (name: string, why: string): string => `Could not remove trigger ${name}: ${why}`;
export const noPendingOnce = (id: string): string => `There is no pending one-time trigger called ${id}.`;

export const IN_OR_AT = "Give in or at, not both. in is a delay like 5m; at is an ISO 8601 time with an offset like 2026-10-05T09:00:00-04:00.";
export const unreadableDelay = (delay: string): string => `in: "${delay}" is not a delay I can read. Write a whole number and a unit: 30s, 5m, 2h or 1d.`;
export const unreadableTime = (at: string): string => `at: "${at}" is not a time I can read. Write ISO 8601 with an offset, such as 2026-10-05T09:00:00-04:00.`;
export const inThePast = (at: string, now: number): string => `at: "${at}" is in the past. It is ${localTime(now)} now. Give a later time, or use in.`;
export const SAY_WHEN_ONCE = "Say when: give in (such as 30s, 5m, 2h or 1d) or at (ISO 8601 with an offset).";
export const shortestWait = (ms: number): string => `The shortest wait is ${howLong(ms)}. Give a longer one.`;
export const longestWait = (ms: number): string => `The longest wait is ${howLong(ms)}. Give a shorter one.`;

/** What an occurrence says when the agent ended while its check ran. */
export const interruptedWhile = (byHand: boolean): string =>
  `The agent stopped while the check was running, so the check was not run again for this occurrence. ${
    byHand ? "Fire the trigger again to run it." : "The next occurrence runs it."
  }`;
/** What an occurrence says when its check found news, which it wrote to the trigger's breadcrumb. */
export const notedIn = (trigger: string): string => `Its check printed news, which it wrote to breadcrumbs/${trigger}.md.`;
export const NO_SHELL = "the agent has no shell to run it in";
export const timedOut = (timeout: string): string => `it did not finish in ${timeout}, so it was stopped`;
export const exitedWith = (status: number): string => `it exited with status ${String(status)}`;
/** Why a check failed when it could not be started. */
export const notStarted = (why: string): string => `it could not be started: ${why}`;

export const checkFailed = (what: string, end: string): string =>
  `The check failed: ${withoutPeriod(what.trimEnd())}.${end === "" ? "" : ` The end of what it printed on standard error: ${end}`}`;

export const NO_THREAD_TO_RUN_IN = "The trigger has no thread to run in.";
export const CHANGED_WHILE_MADE = "The trigger was changed while its occurrence was being made, so it did not run.";
export const LAST_STILL_GOING = "The last occurrence was still going.";
export const noTrigger = (name: string): string => `This agent has no trigger called ${name}.`;
export const changedWhileRun = (name: string): string => `The trigger ${name} was changed as it was being run, so it did not run. Run it again.`;
