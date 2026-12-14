import { asSentence, cutEnd, singleSpaced, withoutPeriod } from "../../lib/text/index.ts";
import { MAX_RECEIPT_DETAIL_LENGTH } from "../chat/index.ts";
import type { FailureReason } from "./shapes.ts";

/**
 * Maximum detail length embedded in a failure string so the full message still
 * fits inside chat's 500-character receipt detail limit.
 */
const DETAIL_CHARACTERS = 300;

function detailSentence(detail: string): string {
  return asSentence(cutEnd(singleSpaced(detail), DETAIL_CHARACTERS, { ending: "…" }));
}

const andDetail = (detail: string | null): string => (detail === null || detail.trim() === "" ? "." : `: ${detailSentence(detail)}`);

/** User-facing reason a turn ended without a reply, shared by receipts and `/status`. */
export function failureWords(reason: FailureReason, detail: string | null): string {
  switch (reason) {
    case "model_failed":
      return `Model error${andDetail(detail)}`;
    case "sign_in_failed":
      return detail === null || detail.trim() === "" ? "Sign-in failed." : asSentence(singleSpaced(detail));
    case "no_model":
      return `No model available${andDetail(detail)} Choose one with /model.`;
    case "stopped":
      return "Stopped before replying.";
    case "kept_crashing":
      return "Agent crashed repeatedly.";
    case "internal_error":
      return `Internal error${andDetail(detail)}`;
    case "updated":
      return `Interrupted by update${andDetail(detail)}`;
    case "turn_ahead_failed":
      return "Skipped because the previous turn failed.";
    case "other":
      return detail === null || detail.trim() === ""
        ? "Turn ended without a reply."
        : `Turn ended without a reply: ${detailSentence(detail)}`;
  }
}

export function signInDetail(what: string, said: string | undefined, fix: string | undefined): string {
  const after = fix === undefined ? "." : `. ${fix}`;
  const room = MAX_RECEIPT_DETAIL_LENGTH - 1 - what.length - ": ".length - after.length;
  if (said === undefined || room < 2) return `${what}${after}`;
  return `${what}: ${cutEnd(withoutPeriod(singleSpaced(said)), room, { ending: "…" })}${after}`;
}
