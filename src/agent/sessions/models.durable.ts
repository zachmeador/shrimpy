import type { Api, Model, Models } from "@earendil-works/pi-ai";
import type { ModelRef } from "@earendil-works/pi-durable";
import { type AgentModel, modelWords } from "../../contracts/agent/index.ts";
import { asError } from "../../lib/errors/index.ts";
import { compare } from "../../lib/files/index.ts";
import { refuse } from "../../lib/refusal/index.ts";
import { upTo } from "../../lib/text/index.ts";
import { usableModels } from "../host/durable.ts";

export const isOwnModel = (model: ModelRef | undefined, home: ModelRef): boolean =>
  model !== undefined && (model.provider !== home.provider || model.modelId !== home.modelId);

/** What went wrong, with the cause under it when there is one. */
function why(thrown: unknown): string {
  const error = asError(thrown);
  return error.cause instanceof Error ? `${error.message}: ${error.cause.message}` : error.message;
}

/**
 * The models the agent can use now: those of a provider that has the keys or
 * the sign-in it needs, or is a server the agent's files declare. Keys are read
 * again at each call, so one that was added since the agent started counts.
 */
async function usable(models: Models): Promise<readonly Model<Api>[]> {
  try {
    return await usableModels(models);
  } catch (error) {
    refuse(`Couldn't load available models: ${why(error)}`);
  }
}

/** The models the agent can use now, by provider and then ID. */
export async function listModels(models: Models): Promise<AgentModel[]> {
  const found = await usable(models);
  return found
    .map(({ provider, id, name }) => ({ provider, id, name }))
    .sort((a, b) => compare(a.provider, b.provider) || compare(a.id, b.id));
}

/** Refuse `wanted` unless the agent can use it now, saying which models it can. */
export async function requireModel(models: Models, wanted: ModelRef): Promise<void> {
  const found = await usable(models);
  if (found.some(({ provider, id }) => provider === wanted.provider && id === wanted.modelId)) return;
  const ofProvider = found.filter(({ provider }) => provider === wanted.provider).map(({ id }) => id);
  if (ofProvider.length > 0) {
    refuse(
      `Unknown model "${wanted.modelId}" for provider "${wanted.provider}". ` +
        `Available: ${upTo(ofProvider.sort(compare)).join(", ")}.`,
    );
  }
  const providers = [...new Set(found.map(({ provider }) => provider))].sort(compare);
  if (providers.length === 0) refuse("No models configured. Add a provider key, sign-in, or model server.");
  const reason =
    models.getProvider(wanted.provider) === undefined
      ? `unknown provider "${wanted.provider}"`
      : `not signed in to "${wanted.provider}"`;
  refuse(`Can't use ${modelWords({ provider: wanted.provider, id: wanted.modelId })}: ${reason}. Available providers: ${upTo(providers).join(", ")}.`);
}
