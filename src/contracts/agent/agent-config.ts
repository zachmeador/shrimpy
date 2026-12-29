import type { LeftOut } from "../../lib/files/index.ts";
import { ConfigError, type ConfigObject, parseConfig } from "../../lib/json-config/index.ts";
import { withoutPeriod } from "../../lib/text/index.ts";
import { HARNESSES, type HarnessKind, PERMISSIONS, type Permissions } from "./harness.ts";
import { type Effort, EFFORTS, type ModelId } from "./shapes.ts";
import { type Pigment, PIGMENTS, parseSigil } from "./sigil.ts";
import { type WakeSettings, wakeIn } from "./wake.ts";

/** What the file that makes a folder an agent home is called. It holds every setting of the agent. */
export const AGENT_CONFIG = "agent.json";

/** Environment variables by name. */
export type AgentEnv = Readonly<Record<string, string>>;

/** What `agent.json` holds. */
export interface AgentConfig {
  readonly name: string;
  /** The model a new session starts with. Without one, the agent starts with the folder's default model. */
  readonly model?: ModelId;
  /** How much the model reasons before it answers, in the threads that have no effort of their own. Without one, the agent uses its default. */
  readonly effort?: Effort;
  /** Variables added to the environment of the agent's shell commands and trigger checks, or of its external harness. */
  readonly env?: AgentEnv;
  /** The color the agent's sigil is drawn in. Without one, a client works it out from the agent's member ID. */
  readonly pigment?: Pigment;
  /** The agent's sigil: twelve lines of twelve characters, `#` for on and `.` for off. Without one, a client works it out from the agent's member ID. */
  readonly sigil?: string[];
  /** What wakes the agent in each room it has chosen for, by the room's name as it was written. */
  readonly wake?: WakeSettings;
  /** External harness to run instead of Pi. Uses the harness's built-in sigil and sets the harness kind as `model.provider`. */
  readonly harness?: HarnessSetting;
}

/** External harness configuration from `agent.json`. `cwd` may be relative to the agent home and defaults to `workspace/`. */
export interface HarnessSetting {
  readonly kind: HarnessKind;
  readonly permissions: Permissions;
  readonly cwd?: string;
}

/**
 * `agent.json` as it was read. Its sigil and its wake settings are checked on
 * their own: one that doesn't check out is missing from `config` and named in
 * `leftOut`, and the rest of the file is read anyway.
 */
