import type { AgentChange, ModelRef } from "@earendil-works/pi-durable";
import type { Effort } from "../../contracts/agent/index.ts";

/**
 * What every session of the agent is configured with: what the home says, not
 * what a session chose. The sessions keep the agent's, and its model changes
 * only when a reading of the home finds another. Whoever makes a session reads
 * it then, so a session made after that starts with the new model.
 */
export interface SessionDefaults {
  readonly model: ModelRef;
  /** The directory a session's tools work in. */
  readonly cwd: string;
  /** The effort `agent.json` names, or undefined for `DEFAULT_EFFORT`. */
  readonly effort?: Effort | undefined;
}

/** The effort of an agent whose `agent.json` names none, the same as Pi's coding agent. Pi's engine defaults to `off`. */
export const DEFAULT_EFFORT: Effort = "medium";

/** What Pi is told to run a session at `effort`. */
export const effortChange = (effort: Effort | undefined): AgentChange => ({ thinkingLevel: effort ?? DEFAULT_EFFORT });

/** What Pi is told to run a session on `defaults`. */
export const sessionAgent = (defaults: SessionDefaults): AgentChange => ({
  model: defaults.model,
  cwd: defaults.cwd,
  ...effortChange(defaults.effort),
});
