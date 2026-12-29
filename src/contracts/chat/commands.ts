/**
 * A command a person can write in a thread for the agents there to act on at
 * once, with no model call, what it does in one line, for a DM and for a room,
 * and who it is for in a room when it names nobody. The name is written after a
 * slash. A client shows the line where the person is writing and tells who the
 * command is for, and an agent acts on the name and on who it is for, so the
 * two cannot come to disagree.
 */
export interface AgentCommandLines {
  dm: string;
  room: string;
  /**
   * Who the command is for in a room when the post names nobody: every agent
   * there, or none, so that an agent acts on it only when it is named. A post
   * that mentions members is for those it mentions, and `@all` is for everyone.
   * A name before the command names someone even when it is no member's, so a
   * mistyped name stops nobody. In a DM it is for the agent.
   */
  withoutMention: "everyone" | "nobody";
}

export const AGENT_COMMANDS = {
  effort: {
    dm: "Show or switch effort",
    room: "Switch effort (@agent /effort)",
    withoutMention: "nobody",
  },
  model: {
    dm: "Show or switch model",
    room: "Switch model (@agent /model)",
    withoutMention: "nobody",
  },
  stop: {
    dm: "Stop the active turn",
    room: "Stop turns (or @agent /stop)",
    withoutMention: "everyone",
  },
} as const satisfies Record<string, AgentCommandLines>;

/** Argument to `/model` and `/effort` that clears the thread override and restores the agent default. */
export const DEFAULT_WORD = "default";

/** The name of a command for agents, without its slash. */
export type AgentCommand = keyof typeof AGENT_COMMANDS;

/** Mentions may come first, as in `@scout /stop`. The name is a whole word, and what follows it is not part of the command. */
const COMMAND = /^\s*((?:@\S+\s+)*)\/([\p{L}\p{N}_-]+)(.*)$/su;

/**
 * The command for agents that a text is, if it is one: after any mentions at
 * its start, it begins with a slash and the name of one of these as a whole
 * word. `words` is what follows the name, and `named` is each `@word` before
 * the slash as it was written, whether or not it is anyone's name. Whether the
 * command is for any agent depends on who wrote it and where, which is the
 * agent's to decide; this says only what the text is, so that the agents, the
 * chat server and the clients read a text the same way.
 */
export function agentCommandIn(text: string): { command: AgentCommand; words: string; named: string[] } | undefined {
  const found = COMMAND.exec(text);
  const name = found?.[2]?.toLowerCase();
  if (name === undefined || !Object.hasOwn(AGENT_COMMANDS, name)) return undefined;
  const named = (found?.[1] ?? "").split(/\s+/u).filter((word) => word !== "");
  return { command: name as AgentCommand, words: (found?.[3] ?? "").trim(), named };
}
