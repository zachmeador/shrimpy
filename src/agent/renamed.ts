import type { LiveRoster } from "../contracts/gateway/index.ts";

/**
 * Resolves with the agent's new name once the roster calls it something other
 * than `name` and `settle` finds no turn running. The home's folder, the
 * instructions and the link all carry the name, so whoever runs the agent
 * stops it, renames its home and starts it again.
 */
export function untilRenamed(name: string, roster: LiveRoster, settle: () => Promise<void>): Promise<string> {
  const current = (): string => roster.now()?.you?.name ?? name;
  return new Promise((resolve) => {
    let settling = false;
    roster.subscribe(() => {
      if (settling || current() === name) return;
      settling = true;
      const settled = (): void => {
        settling = false;
        if (current() !== name) resolve(current());
      };
      // The wait fails only when the agent closes first.
      settle().then(settled, () => undefined);
    });
  });
}
