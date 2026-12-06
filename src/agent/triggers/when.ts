import { delayMs, normalizeDelay } from "../../contracts/agent/index.ts";
import * as words from "./words.ts";

/** Shortest and longest delay for a one-shot trigger, in milliseconds. */
export const SHORTEST_ONCE = 1_000;
export const LONGEST_ONCE = delayMs("366d");

/** When a one-shot trigger is due, or why what was asked for can't be used. */
export type When = { due: number } | { problem: string };

/** Parse `in` (delay) or `at` (ISO 8601 with offset) relative to `now`. */
export function readWhen(asked: { in?: string | undefined; at?: string | undefined }, now: number): When {
  const delay = given(asked.in);
  const at = given(asked.at);
  if (delay !== undefined && at !== undefined) {
    return { problem: words.IN_OR_AT };
  }

  let due: number;
  if (delay !== undefined) {
    const wait = normalizeDelay(delay);
    if (wait === undefined) {
      return { problem: words.unreadableDelay(delay) };
    }
    due = now + delayMs(wait);
  } else if (at !== undefined) {
    const time = timeOf(at);
    if (time === undefined) {
      return { problem: words.unreadableTime(at) };
    }
    if (time <= now) {
      return { problem: words.inThePast(at, now) };
    }
    due = time;
  } else {
    return { problem: words.SAY_WHEN_ONCE };
  }

  if (due - now < SHORTEST_ONCE) return { problem: words.shortestWait(SHORTEST_ONCE) };
  if (due - now > LONGEST_ONCE) return { problem: words.longestWait(LONGEST_ONCE) };
  return { due };
}

function given(text: string | undefined): string | undefined {
  const trimmed = text?.trim();
  return trimmed === undefined || trimmed === "" ? undefined : trimmed;
}

const ISO_TIME =
  /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})T(?<hour>\d{2}):(?<minute>\d{2})(?::(?<second>\d{2})(?:\.\d+)?)?(?:Z|[+-](?<offsetHour>\d{2}):(?<offsetMinute>\d{2}))$/;

function timeOf(text: string): number | undefined {
  const parts = ISO_TIME.exec(text)?.groups;
  if (parts === undefined) return undefined;
  const part = (name: string): number => Number(parts[name] ?? 0);
  const month = part("month");
  const lastDay = new Date(Date.UTC(part("year"), month, 0)).getUTCDate();
  const real =
    month >= 1 &&
    month <= 12 &&
    part("day") >= 1 &&
    part("day") <= lastDay &&
    part("hour") <= 23 &&
    part("minute") <= 59 &&
    part("second") <= 59 &&
    part("offsetHour") <= 23 &&
    part("offsetMinute") <= 59;
  if (!real) return undefined;
  const time = Date.parse(text);
  return Number.isNaN(time) ? undefined : time;
}
