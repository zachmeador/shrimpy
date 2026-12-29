/** External harnesses supported instead of Pi: Claude Code (`claude`) and Antigravity (`agy`). */
export const HARNESSES = ["claude", "agy"] as const;
export type HarnessKind = (typeof HARNESSES)[number];

/**
 * Permission mode for external-harness agents: `auto` auto-approves safe
 * operations and denies anything requiring confirmation; `bypass` skips all
 * permission checks.
 */
export const PERMISSIONS = ["auto", "bypass"] as const;
export type Permissions = (typeof PERMISSIONS)[number];

/** Resolved external-harness configuration with an absolute starting directory. */
export interface HarnessConfig {
  readonly kind: HarnessKind;
  readonly permissions: Permissions;
  readonly cwd: string;
}

export const isHarness = (value: string): value is HarnessKind => (HARNESSES as readonly string[]).includes(value);

/** Default agent name when omitted: `<short-hostname>-<kind>` (e.g., `datamaxx-claude`). */
export const harnessAgentName = (hostname: string, kind: HarnessKind): string => `${hostname.split(".")[0] ?? hostname}-${kind}`;
