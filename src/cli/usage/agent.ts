import { shellWord } from "../../lib/text/index.ts";

/** The option every command about one agent takes, to name an agent that is not the one whose shell it runs in. */
export const AGENT_OPTION = { agent: { type: "string" } } as const;

export const AGENT_USAGE = "[--agent <agent>]";

export const takesAgent = (usage: string): boolean => usage.includes(AGENT_USAGE);

export const takesAgentFirst = (usage: string): boolean => /^\[?<agent>/.test(usage);

export const withAgent = (text: string, agent: string): string => `shrimpy ${text} --agent ${shellWord(agent)}`;

export function agentApart(argv: readonly string[]): { names: string[]; others: string[]; at: number[] } {
  const names: string[] = [];
  const at: number[] = [];
  let index = 0;
  for (; index < argv.length && argv[index] !== "--"; index += 1) {
    const word = argv[index] ?? "";
    const next = argv[index + 1];
    if (word.startsWith("--agent=")) names.push(word.slice("--agent=".length));
    else if (word === "--agent" && next !== undefined) {
      names.push(next);
      index += 1;
    } else at.push(index);
  }
  for (; index < argv.length; index += 1) at.push(index);
  return { names, others: at.map((place) => argv[place] ?? ""), at };
}
