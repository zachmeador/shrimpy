import { type Api, clampThinkingLevel, type Model, type Models, type ModelThinkingLevel } from "@earendil-works/pi-ai";

/**
 * `models` with every request at a reasoning level its model supports. `off`
 * becomes the model's lowest level when it can't turn reasoning off, because Pi
 * otherwise leaves the level to a default, such as `high` for Claude Opus 5.5.
 *
 * Compaction summaries, which are all that Pi's engine uses `completeSimple`
 * for, are always asked for at `off`. Reasoning counts toward a summary's token
 * limit, and a summary that reaches the limit fails the turn that waits for it.
 */
export function atSupportedLevels(models: Models): Models {
  const supported = (model: Model<Api>, level: ModelThinkingLevel = "off") => {
    const nearest = clampThinkingLevel(model, level);
    return nearest === "off" ? undefined : nearest;
  };
  const changed: Pick<Models, "streamSimple" | "completeSimple"> = {
    streamSimple: (model, messages, options) =>
      models.streamSimple(model, messages, { ...options, reasoning: supported(model, options?.reasoning) }),
    completeSimple: (model, messages, options) => models.completeSimple(model, messages, { ...options, reasoning: supported(model) }),
  };
  return Object.assign(Object.create(models) as Models, changed);
}
