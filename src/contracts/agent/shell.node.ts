import { statSync } from "node:fs";
import { AGENT_SHELL_VARIABLE } from "./membership.ts";

/** What the shell of the agent at `home` keeps in `AGENT_SHELL_VARIABLE`: the folder itself, whatever has its path later, and the path. */
export function shellMark(home: string): string {
  const { dev, ino } = statSync(home);
  return `${String(dev)}:${String(ino)}:${home}`;
}

/** The path the home of this shell's agent had when the shell was started, when that home isn't there any more. */
export function homeLeftBehind(): string | undefined {
  const mark = process.env[AGENT_SHELL_VARIABLE];
  const home = /^\d+:\d+:(.+)$/s.exec(mark ?? "")?.[1];
  if (home === undefined) return undefined;
  const found = statSync(home, { throwIfNoEntry: false });
  return found !== undefined && shellMark(home) === mark ? undefined : home;
}
