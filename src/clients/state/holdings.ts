import type { SessionItem } from "../../contracts/agent/index.ts";
import type { ThreadItem } from "../../contracts/chat/index.ts";
import {
  type AgentCalls,
  type AgentShown,
  type ChannelShown,
  type ChatCalls,
  type ChatShown,
  type GatewayLink,
  holdAgent,
  holdChannel,
  holdChat,
  type Holding,
  holdRoster,
  holdSession,
  holdThread,
  type RosterCalls,
  type RosterShown,
  type SessionCalls,
  type SessionShown,
  type ThreadShown,
} from "../network/index.ts";
import { agentsAmong } from "./agents.ts";

/**
 * The open thread, held, the refusal it was last said to have, so that it is
 * said once, and the message its read mark was last moved up to, so that it is
 * moved once; whether the person has come to it since it was opened or since
 * they last looked away; and the first message that was new to them when they
 * came to it, kept while it stays open.
 */
export interface OpenThread {
  readonly id: string;
  readonly held: Holding<ThreadShown>;
  told: string | undefined;
  marked: string | undefined;
  met: boolean;
  firstNew: string | undefined;
  around: { at: string; messages: ThreadItem[] } | undefined;
}

export const amongNewest = (open: OpenThread, message: string): boolean => open.held.shown()?.messages.some((each) => each.id === message) === true;

/**
 * A session held, of the agent with member ID `agent`: one behind the open
 * thread, or the open session behind no thread; and what was read of it before
 * its window.
 */
export interface HeldSession {
  readonly agent: string;
  readonly address: string;
  readonly held: Holding<SessionShown, SessionCalls>;
  /** The items read back from `from`, the entry the window started after, and the entry before the oldest of them. */
  older: { from: number; items: SessionItem[]; before: number | null } | undefined;
  /** The entry a reading back is under way from. */
  reading: number | undefined;
}

/** Everything a client holds through its link, each followed until it is let go of. */
export interface Holdings {
  readonly roster: Holding<RosterShown, RosterCalls>;
  readonly chat: Holding<ChatShown, ChatCalls>;
  /** The channel `id`, held for its threads while chat lists it to the person. */
  channel(id: string): Holding<ChannelShown> | undefined;
  /** Each agent held, by its member ID. */
  agents(): ReadonlyMap<string, Holding<AgentShown, AgentCalls>>;
  thread(): OpenThread | undefined;
  /** The sessions held, all at one address, by the member ID of each one's agent. */
  sessions(): ReadonlyMap<string, HeldSession>;
  /** Hold the channels chat lists to the person, and let go of those it no longer lists. */
  followChannels(): void;
  /** Hold each agent the gateway lists as linked, and the agent with member ID `open`, whose list is open, and let go of every other. */
  followAgents(open: string | undefined): void;
  /** Hold the thread `id`, and let go of any other, or of every one with none. */
  useThread(id: string | undefined): void;
  /** Hold the session at `address` of each agent in `agents`, by member ID, and let go of every other, or of every one with no address. */
  useSessions(address: string | undefined, agents: ReadonlySet<string>): void;
  /** Let go of everything held. */
  release(): void;
}

/** Make what `held` holds the keys `wanted` has: hold each that is new with `hold`, and let go of the rest. */
function keepOnly<V, C>(held: Map<string, Holding<V, C>>, wanted: ReadonlySet<string>, hold: (key: string) => Holding<V, C>): void {
  for (const [key, each] of held) {
    if (wanted.has(key)) continue;
    each.release();
    held.delete(key);
  }
  for (const key of wanted) if (!held.has(key)) held.set(key, hold(key));
}

/** Hold the roster and chat through `link`, and the rest as the client asks. `changed` is told of each change of what is held. */
export function createHoldings(link: GatewayLink, changed: () => void): Holdings {
  const roster = holdRoster(link, changed);
  const chat = holdChat(link, changed);
  const channels = new Map<string, Holding<ChannelShown>>();
  const agents = new Map<string, Holding<AgentShown, AgentCalls>>();
  const sessions = new Map<string, HeldSession>();
  let thread: OpenThread | undefined;
  return {
    roster,
    chat,
    channel: (id) => channels.get(id),
    agents: () => agents,
    thread: () => thread,
    sessions: () => sessions,
    followChannels() {
      const shown = chat.shown();
      if (shown === undefined) return;
      const wanted = new Set([...shown.channels, ...shown.readOnlyChannels].map((channel) => channel.id));
      keepOnly(channels, wanted, (id) => holdChannel(link, id, changed));
    },
    followAgents(open) {
      const wanted = new Set(agentsAmong(roster.shown()?.programs ?? []).keys());
      if (open !== undefined) wanted.add(open);
      keepOnly(agents, wanted, (id) => holdAgent(link, id, changed));
    },
    useThread(id) {
      if (thread?.id === id) return;
      thread?.held.release();
      thread =
        id === undefined
          ? undefined
          : { id, held: holdThread(link, id, changed), told: undefined, marked: undefined, met: false, firstNew: undefined, around: undefined };
    },
    useSessions(address, agents) {
      for (const [agent, each] of sessions) {
        if (each.address === address && agents.has(agent)) continue;
        each.held.release();
        sessions.delete(agent);
      }
      if (address === undefined) return;
      for (const agent of agents) {
        if (!sessions.has(agent)) sessions.set(agent, { agent, address, held: holdSession(link, agent, address, changed), older: undefined, reading: undefined });
      }
    },
    release() {
      for (const held of agents.values()) held.release();
      for (const held of channels.values()) held.release();
      for (const each of sessions.values()) each.held.release();
      thread?.held.release();
      chat.release();
      roster.release();
    },
  };
}
