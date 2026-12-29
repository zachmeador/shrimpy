import {
  type Api,
  createModels,
  createProvider,
  type Model,
  type Models,
  type Provider,
  type ProviderStreams,
} from "@earendil-works/pi-ai";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import type { ModelRef } from "@earendil-works/pi-durable";
import { modelWords, signInDetail } from "../../contracts/agent/index.ts";
import { loadHome, type ProviderPaths, providerPaths, readDefaultModel } from "../../contracts/agent/node.ts";
import { asError } from "../../lib/errors/index.ts";
import type { LeftOut } from "../../lib/files/index.ts";
import { ConfigError } from "../../lib/json-config/index.ts";
import { listed, upTo } from "../../lib/text/index.ts";
import { builtinProviders } from "./builtin-providers.ts";
import { credentialStore, heldIn, NO_AMBIENT_AUTH } from "./credentials.ts";
import { type CustomApi, type CustomProvider, readCustomProviders } from "./custom-providers.ts";
import { toSignIn, wayOf } from "./sign-in.ts";
import { signInFix, type SignInPlace, signInTrouble } from "./sign-in-failure.ts";

export interface ModelRuntimeOptions {
  /** The home's models.json: providers it declares. */
  readonly modelsFile: string;
  /** The home's auth.json: keys and sign-ins for providers. */
  readonly authFile: string;
  /** The home's agent.json, which the messages name when the model is to be named there. */
  readonly configFile: string;
  /**
   * The folder's `providers/` directory, when the agent was told of one: what
   * the home doesn't declare or hold comes from its models.json and auth.json,
   * and a model its agent.json doesn't name from its default-model.json.
   * Without it the agent has only what its home holds. The agent is told where
   * it is and never looks for it.
   */
  readonly providers?: string;
  /**
   * The model the home's agent.json names, if it names one. It is asked at the
   * start and at every reload that isn't given another, so it reads the file as
   * it is then.
   */
  readonly named?: () => ModelRef | undefined;
}

/** What a reload found. */
export interface ModelReload {
  /** The model the home starts with now, when it can be used. Without one the agent keeps the model it had. */
  readonly model: ModelRef | undefined;
  /** Whether the home's agent.json names that model, as against the folder's default-model.json. False with no model. */
  readonly fromHome: boolean;
  /** The files that could not be used, and the one that names the model when that can't be used, each with why. */
  readonly leftOut: readonly LeftOut[];
}

/** The model runtime, and the model the agent starts with. */
export interface ModelRuntime {
  readonly models: Models;
  readonly model: ModelRef;
  /** Whether the home's agent.json names `model`, as against the folder's default-model.json. */
  readonly fromHome: boolean;
  /** The model the folder's default-model.json names, read now, or undefined when the agent was told of no folder or the file names none. */
  folderDefault(): ModelRef | undefined;
  /**
   * The files `reload` reads: the home's agent.json, the models.json files and
   * the folder's default-model.json. An agent that looks at them can tell when a
   * reload would find something new. The auth.json files are not among them,
   * since a key or a sign-in is read again at every request.
   */
  readonly files: readonly string[];
  /**
   * Read again the model the home starts with and the servers that the
   * models.json files declare, and set the servers on `models`: a server
   * declared since the last reading can be named from now on, one that changed
   * is used from the next request, and one that is gone is dropped, with the
   * built-in provider of its name back if there is one. A request that is
   * running goes on as it began. A file that cannot be used, or a model that
   * cannot, is named in the answer and never makes this fail, and a models.json
   * that cannot be used leaves the servers it declared as they were. A caller
   * that has read agent.json gives the model it names as `named`.
   */
  reload(named?: () => ModelRef | undefined): Promise<ModelReload>;
  signInOf(provider: string): SignInPlace | undefined;
}

/** The agent has no model to start with, or the one it has cannot be used, and what to do about it. */
export class ModelSetupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelSetupError";
  }
}

const STREAMS: Record<CustomApi, () => ProviderStreams> = {
  "openai-completions": openAICompletionsApi,
  "anthropic-messages": anthropicMessagesApi,
};

/** The files a person changes to make a model usable: the home's, and the folder's when the agent was told of one. */
interface Files {
  readonly models: readonly string[];
  /** The home's auth.json, then the folder's. */
  readonly auth: readonly [string, ...string[]];
}

/** The providers that models.json files declare, each with the file it is declared in. */
type Declared = ReadonlyMap<string, { readonly provider: CustomProvider; readonly file: string }>;

/** The model an agent starts with, and the file that names it. */
interface Start {
  readonly model: ModelRef;
  readonly file: string;
}

const EXAMPLE_MODEL = '{"provider": "local", "id": "qwen3.8-27b"}';

/** The model the folder's default-model.json names, or undefined with no folder or none named there. */
function folderDefault(folder: ProviderPaths | undefined): ModelRef | undefined {
  const fallback = folder === undefined ? undefined : readDefaultModel(folder.defaultModel);
  return fallback === undefined ? undefined : { provider: fallback.provider, modelId: fallback.id };
}

