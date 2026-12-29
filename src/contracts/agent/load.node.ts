import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { type AgentEnv, parseAgentConfig, type ReadAgentConfig } from "./agent-config.ts";
import type { HarnessConfig } from "./harness.ts";
import { type HomePaths, homePaths } from "./layout.node.ts";
import type { Effort, ModelId } from "./shapes.ts";
import { HARNESS_SIGILS, type Pigment } from "./sigil.ts";
import type { WakeSettings } from "./wake.ts";

/** An agent home, read from disk and checked. */
export interface LoadedHome {
  readonly name: string;
  /** The model a new session starts with, when `agent.json` names one. */
  readonly model: ModelId | undefined;
  /** How much the model reasons before it answers, when `agent.json` says. */
  readonly effort: Effort | undefined;
  /** The environment variables `agent.json` sets, empty when it sets none. */
  readonly env: AgentEnv;
  /** The color the agent's sigil is drawn in, when `agent.json` names one. */
  readonly pigment: Pigment | undefined;
  /** The agent's sigil, when `agent.json` has one that checks out. */
  readonly sigil: string[] | undefined;
  /** What wakes the agent in each room it has chosen for, or undefined when what `agent.json` says of it doesn't check out. */
  readonly wake: WakeSettings | undefined;
  /** Resolved external-harness config with an absolute `cwd`, or undefined for Pi agents. */
  readonly harness: HarnessConfig | undefined;
  /** The parts of `agent.json` that don't check out, each with why. They never stop the rest from being read. */
  readonly leftOut: ReadAgentConfig["leftOut"];
  readonly paths: HomePaths;
}

export function isHome(home: string): boolean {
  try {
    return statSync(homePaths(home).config, { throwIfNoEntry: false }) !== undefined;
  } catch {
    return true;
  }
}

export function loadHome(home: string): LoadedHome {
  const paths = homePaths(home);
  if (!isHome(home)) {
    throw new Error(
      `${paths.root} is not an agent home: ${paths.config} is missing. ` +
        `Create one with: shrimpy agent init ${paths.root} --model <provider/id>`,
    );
  }
  const { config, leftOut } = parseAgentConfig(readFileSync(paths.config, "utf8"), paths.config);
  const harness = config.harness;
  return {
    name: config.name,
    model: config.model,
    effort: config.effort,
    env: config.env ?? {},
    pigment: config.pigment,
    sigil: harness === undefined ? config.sigil : [...HARNESS_SIGILS[harness.kind]],
    wake: leftOut.wake === undefined ? (config.wake ?? {}) : undefined,
    harness:
      harness === undefined
        ? undefined
        : { kind: harness.kind, permissions: harness.permissions, cwd: harness.cwd === undefined ? paths.workspace : resolve(paths.root, harness.cwd) },
    leftOut,
    paths,
  };
}
