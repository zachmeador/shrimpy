import { isEffort } from "../../contracts/agent/index.ts";
import { AGENT_COMMANDS, type AgentCommand, agentCommandIn, DEFAULT_WORD, mentions } from "../../contracts/chat/index.ts";
import { MAX_NAME } from "../../contracts/gateway/index.ts";
import { cutEnd, singleSpaced } from "../../lib/text/index.ts";
import { type StillFlags, stillFlagsIn } from "./agents.ts";
import { type Model, mutedIn, type Notice, openThreadOf } from "./model.ts";

/** The commands a client acts on itself and posts nowhere, by name, in a DM with an agent and in a room alike. */
export const CLIENT_COMMANDS = [
  "archive",
  "cancel",
  "devices",
  "drop",
  "kill",
  "mute",
  "pause",
  "pin",
  "rename",
  "resume",
  "search",
  "status",
  "unarchive",
  "unmute",
  "unpin",
  "update",
] as const;

/** The name of a command for the client, without its slash. */
export type ClientCommand = (typeof CLIENT_COMMANDS)[number];

/** The commands only a client that updates its own machine offers, as the terminal does. A page comes from the gateway, so it has nothing to update. */
const UPDATING: readonly ClientCommand[] = ["update"];

/** Whether a client takes its command `name`: `/update` only when it updates its own machine. */
const takes = (name: ClientCommand, updates: boolean): boolean => updates || !UPDATING.includes(name);

/**
 * Agent commands and client commands must have disjoint names so the client
 * never shadows an agent command. The only client-side handling for agent
 * commands is answering bare `/model` and `/effort` locally and rejecting
 * invalid `/effort` arguments (see `writtenIn`).
 */
const _inOneKind: [Extract<AgentCommand, ClientCommand>] extends [never] ? true : never = true;

/** The commands for agents by what each says it does, in a DM and in a room, where a command may have no line for a room. */
const AGENT_LINES: Record<string, { dm: string; room?: string }> = AGENT_COMMANDS;

/** How the thread written in stands, which decides which commands there are: not started yet, started, or archived. */
export type Standing = "new" | "live" | "archived";

export interface ThreadFlags extends StillFlags {
  pinned: boolean;
  muted: boolean;
}

/** Whether the client's command `name` is listed in autocomplete for a thread that stands as `standing` with `still` going on. */
function offeredIn(name: ClientCommand, standing: Standing, still?: ThreadFlags): boolean {
  switch (name) {
    case "rename":
      return standing !== "new";
    case "pin":
    case "unpin":
      return standing !== "new" && still !== undefined && still.pinned === (name === "unpin");
    case "mute":
    case "unmute":
      return standing !== "new" && still !== undefined && still.muted === (name === "unmute");
    case "archive":
      return standing === "live";
    case "unarchive":
      return standing === "archived";
    case "kill":
    case "drop":
    case "cancel":
    case "pause":
    case "resume":
      return standing !== "new" && still?.[name] === true;
    default:
      return true;
  }
}

/**
 * Whether the client recognizes `name` when typed in a thread standing as
 * `standing`: thread-control commands are still recognized on started threads
 * even when nothing matches so the person gets a plain notice instead of "no command".
 */
function recognizedIn(name: ClientCommand, standing: Standing): boolean {
  switch (name) {
    case "rename":
    case "archive":
    case "unarchive":
    case "pin":
    case "unpin":
    case "mute":
    case "unmute":
    case "kill":
    case "drop":
    case "cancel":
    case "pause":
    case "resume":
      return standing !== "new";
    default:
      return true;
  }
}

/**
 * Every command that can be written in a thread of a DM with an agent, or of a
 * room, with its slash, in order of name: the commands for agents that say what
 * they do there, which are posted for the agents they are for to act on, and
 * the commands for the client, which the client acts on itself, of those
 * offered in a thread that stands as `standing` with `still` going on, by a
 * client that updates its own machine, or doesn't. With no `standing`, every
 * command that can be written in a thread of either.
 */
export function commandNames(where: "dm" | "room", standing?: Standing, updates = false, still?: ThreadFlags): string[] {
  const forAgents = Object.entries(AGENT_LINES).flatMap(([name, lines]) => (lines[where] === undefined ? [] : [name]));
  const forClient = CLIENT_COMMANDS.filter((name) => standing === undefined || (takes(name, updates) && offeredIn(name, standing, still)));
  return [...forAgents, ...forClient].map((name) => `/${name}`).sort((a, b) => a.localeCompare(b));
}