function startOf(configFile: string, named: ModelRef | undefined, folder: ProviderPaths | undefined): Start | undefined {
  if (named !== undefined) return { model: named, file: configFile };
  const fallback = folderDefault(folder);
  return fallback === undefined || folder === undefined ? undefined : { model: fallback, file: folder.defaultModel };
}

export function agentStart(home: string, providers: string): { readonly name: string; readonly model: ModelRef | undefined } {
  const { name, paths, model, harness } = loadHome(home);
  if (harness !== undefined) return { name, model: undefined };
  return { name, model: startOf(paths.config, model === undefined ? undefined : { provider: model.provider, modelId: model.id }, providerPaths(providers))?.model };
}

/** The model its agent.json names, or else the folder's default. With neither the agent has none, and the error says what to do. */
function startingModel(configFile: string, named: ModelRef | undefined, folder: ProviderPaths | undefined): Start {
  const start = startOf(configFile, named, folder);
  if (start !== undefined) return start;
  const explained = `Name one in ${configFile}, as "model": ${EXAMPLE_MODEL}`;
  throw new ModelSetupError(
    folder === undefined
      ? `The agent has no model to start with: ${configFile} names none. ${explained}.`
      : `The agent has no model to start with: ${configFile} names none, and ${folder.defaultModel} is not there. ` +
          `${explained}, or put ${EXAMPLE_MODEL} in ${folder.defaultModel} for every agent that names none.`,
  );
}

/** What the models.json files declare: the home's file comes first, and a provider that two files declare is the first one's. */
function declaredBy(read: ReadonlyMap<string, readonly CustomProvider[]>, files: readonly string[]): Declared {
  const declared = new Map<string, { provider: CustomProvider; file: string }>();
  for (const file of files) {
    for (const provider of read.get(file) ?? []) {
      if (!declared.has(provider.id)) declared.set(provider.id, { provider, file });
    }
  }
  return declared;
}

/**
 * A file that could not be used, as a reload names it. A problem in a config
 * file starts with the file, which is left off the reason; any other problem is
 * about `fallback`, the file that names what could not be used.
 */
function leftOutOf(error: unknown, fallback: string, known: readonly string[]): LeftOut {
  const message = asError(error).message;
  if (error instanceof ConfigError) {
    const file = known.find((candidate) => message.startsWith(`${candidate}: `));
    if (file !== undefined) return { file, reason: message.slice(file.length + 2) };
  }
  return { file: fallback, reason: message };
}

/**
 * The model runtime for one home: Pi's built-in providers with the keys and
 * sign-ins in the auth.json files, plus the providers that the models.json files
 * declare. The home's file comes first in each pair: it is the one used for a
 * provider it holds an entry for or declares, and a provider the home declares
 * takes its key from the home alone. A provider that models.json declares
 * replaces a built-in one with the same ID. The model the agent starts
 * with is the one its agent.json names, or else the folder's default. Fails
 * with a message that says what to change if there is none, or it is unusable.
 * The runtime can read the model and the servers again: see `reload`.
 */
export async function buildModels(options: ModelRuntimeOptions): Promise<ModelRuntime> {
  const folder = options.providers === undefined ? undefined : providerPaths(options.providers);
  const named = options.named ?? ((): undefined => undefined);
  const start = startingModel(options.configFile, named(), folder);
  const files: Files = {
    models: folder === undefined ? [options.modelsFile] : [options.modelsFile, folder.models],
    auth: folder === undefined ? [options.authFile] : [options.authFile, folder.auth],
  };
  let read: ReadonlyMap<string, readonly CustomProvider[]> = new Map(
    files.models.map((file) => [file, readCustomProviders(file)]),
  );
  // A provider the home declares is the home's whole: its server takes no key that the folder holds for that name.
  // The credentials look at this set at every request, so a reload changes it where it is.
  const own = new Set<string>();
  const shared = folder === undefined ? undefined : { file: folder.auth, except: own };
  const credentials = credentialStore(options.authFile, shared);
  // A file that doesn't fit stops the start here, naming itself, and not at the first request.
  await credentials.list();
  const models = createModels({ credentials, authContext: NO_AMBIENT_AUTH });
  const builtin = new Map((await builtinProviders()).map((provider) => [provider.id, provider]));
  for (const provider of builtin.values()) models.setProvider(provider);

  /** The providers that the models.json files declared when they were last read, which are set on `models`. */
  let declared: Declared = new Map();
  const setDeclared = (next: Declared): void => {
    for (const id of declared.keys()) {
      if (next.has(id)) continue;
      const original = builtin.get(id);
      if (original === undefined) models.deleteProvider(id);
      else models.setProvider(original);
    }
    for (const { provider } of next.values()) models.setProvider(customProvider(provider));
    own.clear();
    for (const [id, { file }] of next) if (file === options.modelsFile) own.add(id);
    declared = next;
  };
  setDeclared(declaredBy(read, files.models));
  await requireUsable(models, start, declared, files);

  const known = [options.configFile, ...files.models, ...files.auth, ...(folder === undefined ? [] : [folder.defaultModel])];
  return {
    models,
    model: start.model,
    fromHome: start.file === options.configFile,
    folderDefault: () => folderDefault(folder),
    files: [options.configFile, ...files.models, ...(folder === undefined ? [] : [folder.defaultModel])],
    async reload(namedNow = named) {
      const leftOut: LeftOut[] = [];
      const reread = new Map<string, readonly CustomProvider[]>();
      for (const file of files.models) {
        try {
          reread.set(file, readCustomProviders(file));
        } catch (error) {
          leftOut.push(leftOutOf(error, file, known));
          reread.set(file, read.get(file) ?? []);
        }
      }
      read = reread;
      setDeclared(declaredBy(read, files.models));
      let starting: Start | undefined;
      try {
        starting = startingModel(options.configFile, namedNow(), folder);
        await credentials.list();
        await requireUsable(models, starting, declared, files);
        return { model: starting.model, fromHome: starting.file === options.configFile, leftOut };
      } catch (error) {
        leftOut.push(leftOutOf(error, starting?.file ?? options.configFile, known));
        return { model: undefined, fromHome: false, leftOut };
      }
    },
    signInOf(id) {
      let held: Held | undefined;
      try {
        held = heldIn(options.authFile, shared, id);
      } catch {
        return undefined;
      }
      return signInPlace(id, models.getProvider(id), held, declared.get(id)?.file, files);
    },
  };
}

