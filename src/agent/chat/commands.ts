import {
  AGENT_COMMANDS,
  type AgentCommand,
  agentCommandIn,
  type Channel,
  type ChatEvent,
  type LeftReceipt,
  type Member,
} from "../../contracts/chat/index.ts";
import { isRefusal } from "../../lib/refusal/index.ts";
import type { ChatCalls } from "../links/index.ts";
import type { Admissions } from "./admissions.ts";
import { actOnEffort } from "./effort-command.ts";
import { actOnModel } from "./model-command.ts";
import { commandReplyRequestId, replyRefused } from "./reply.ts";

export type PostedEvent = Extract<ChatEvent, { kind: "posted" }>;

/**
 * What the agent does for each command a person can write in a thread, with no
 * model call, and the one line it says in the thread about it, if it says one.
 * The commands are the chat contract's, which clients show, so a command added
 * there is not built until it has an action here. A command is a message whose
 * text, after any mentions at its start, begins with a slash and the name of one
 * of these as a whole word; `words` is what follows the name.
 */
const ACTIONS: Record<AgentCommand, (admissions: Admissions, event: PostedEvent, words: string) => Promise<string | undefined>> = {
  stop: async (admissions, event) => {
    await admissions.stopWork(event.threadId);
    return undefined;
  },
  model: (admissions, event, words) => actOnModel(admissions, event, words),
  effort: (admissions, event, words) => actOnEffort(admissions, event, words),
};

/**
 * The command a message of a thread is, if it is one that is for the agent: a
 * person wrote it, and it is in a DM, or it is in a room and mentions the agent
 * or says `@all`, or names nobody and is a command that is then for everyone
 * there, as the chat contract says of each. A name before the command names
 * someone even when it is no member's, so `@scuot /stop` stops no one. What an
 * agent writes is only text, since an agent has no say over another agent's
 * work.
 */
export function commandFor(self: Member, event: PostedEvent, where: Channel["kind"]): AgentCommand | undefined {
  if (event.actor.kind !== "person") return undefined;
  const found = agentCommandIn(event.text);
  if (found === undefined) return undefined;
  if (where === "room") {
    const { mentions } = event.message;
    const namesNobody = mentions.length === 0 && found.named.length === 0;
    const forMe = namesNobody ? AGENT_COMMANDS[found.command].withoutMention === "everyone" : mentions.includes(self.id);
    if (!forMe) return undefined;
  }
  return found.command;
}

/** What acting on a command needs, apart from the command. */
export interface Obeying {
  chat: ChatCalls;
  admissions: Admissions;
  signal: AbortSignal;
  /** Told when chat refuses the receipt or the line, which is then not left or posted. */
  onError: (error: Error) => void;
}

/**
 * Act on a command now, ahead of anything queued, say the one line it has in the
 * thread if it has one, and leave its receipt, which points at that line, or is
 * `silent` for a command that says nothing. The receipt comes after the work and
 * the line, so an agent that goes down in between reads the command again and
 * does the work again, and stopping twice stops once. The line is named for the
 * command's event and for what it says, so posting it again posts nothing twice.
 */
export async function obey(command: AgentCommand, event: PostedEvent, { chat, admissions, signal, onError }: Obeying): Promise<void> {
  const words = agentCommandIn(event.text)?.words ?? "";
  const line = await ACTIONS[command](admissions, event, words);
  let receipt: LeftReceipt = { status: "silent", reply: null, detail: null };
  if (line !== undefined) {
    try {
      const posted = await chat.post(event.threadId, line, commandReplyRequestId(event.id, line), signal);
      receipt = { status: "answered", reply: posted.id, detail: null };
    } catch (error) {
      if (!isRefusal(error)) throw error;
      onError(new Error(`Chat refused the reply to the command ${event.id}, so its receipt says it failed: ${error.message}`));
      receipt = replyRefused(error.message);
    }
  }
  try {
    await chat.leaveReceipt([event.id], receipt, signal);
  } catch (error) {
    // Chat says no for good: reading the command again would only be refused again.
    if (!isRefusal(error)) throw error;
    onError(new Error(`Chat refused the receipt on the command ${event.id}, so it was dropped: ${error.message}`));
  }
}
