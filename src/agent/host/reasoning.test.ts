import assert from "node:assert/strict";
import { test } from "node:test";
import { tempDir } from "../../lib/testing/index.ts";
import { fauxModels } from "../testing/index.ts";
import { atSupportedLevels } from "./reasoning.ts";

test("a model that can't turn reasoning off is asked for its lowest level, for `off` and for a summary", async (t) => {
  const sent: unknown[] = [];
  const { models, model } = fauxModels({ home: tempDir(t, "reasoning"), onRequest: (request) => sent.push(request.options?.reasoning) });
  const always = { ...models.getModel(model.provider, model.modelId)!, reasoning: true, thinkingLevelMap: { off: null, minimal: null } };
  const wrapped = atSupportedLevels(models);
  const messages = { messages: [{ role: "user" as const, content: "hi", timestamp: 0 }] };

  await wrapped.streamSimple(always, messages).result();
  await wrapped.streamSimple(always, messages, { reasoning: "max" }).result();
  await wrapped.completeSimple(always, messages, { reasoning: "high" });
  assert.deepEqual(sent, ["low", "high", "low"]);
});