function customProvider(spec: CustomProvider): Provider {
  return createProvider({
    id: spec.id,
    baseUrl: spec.baseUrl,
    auth: {
      apiKey: {
        name: `${spec.id} API key`,
        resolve: ({ credential }) => {
          const stored = credential?.key;
          const key = stored ?? spec.apiKey;
          if (key === undefined) return Promise.resolve(undefined);
          return Promise.resolve({
            auth: spec.authHeader ? { apiKey: key, headers: { Authorization: `Bearer ${key}` } } : { apiKey: key },
            source: stored === undefined ? "models.json" : "auth.json",
          });
        },
      },
    },
    models: spec.models,
    api: STREAMS[spec.api](),
  });
}

async function authenticated(models: Models, provider: string): Promise<boolean> {
  return (await models.checkAuth(provider)) !== undefined;
}

export async function usableModels(models: Models): Promise<Model<Api>[]> {
  const byProvider = await Promise.all(
    models.getProviders().map(async ({ id }) => ((await authenticated(models, id)) ? models.getModels(id) : [])),
  );
  return byProvider.flat();
}

async function requireUsable(models: Models, start: Start, declared: Declared, files: Files): Promise<void> {
  const { provider: providerId, modelId } = start.model;
  const provider = models.getProvider(providerId);
  if (provider === undefined) {
    const declaredIds = [...declared.keys()].join(", ") || "none";
    const builtin = models
      .getProviders()
      .map(({ id }) => id)
      .filter((id) => !declared.has(id))
      .sort()
      .join(", ");
    throw new ModelSetupError(
      `The model ${modelWords({ provider: providerId, id: modelId })}, named in ${start.file}, names the provider "${providerId}", ` +
        `which is not declared in ${listed(files.models, "or")} (declared there: ${declaredIds}) ` +
        `and is not built in (built in: ${builtin}).`,
    );
  }
  const declaredIn = declared.get(providerId)?.file;
  if (models.getModel(providerId, modelId) === undefined) {
    const ids = models.getModels(providerId).map(({ id }) => id);
    const shown = upTo(ids).join(", ");
    const fix =
      declaredIn === undefined
        ? `Correct the model in ${start.file}.`
        : `Add it under providers.${providerId}.models in ${declaredIn}, or correct the model in ${start.file}.`;
    throw new ModelSetupError(`The provider "${providerId}" has no model "${modelId}". It has: ${shown}. ${fix}`);
  }
  if (await authenticated(models, providerId)) return;
  throw new ModelSetupError(missingKey(provider, declaredIn, files));
}

function missingKey(provider: Provider, declaredIn: string | undefined, files: Files): string {
  const id = provider.id;
  if (declaredIn !== undefined) {
    return (
      `The provider "${id}" has no API key. A server that needs none still takes a placeholder: ` +
      `set "apiKey": "local" under providers.${id} in ${declaredIn}.`
    );
  }
  const place = signInPlace(id, provider, undefined, undefined, files);
  return signInDetail(signInTrouble("missing", place), undefined, signInFix(place));
}

type Held = ReturnType<typeof heldIn>;

function signInPlace(id: string, provider: Provider | undefined, held: Held, declaredIn: string | undefined, files: Files): SignInPlace {
  const [own, folder] = files.auth;
  if (declaredIn !== undefined) return { where: "declared", id, file: held?.file ?? declaredIn };
  const way = held === undefined ? undefined : wayOf(held.type);
  if (folder === undefined || held?.file === own) return { where: "home", id, file: own, way };
  return { where: "folder", id, offer: provider === undefined ? undefined : toSignIn(provider), way };
}
