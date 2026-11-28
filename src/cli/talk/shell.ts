import { resolve } from "node:path";
import { AGENT_HOME_VARIABLE } from "../../contracts/agent/index.ts";

/** The home of the agent whose shell this command runs in, if it runs in one. */
const shellHome = (): string | undefined => {
  const shell = process.env[AGENT_HOME_VARIABLE];
  return shell === undefined || shell === "" ? undefined : shell;
};

/** Whether this command runs in the shell of an agent. */
export const inAgentShell = (): boolean => shellHome() !== undefined;

/** Whether this command runs in the shell of the agent at `home`, which is the agent itself. */
export function inOwnShell(home: string): boolean {
  const shell = shellHome();
  return shell !== undefined && resolve(shell) === resolve(home);
}

/**
 * The home of the agent whose shell this command runs in, when `home` is
 * another agent's. A command run anywhere else, and one about the shell's own
 * agent, has none: it is a person's, or the agent's own, and uses the home's
 * path.
 */
export function shellActingOn(home: string): string | undefined {
  const shell = shellHome();
  return shell === undefined || inOwnShell(home) ? undefined : shell;
}