export interface ReadAgentConfig {
  readonly config: AgentConfig;
  readonly leftOut: { readonly sigil?: LeftOut; readonly wake?: LeftOut };
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
/** What a name must be: an agent's, and a trigger's, which follows the same rule. */
export const NAME_RULE = "must start with a letter or digit and use only letters, digits, dots, hyphens and underscores";

/** Whether `name` follows the rule for names. */
export const isName = (name: string): boolean => NAME.test(name);

/** Return an error message if `name` is not a valid agent name, or undefined if valid. */
export const agentNameProblem = (name: string): string | undefined => (isName(name) ? undefined : `Invalid agent name "${name}": ${NAME_RULE}.`);

/** For a name that comes from outside a file, such as a command line. */
export function checkAgentName(name: string): void {
  const problem = agentNameProblem(name);
  if (problem !== undefined) throw new Error(problem);
}

/**
 * Read `agent.json` from `text`, which is the file `file`. A name, a model, an
 * effort, an environment variable or a pigment that doesn't check out, or a key
 * it doesn't know, is an error that names the file and the key.
 */
export function parseAgentConfig(text: string, file: string): ReadAgentConfig {
  const root = parseConfig(text, file);
  const name = root.string("name");
  if (!NAME.test(name)) throw root.problem("name", NAME_RULE);
  const harness = harnessIn(root);
  const model = root.optionalObject("model");
  const choice = model === undefined ? undefined : readModelChoice(model);
  if (harness !== undefined && choice !== undefined && choice.provider !== harness.kind) {
    throw root.problem("model.provider", `must match the configured harness ("${harness.kind}")`);
  }
  const effort = root.optionalChoice("effort", EFFORTS);
  const env = envIn(root);
  const pigment = root.optionalChoice("pigment", PIGMENTS);
  const drawn = root.optionalUnchecked("sigil");
  const sigil = drawn === undefined || harness !== undefined ? undefined : parseSigil(drawn);
  const wake = wakeOf(root, file);
  root.done();
  const config: AgentConfig = {
    name,
    ...(harness === undefined ? {} : { harness }),
    ...(choice === undefined ? {} : { model: choice }),
    ...(effort === undefined ? {} : { effort }),
    ...(env === undefined ? {} : { env }),
    ...(pigment === undefined ? {} : { pigment }),
    ...(sigil === undefined ? {} : { sigil }),
    ...(wake.settings === undefined ? {} : { wake: wake.settings }),
  };
  const notASigil = drawn !== undefined && sigil === undefined;
  return {
    config,
    leftOut: {
      ...(notASigil ? { sigil: { file: keyIn("sigil"), reason: harness === undefined ? NOT_A_SIGIL : HARNESS_SIGIL } } : {}),
      ...(wake.reason === undefined ? {} : { wake: { file: keyIn("wake"), reason: wake.reason } }),
    },
  };
}

/** Why a sigil that isn't one is left out, in words that finish `"sigil" in agent.json was left out: `. */
const NOT_A_SIGIL = "it isn't twelve lines of twelve # or . characters";

/** Reason string appended when `sigil` is ignored for an external-harness agent. */
const HARNESS_SIGIL = "external-harness agents use the harness's built-in sigil";

function harnessIn(root: ConfigObject): HarnessSetting | undefined {
  const harness = root.optionalObject("harness");
  if (harness === undefined) return undefined;
  const kind = harness.choice("kind", HARNESSES);
  const permissions = harness.optionalChoice("permissions", PERMISSIONS) ?? "auto";
  const cwd = harness.optionalString("cwd");
  harness.done();
  return { kind, permissions, ...(cwd === undefined ? {} : { cwd }) };
}

const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function envIn(root: ConfigObject): AgentEnv | undefined {
  const env = root.optionalStrings("env");
  for (const name of Object.keys(env ?? {})) {
    if (!VARIABLE.test(name)) throw root.problem(`env.${name}`, "must be named with letters, digits and underscores, and not start with a digit");
    if (name.toUpperCase() === "PATH") throw root.problem(`env.${name}`, "can't be set, because Shrimpy sets PATH so that the agent finds the shrimpy command");
  }
  return env;
}

/** A key of `agent.json` as a left-out part of it is named. */
const keyIn = (key: string): string => `"${key}" in ${AGENT_CONFIG}`;

/** The wake settings `agent.json` has, or why they don't check out, without the file's path, which comes first in a config error. */
function wakeOf(root: ConfigObject, file: string): { settings?: WakeSettings; reason?: string } {
  try {
    const settings = wakeIn(root);
    return settings === undefined ? {} : { settings };
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    return { reason: withoutPeriod(error.message.replace(`${file}: `, "")) };
  }
}

/** A model as `agent.json` and the folder's `default-model.json` write it: the provider and the ID. */
export function readModelChoice(object: ConfigObject): ModelId {
  const choice = { provider: object.string("provider"), id: object.string("id") };
  object.done();
  return choice;
}

/** `config` as Shrimpy writes `agent.json`: each line of the sigil on a line of its own, where an agent can redraw it. */
export function formatAgentConfig(config: object): string {
  return `${JSON.stringify(config, null, 2)}\n`;
}

/**
 * `provider/id`, like `anthropic/claude-sonnet-4-5`, as a model, or undefined
 * when the text has no provider or no ID. An ID may have slashes of its own, as
 * a model of a router has, and a provider has none, so the first slash divides
 * them.
 */
export function modelChoiceIn(text: string): ModelId | undefined {
  const slash = text.indexOf("/");
  return slash < 1 || slash === text.length - 1 ? undefined : { provider: text.slice(0, slash), id: text.slice(slash + 1) };
}

/** Read `provider/id`, for a model that comes from outside a file, such as a command line. */
export function parseModelChoice(text: string): ModelId {
  const choice = modelChoiceIn(text);
  if (choice === undefined) throw new Error(`Model "${text}" should be provider/id, such as anthropic/claude-sonnet-4-5.`);
  return choice;
}

/** Whether `a` and `b` are one model: the same provider and the same ID. */
export const sameModel = (a: ModelId, b: ModelId): boolean => a.provider === b.provider && a.id === b.id;
