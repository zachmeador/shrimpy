import { readFinalText } from "../../contracts/agent/index.ts";
import { type Ending, isOccurrence, type Outstanding, type TurnOutcome } from "./input.ts";

/**
 * How a turn ended, as the record of the task that followed its input keeps it.
 * A turn that answered with a reply is answered and one that answered with
 * `END` or nothing is silent, whether or not the reply has anywhere to go. A
 * failed turn keeps its reason, and so does an input skipped behind a turn that
 * failed. An occurrence that no turn ran ended as it came saying it did, with
 * the reason it came with.
 */
export function endingOf(input: Outstanding, outcome: TurnOutcome): Ending {
  if (isOccurrence(input) && input.unrun !== undefined) return { ended: input.unrun.outcome, reason: input.unrun.reason };
  const ended: Ending["ended"] =
    outcome.kind === "answered" ? (readFinalText(outcome.text).kind === "reply" ? "answered" : "silent") : outcome.kind;
  const reason = outcome.kind === "failed" || outcome.kind === "skipped" ? outcome.reason : undefined;
  return reason === undefined ? { ended } : { ended, reason };
}
