import { isChat, isOccurrence, isProcess, isWatch, type Missed, type Outstanding, type Snapshot } from "./input.ts";

/**
 * Events preserved for a thread's next turn because the model never saw them:
 * `unacted` chat events (attached to the next chat input) and `missed`
 * non-repeating events (attached to the next input of any kind), oldest first.
 */
export type Unshown = { unacted: Snapshot[]; missed: Missed[] };

/**
 * Merge a skipped or unseen input into `kept` for the thread's next turn. Chat
 * events keep their backlog in sequence order; settled watches, process events,
 * and one-shot triggers are recorded under `missed` (standing triggers repeat,
 * so they are not recorded).
 */
export function unshownAfter(kept: Unshown, input: Outstanding): Unshown {
  const missed: Missed[] = isWatch(input)
    ? [{ kind: "watch", settled: input.settled }]
    : isProcess(input)
      ? [{ kind: "process", event: input.process }]
      : isOccurrence(input) && input.occurrence.trigger === null
        ? [{ kind: "once", occurrence: input.occurrence }]
        : [];
  const said = isChat(input) ? (input.backlog?.messages ?? []).filter((message) => message.kind === "posted") : [];
  return {
    unacted: isChat(input) ? inOrder([...kept.unacted, ...input.earlier, ...said, input.event]) : kept.unacted,
    missed: missedInOrder([...kept.missed, ...missed, ...input.missed]),
  };
}

/** Deduplicate chat snapshots by event ID and sort by sequence number. */
function inOrder(events: Snapshot[]): Snapshot[] {
  const byId = new Map(events.map((event) => [event.id, event]));
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}

/** Deduplicate missed events by ID and sort chronologically. */
function missedInOrder(missed: Missed[]): Missed[] {
  const byId = new Map(missed.map((each) => [missedId(each), each]));
  return [...byId.values()].sort((a, b) => missedAt(a) - missedAt(b));
}

function missedId(missed: Missed): string {
  if (missed.kind === "watch") return missed.settled.watch.id;
  return missed.kind === "process" ? missed.event.eventId : missed.occurrence.id;
}

function missedAt(missed: Missed): number {
  if (missed.kind === "watch") return missed.settled.at;
  return missed.kind === "process" ? missed.event.at : missed.occurrence.firedAt;
}

/**
 * Attach preserved `unacted` and `missed` events from `kept` onto a batch of
 * inputs starting a turn (chat events on the first chat input; missed events on
 * the first input), and return the updated inputs along with any remaining `kept`.
 */
export function takenWith(kept: Unshown, inputs: readonly Outstanding[]): { inputs: Outstanding[]; kept: Unshown } {
  const chat = inputs.findIndex(isChat);
  const taken = inputs.map((input, index) => {
    const missed = index === 0 ? missedInOrder([...kept.missed, ...input.missed]) : input.missed;
    return index === chat && isChat(input) ? { ...input, earlier: inOrder([...kept.unacted, ...input.earlier]), missed } : { ...input, missed };
  });
  return { inputs: taken, kept: { unacted: chat === -1 ? kept.unacted : [], missed: inputs.length === 0 ? kept.missed : [] } };
}
