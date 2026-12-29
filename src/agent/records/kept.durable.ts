import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  type Breadcrumb,
  BREADCRUMB_BUDGET,
  type Breadcrumbs,
  type Missed,
  type Outstanding,
  type Place,
  type Snapshot,
  unshownAfter,
} from "../inputs/index.ts";
import { copyOf, type SessionRecord } from "./documents.durable.ts";

/** Enough of a breadcrumb's text to tell whether it has changed. */
const digestOf = (text: string): string => createHash("sha256").update(text).digest("hex").slice(0, 16);

/** The chat events kept for the session's next chat event, oldest first. The session keeps none afterwards. */
export function takeEvents(session: SessionRecord): Snapshot[] {
  const events = copyOf(session.unacted);
  session.unacted = [];
  return events;
}

/** What the session kept as missed, oldest first. The session keeps none afterwards. */
export function takeMissed(session: SessionRecord): Missed[] {
  const missed = copyOf(session.missed);
  if (missed.length > 0) session.missed = [];
  return missed;
}

/**
 * The breadcrumbs the session is shown with its next input: the files, in the
 * order they come in, whose text differs from what it was last shown, as many as
 * fit in `BREADCRUMB_BUDGET`, and how many more there are.
 */
export function takeBreadcrumbs(session: SessionRecord, files: readonly Breadcrumb[]): Breadcrumbs | undefined {
  const shown = session.shown;
  const differ = files.filter(({ name, text }) => shown[name] !== digestOf(text));
  const carried: Breadcrumb[] = [];
  let left = BREADCRUMB_BUDGET;
  for (const file of differ) {
    left -= file.text.length;
    if (left < 0) break;
    carried.push(file);
  }
  const now: Record<string, string> = {};
  for (const { name, text } of files) {
    const digest = carried.some((each) => each.name === name) ? digestOf(text) : shown[name];
    if (digest !== undefined) now[name] = digest;
  }
  const kept = Object.keys(now).length === Object.keys(shown).length && Object.entries(now).every(([name, digest]) => shown[name] === digest);
  if (!kept) session.shown = now;
  if (carried.length === 0) return undefined;
  const more = differ.length - carried.length;
  return {
    files: carried.map(({ name, text }) => ({ name, text })),
    ...(more > 0 ? { more } : {}),
  };
}

/** What an input carries of what was missed and the breadcrumbs it was handed. */
export function carrying(
  missed: Missed[],
  breadcrumbs?: Breadcrumbs,
): { missed: Missed[]; breadcrumbs?: Breadcrumbs } {
  return { missed, ...(breadcrumbs === undefined ? {} : { breadcrumbs }) };
}

/** Where the session's thread is, as a copy, or nothing if not yet learned. */
export function keptPlace(session: SessionRecord): Place | undefined {
  return session.place === undefined ? undefined : copyOf(session.place);
}

/** Keep where a session's thread is, as chat says it now. */
export function learnPlace(session: SessionRecord, place: Place): void {
  if (session.place !== undefined && isDeepStrictEqual(copyOf(session.place), place)) return;
  session.place = copyOf(place);
}

/** Preserve unshown events from a skipped input for the next turn and forget its breadcrumbs so they are shown again. */
export function keepSkipped(session: SessionRecord, input: Outstanding): void {
  const kept = unshownAfter({ unacted: copyOf(session.unacted), missed: copyOf(session.missed) }, input);
  if (!isDeepStrictEqual(kept.unacted, copyOf(session.unacted))) session.unacted = kept.unacted;
  if (!isDeepStrictEqual(kept.missed, copyOf(session.missed))) session.missed = kept.missed;
  if (input.breadcrumbs !== undefined) {
    const shown = copyOf(session.shown);
    const carried = new Map(input.breadcrumbs.files.map(({ name, text }) => [name, digestOf(text)]));
    session.shown = Object.fromEntries(Object.entries(shown).filter(([name, digest]) => carried.get(name) !== digest));
  }
}
