import { asSentence, cutEnd, singleSpaced, withoutPeriod } from "../../lib/text/index.ts";
import { MAX_RECEIPT_DETAIL_LENGTH } from "../chat/index.ts";
import type { FailureReason } from "./shapes.ts";

/**
 * The most of a detail a sentence carries, so that what to do still fits in a
 * receipt, whose detail chat holds to 500 characters.
 */
const DETAIL_CHARACTERS = 300;

/** A detail as the end of a sentence, on one line and cut to fit. */
function detailSentence(detail: string): string {
  return asSentence(cutEnd(singleSpaced(detail), DETAIL_CHARACTERS, { ending: "…" }));
}

/** The part of a sentence that says what more there is to know, when there is: ": detail.", or ".". */
const andDetail = (detail: string | null): string => (detail === null || detail.trim() === "" ? "." : `: ${detailSentence(detail)}`);

/**
 * Why a turn ended without an answer, as one sentence or two for a person, with
 * what to do. `reason` is why, as a session's status and an unanswered
 * settlement carry it, and `detail` is what more the agent knows, or null.
 * Every client and the agent's receipts say a reason this way, so it reads the
 * same wherever it is shown.
 */
export function failureWords(reason: FailureReason, detail: string | null): string {
  switch (reason) {
    case "model_failed":
      return `The model failed${andDetail(detail)} Send it again, or try another model with /model.`;
    case "sign_in_failed":
      return detail === null || detail.trim() === "" ? "Sign-in failed." : asSentence(singleSpaced(detail));
    case "no_model":
      return `No model available${andDetail(detail)} Choose one with /model.`;
    case "stopped":
      return "The work was stopped before it answered. Send it again to start over.";
    case "kept_crashing":
      return "The agent stopped unexpectedly too many times while working on this, so it gave up. Check that it stays running, then send it again.";
    case "internal_error":
      return `The agent hit an internal error${andDetail(detail)} Send it again to try once more.`;
    case "updated":
      return `The agent could not go on with this after it was updated${andDetail(detail)} Send it again to start over.`;
    case "turn_ahead_failed":
      return "It was taken back before the agent reached it, because the turn ahead of it failed. Send it again.";
    case "other":
      return detail === null || detail.trim() === ""
        ? "The turn ended without an answer."
        : `The turn ended without an answer (${withoutPeriod(detailSentence(detail))}).`;
  }
}

export function signInDetail(what: string, said: string | undefined, fix: string | undefined): string {
  const after = fix === undefined ? "." : `. ${fix}`;
  const room = MAX_RECEIPT_DETAIL_LENGTH - 1 - what.length - ": ".length - after.length;
  if (said === undefined || room < 2) return `${what}${after}`;
  return `${what}: ${cutEnd(withoutPeriod(singleSpaced(said)), room, { ending: "…" })}${after}`;
}
