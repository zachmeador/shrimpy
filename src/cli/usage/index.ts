/**
 * Telling a person that a command was used wrongly: the error a command
 * raises, the checks on its arguments that raise it, and a check of what it was
 * given whose refusal is one. It also holds the --agent option every command
 * about one agent takes, which may be typed anywhere among the words. It must
 * not know any command.
 */
export { AGENT_OPTION, AGENT_USAGE, agentApart, takesAgent, takesAgentFirst, withAgent } from "./agent.ts";
export { checking, expectArguments, parsing, UsageError, unexpected } from "./usage.ts";