const isClientCommand = (name: string): name is ClientCommand => (CLIENT_COMMANDS as readonly string[]).includes(name);
const isAgentCommand = (name: string): name is AgentCommand => Object.hasOwn(AGENT_COMMANDS, name);

/** What a client does with a text written in a thread. */
export type Written =
  /** It is a message, or a command for agents: it is posted as it was written. */
  | { do: "post" }
  /** `/status` alone: the client reads how the agent or the room stands. */
  | { do: "status" }
  /** `/devices` alone: the client lists the person's devices. */
  | { do: "devices" }
  /** `/devices revoke` and a device: the client revokes the device `device` names, by its label or ID. */
  | { do: "take-back"; device: string }
  /** `/model` alone: the client says which model the thread runs on. */
  | { do: "model" }
  /** Bare `/effort`: show the thread's current reasoning effort locally. */
  | { do: "effort" }
  /** `/rename` and a name: the client renames the thread, as it was typed. */
  | { do: "rename"; name: string }
  /** `/rename` alone: the client says what the thread is called, or offers to name it where it can. */
  | { do: "name" }
  /** `/archive` or `/unarchive`: the client archives the thread, or brings it back. */
  | { do: "archive"; archived: boolean }
  | { do: "pin"; pinned: boolean }
  | { do: "mute"; muted: boolean }
  | { do: "search"; query: string }
  /** `/kill [id]`: end a running background command in this thread. */
  | { do: "kill"; id: string | undefined }
  /** `/drop [agent]`: stop waiting on an agent in this thread. */
  | { do: "drop"; agent: string | undefined }
  /** `/cancel [id]`: cancel a pending one-time trigger in this thread. */
  | { do: "cancel"; target: string | undefined }
  /** `/pause [name]` or `/resume [name]`: pause or resume a standing trigger on this thread. */
  | { do: "pause" | "resume"; name: string | undefined }
  /** `/update` alone: the client puts the gateway's version on its machine. */
  | { do: "update" }
  /** It is posted nowhere, and the text goes back where it was typed. */
  | { do: "refuse"; notice: Notice };

/** What follows `/devices` to revoke a device: `revoke` and the device label or ID. */
const REVOKE = /^revoke\s+(.+)$/isu;

/** A slash first, the name after it, and whatever follows the name. A name is made of what the names of the commands for agents are made of. */
const SLASH_FIRST = /^\s*\/([\p{L}\p{N}_-]*)(.*)$/su;

/**
 * What a client does with `text`, written in a thread of a DM or of a room
 * that stands as `standing`.
 */
export function writtenIn(
  text: string,
  where: "dm" | "room",
  standing: Standing,
  updates = false,
  members?: readonly string[],
  still?: ThreadFlags,
): Written {
  const found = SLASH_FIRST.exec(text);
  if (found === null) {
    const nobody = where === "room" && members !== undefined ? nobodyNamed(text, members) : undefined;
    if (nobody !== undefined) return { do: "refuse", notice: { kind: "no-member", written: nobody } };
    const command = agentCommandIn(text);
    return command === undefined ? { do: "post" } : agentCommand(command.command, command.words);
  }
  const name = (found[1] ?? "").toLowerCase();
  const rest = (found[2] ?? "").trim();
  if (isClientCommand(name) && takes(name, updates) && recognizedIn(name, standing)) return clientCommand(name, rest, standing, still);
  if (isAgentCommand(name)) {
    if (where === "room" && AGENT_COMMANDS[name].withoutMention === "nobody") return { do: "refuse", notice: { kind: "name-an-agent", command: name } };
    if (where === "dm" && rest === "" && (name === "model" || name === "effort")) return { do: name };
    return agentCommand(name, rest);
  }
  const written = /^\s*(\S+)/.exec(text)?.[1] ?? "/";
  return { do: "refuse", notice: { kind: "no-command", written, commands: commandNames(where, standing, updates, still) } };
}

/** Validate an agent command with arguments: reject invalid `/effort` values locally and post everything else. */
function agentCommand(command: AgentCommand, words: string): Written {
  const effort = words.toLowerCase();
  const takenAsEffort = effort === "" || effort === DEFAULT_WORD || isEffort(effort);
  return command === "effort" && !takenAsEffort ? { do: "refuse", notice: { kind: "invalid-effort" } } : { do: "post" };
}

