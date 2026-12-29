import { resolve } from "node:path";
import { type HarnessKind, type HarnessSetting, isHarness, type ModelId, modelChoiceIn, PERMISSIONS } from "../../contracts/agent/index.ts";
import type { Io } from "../io/index.ts";
import { UsageError } from "../usage/index.ts";
import { printNext, type Step } from "./next.ts";

/** CLI flags for configuring an external harness instead of Pi. */
export const HARNESS_OPTIONS = {
  harness: { type: "string" },
  permissions: { type: "string" },
  cwd: { type: "string" },
} as const;

export const HARNESS_USAGE = "[--harness <claude|agy> [--permissions <auto|bypass>] [--cwd <dir>]]";

export const HARNESS_DETAILS =
  "Pass --harness claude or --harness agy to add the Claude Code or Antigravity installed on this machine, instead of making a Shrimpy agent. " +
  "It follows its own instructions and has no SOUL.md, context/, skills/ or triggers. " +
  "The harness CLI must be installed and signed in for this OS account; Shrimpy needs no provider login or default model. " +
  "--model accepts a harness-native model ID (for example, claude-opus-5-5) and defaults to the harness's own default. " +
  "--permissions auto (default) auto-approves safe actions and denies prompts; --permissions bypass disables permission checks. " +
  "The agent starts in --cwd, or in its home's workspace/ directory.";

/** Parse external-harness flags, or return undefined for a Pi agent. */
export function harnessFrom(values: { harness?: string | undefined; permissions?: string | undefined; cwd?: string | undefined }): HarnessSetting | undefined {
  const { harness, permissions = "auto", cwd } = values;
  if (harness === undefined) {
    if (values.permissions !== undefined || cwd !== undefined) throw new UsageError("--permissions and --cwd require --harness.");
    return undefined;
  }
  if (!isHarness(harness)) throw new UsageError(`Invalid --harness value "${harness}". Expected claude or agy.`);
  const allowed = PERMISSIONS.find((each) => each === permissions);
  if (allowed === undefined) throw new UsageError(`Invalid --permissions value "${permissions}". Expected auto or bypass.`);
  return { kind: harness, permissions: allowed, ...(cwd === undefined ? {} : { cwd: resolve(cwd) }) };
}

/** Parse `--model` for an external-harness agent (either `<model>` or `<kind>/<model>`). */
export function harnessModel(kind: HarnessKind, text: string): ModelId {
  const written = modelChoiceIn(text);
  if (written === undefined) return { provider: kind, id: text };
  if (written.provider !== kind) throw new UsageError(`Invalid model "${text}" for harness ${kind}: provider must be "${kind}" or omitted.`);
  return written;
}

/** Print next steps for an external-harness agent (no Pi login required). */
export function harnessNext(io: Io, name: string, kind: HarnessKind, start: Step): void {
  printNext(io, [[`${name} runs ${kind} under this OS account; ensure ${kind} is installed and signed in.`], start]);
}
