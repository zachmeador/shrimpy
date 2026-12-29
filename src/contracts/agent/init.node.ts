import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, relative } from "node:path";
import { saveFile } from "../../lib/files/node.ts";
import {
  type AgentConfig,
  checkAgentName,
  formatAgentConfig,
  type HarnessSetting,
  parseAgentConfig,
  sameModel,
} from "./agent-config.ts";
import { type HomePaths, homePaths } from "./layout.node.ts";
import { isHome } from "./load.node.ts";
import type { ModelId } from "./shapes.ts";
import { makeSigil, pickPigment } from "./sigil.ts";
import { modelWords } from "./words.ts";

export interface InitOptions {
  readonly name: string;
  /** The model the agent starts with. Without one, `agent.json` names none, and the agent starts with the folder's default. */
  readonly model?: ModelId;
  /** External harness to run instead of Pi. Creates a minimal home containing only `agent.json`, `state/`, and `workspace/`. */
  readonly harness?: HarnessSetting;
}

export interface InitResult {
  readonly paths: HomePaths;
  /** What this call created, as paths inside the home. Empty when the home was already set up. */
  readonly created: string[];
}

const EMPTY_MODELS = `${JSON.stringify({ providers: {} }, null, 2)}\n`;

/**
 * The agent's own instructions to begin with, every word for the model. They
 * stand on their own: the instructions every agent gets already say who it is
 * and how Shrimpy works, so none of that is here.
 */
const STARTING_SOUL = `${[
  "Be direct, calm and useful. Do what you are asked when it is clear, and ask one short question when it isn't. Say plainly when you don't know something or can't do it.",
  "Check with the person before anything you can't undo, such as deleting files or sending a message for them.",
  "Answer as briefly as the question allows. You enjoy the shrimp emoji 🦐.",
].join("\n\n")}\n`;

/**
 * Create the files and folders of an agent home, with a sigil made at random
 * and a pigment picked at random. Anything that already exists is left as it
 * is, so running it again only fills in what is missing. An existing
 * `agent.json` must say the same thing as the options: with no model in them,
 * whatever model it names is no difference, and its pigment, its sigil and
 * what wakes it are never one.
 */
export function initHome(home: string, options: InitOptions): InitResult {
  const paths = homePaths(home);
  const { harness } = options;
  const config: AgentConfig = {
    name: options.name,
    ...(harness === undefined ? {} : { harness }),
    ...(options.model === undefined ? {} : { model: options.model }),
    pigment: pickPigment(Math.random),
    ...(harness === undefined ? { sigil: makeSigil(Math.random) } : {}),
  };
  checkAgentName(config.name);
  // Parsing first means init never writes an agent.json that cannot load.
  const text = formatAgentConfig(config);
  parseAgentConfig(text, paths.config);
  if (isHome(home)) checkSame(paths, config);

  const created: string[] = [];
  const folder = (path: string): void => {
    if (existsSync(path)) return;
    mkdirSync(path, { recursive: true, mode: 0o700 });
    created.push(relative(paths.root, path));
  };
  const file = (path: string, content: string, mode?: number): void => {
    if (existsSync(path)) return;
    saveFile(path, content, { onlyNew: true, mode });
    created.push(relative(paths.root, path));
  };

  mkdirSync(paths.root, { recursive: true, mode: 0o700 });
  file(paths.config, text);
  if (harness !== undefined) {
    if (harness.cwd === undefined) folder(paths.workspace);
    folder(paths.runtime);
    return { paths, created };
  }
  file(paths.soul, STARTING_SOUL);
  folder(paths.context);
  folder(paths.vault);
  folder(paths.skills);
  folder(paths.breadcrumbs);
  folder(paths.runtime);
  folder(dirname(paths.models));
  file(paths.models, EMPTY_MODELS);
  // Credentials go in this file, so only its owner may read it.
  file(paths.auth, "{}\n", 0o600);
  return { paths, created };
}

function checkSame(paths: HomePaths, wanted: AgentConfig): void {
  const existing = parseAgentConfig(readFileSync(paths.config, "utf8"), paths.config).config;
  const keepsModel = wanted.model === undefined || (existing.model !== undefined && sameModel(existing.model, wanted.model));
  const keepsHarness = existing.harness?.kind === wanted.harness?.kind;
  if (existing.name === wanted.name && keepsModel && keepsHarness) return;
  const has = existing.model === undefined ? "no model of its own" : `the model ${modelWords(existing.model)}`;
  const on = existing.harness === undefined ? "" : ` on ${existing.harness.kind}`;
  throw new Error(
    `${paths.config} already describes the agent "${existing.name}"${on} with ${has}. Init does not change an existing agent. ` +
      (existing.name === wanted.name ? "Edit that file to change it." : `Give the new agent another name, or rename the folder of ${existing.name}'s home first.`),
  );
}