/** The first `@word` written before a command for agents in `text` that names none of `members`, as it was written, if there is one. `@all` names everyone. */
function nobodyNamed(text: string, members: readonly string[]): string | undefined {
  return agentCommandIn(text)?.named.find((word) => !members.some((member) => mentions(word, member)));
}

/** What a client does with one of its own commands, written with `rest` after it in a thread that stands as `standing`. Each has a case of its own. */
function clientCommand(name: ClientCommand, rest: string, standing: Standing, still?: ThreadFlags): Written {
  switch (name) {
    case "devices": {
      if (rest === "") return { do: "devices" };
      const device = REVOKE.exec(rest)?.[1]?.trim();
      return device === undefined || device === "" ? { do: "refuse", notice: { kind: "devices-usage", command: "/devices" } } : { do: "take-back", device };
    }
    case "status":
      return rest === "" ? { do: "status" } : { do: "refuse", notice: { kind: "takes-nothing", command: "/status" } };
    case "rename":
      return rest === "" ? { do: "name" } : { do: "rename", name: rest };
    case "archive":
    case "unarchive": {
      const archived = name === "archive";
      if (rest !== "") return { do: "refuse", notice: { kind: "takes-nothing", command: `/${name}` } };
      if (archived === (standing === "archived")) return { do: "refuse", notice: { kind: archived ? "archived-already" : "not-archived" } };
      return { do: "archive", archived };
    }
    case "pin":
    case "unpin": {
      const pinned = name === "pin";
      if (rest !== "") return { do: "refuse", notice: { kind: "takes-nothing", command: `/${name}` } };
      if (pinned === still?.pinned) return { do: "refuse", notice: { kind: pinned ? "pinned-already" : "not-pinned" } };
      return { do: "pin", pinned };
    }
    case "mute":
    case "unmute": {
      const muted = name === "mute";
      if (rest !== "") return { do: "refuse", notice: { kind: "takes-nothing", command: `/${name}` } };
      if (muted === still?.muted) return { do: "refuse", notice: { kind: muted ? "muted-already" : "not-muted" } };
      return { do: "mute", muted };
    }
    case "kill":
      return { do: "kill", id: rest === "" ? undefined : rest };
    case "drop":
      return { do: "drop", agent: rest === "" ? undefined : rest.replace(/^@/, "") };
    case "cancel":
      return { do: "cancel", target: rest === "" ? undefined : rest };
    case "pause":
    case "resume":
      return { do: name, name: rest === "" ? undefined : rest };
    case "update":
      return rest === "" ? { do: "update" } : { do: "refuse", notice: { kind: "takes-nothing", command: "/update" } };
    case "search":
      return { do: "search", query: rest };
  }
}

/** What a thread is named when `typed` names it: on one line with single spaces, and cut to the longest name chat keeps. Empty names nothing. */
export const typedName = (typed: string): string => cutEnd(singleSpaced(typed), MAX_NAME).trimEnd();

/** How the open thread stands, for which commands there are. One the client has not heard of from chat yet is taken as started and not archived. */
export function standingOf(model: Model): Standing {
  const { item } = model.open;
  if (item?.thread === undefined) return "new";
  return openThreadOf(model)?.archived === true ? "archived" : "live";
}

/**
 * What a client does with `text`, written in the open thread, as `writtenIn`
 * has it for where the thread is and how it stands. `updates` says whether the
 * client updates its own machine.
 */
export function writtenInOpen(model: Model, text: string, updates = false): Written {
  const { item } = model.open;
  if (item === undefined) return { do: "post" };
  const members = item.place.kind === "room" ? model.rooms[item.place.id]?.channel.members.map((member) => member.name) : undefined;
  return writtenIn(text, item.place.kind === "agent" ? "dm" : "room", standingOf(model), updates, members, threadFlagsIn(model, item.thread));
}

export function threadFlagsIn(model: Model, threadId: string | undefined): ThreadFlags {
  const thread = openThreadOf(model);
  return {
    ...stillFlagsIn(model, threadId),
    pinned: thread !== undefined && thread.id === threadId && thread.pinned !== null,
    muted: threadId !== undefined && mutedIn(model, threadId),
  };
}
