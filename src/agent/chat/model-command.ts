import { modelChoiceIn, type ModelId, modelWords, sameModel } from "../../contracts/agent/index.ts";
import { DEFAULT_WORD } from "../../contracts/chat/index.ts";
import { isRefusal } from "../../lib/refusal/index.ts";
import type { Admissions } from "./admissions.ts";

/** What the words after `/model` ask for. */
export type ModelAsk =
  /** Nothing: say which model the thread runs on. */
  | { kind: "show" }
  /** `default`: follow the agent's default model again. */
  | { kind: "default" }
  /** A model written as its provider, a slash and its ID. */
  | { kind: "use"; model: ModelId }
  /** Anything else, which names no model. */
  | { kind: "unclear" };

/** What the words after `/model` ask for. A model is one word. */
function modelAskOf(words: string): ModelAsk {
  if (words === "") return { kind: "show" };
  if (words.toLowerCase() === DEFAULT_WORD) return { kind: "default" };
  const model = /\s/.test(words) ? undefined : modelChoiceIn(words);
  return model === undefined ? { kind: "unclear" } : { kind: "use", model };
}

const UNCLEAR = "Usage: /model, /model <provider/id>, or /model default";

/**
 * What a person's `/model` does in a thread, and the one line the agent says
 * about it there. The session behind the thread is made to use the model from
 * its next request, or to follow the agent's default model again, and the line
 * says which model the thread runs on now and which it ran on before, or that
 * nothing changed because it already ran on that one. A model the agent can't
 * use is answered with why, in the words of the agent's refusal, which say which
 * it can use, and the thread keeps the model it had. With nothing after it,
 * `/model` says which model the thread runs on and which is the agent's
 * default, and changes nothing.
 */
export async function actOnModel(admissions: Admissions, thread: { threadId: string; channelId: string }, words: string): Promise<string> {
  const fixed = admissions.fixedModel();
  if (fixed !== undefined) return words === "" ? `Model: ${fixed}.` : `Model is fixed for this agent: ${fixed}.`;
  const ask = modelAskOf(words);
  if (ask.kind === "unclear") return UNCLEAR;
  if (ask.kind === "show") {
    const { used, home } = await admissions.modelOf(thread.threadId);
    return sameModel(used, home)
      ? `Model: ${modelWords(used)} (default).`
      : `Model: ${modelWords(used)} (default: ${modelWords(home)}).`;
  }
  try {
    const { before, now } = await admissions.useModel(thread, ask.kind === "default" ? null : ask.model);
    return sameModel(before, now)
      ? `Already using ${modelWords(now)}.`
      : `Switched model to ${modelWords(now)} (was ${modelWords(before)}).`;
  } catch (error) {
    if (isRefusal(error)) return error.message;
    throw error;
  }
}
