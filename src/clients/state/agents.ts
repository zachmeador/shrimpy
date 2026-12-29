import type { DefaultModel, Effort, Harness, OnceTrigger, Pigment, ProcessSummary, SessionSummary, TriggerSummary, WatchSummary } from "../../contracts/agent/index.ts";
import type { LinkStatus } from "../network/index.ts";
import type { Model } from "./model.ts";

export interface AgentView {
  link: LinkStatus;
  live: boolean;
  sigil: string[] | null;
  pigment: Pigment | null;
  refusal: string | undefined;
  defaultModel: DefaultModel | undefined;
  /** External harness configuration, or null for Pi agents. */
  harness: Harness | null;
  /** Default reasoning effort for threads without an override, or null if unset. */
  effort: Effort | null;
  sessions: SessionSummary[] | undefined;
  triggers: TriggerSummary[] | undefined;
  onceTriggers: OnceTrigger[];
  processes: ProcessSummary[];
  watches: WatchSummary[];
}

type Agents = Pick<Model, "agents">;

export function agentsAmong<P extends { kind: string; member: string | null }>(programs: readonly P[]): Map<string, P> {
  const agents = new Map<string, P>();
  for (const program of programs) {
    if (program.kind === "agent" && program.member !== null) agents.set(program.member, program);
  }
  return agents;
}

function liveAgent(model: Agents, agentId: string): AgentView | undefined {
  const agent = model.agents[agentId];
  return agent?.live === true ? agent : undefined;
}

/** Last reported external harness configuration for `agentId`, or null for Pi agents. */
export const harnessOf = (model: Agents, agentId: string): Harness | null => model.agents[agentId]?.harness ?? null;

/** Running background processes of `agentId`. */
export function processesOf(model: Agents, agentId: string): ProcessSummary[] {
  return liveAgent(model, agentId)?.processes ?? [];
}

/** Open watches held by `agentId`. */
export function watchesOf(model: Agents, agentId: string): WatchSummary[] {
  return liveAgent(model, agentId)?.watches ?? [];
}

/** Pending one-shot triggers of `agentId`, soonest first. */
export function onceTriggersOf(model: Agents, agentId: string): OnceTrigger[] {
  return liveAgent(model, agentId)?.onceTriggers ?? [];
}

export function workingSessionsOf(model: Agents, agentId: string): SessionSummary[] {
  return (liveAgent(model, agentId)?.sessions ?? []).filter((session) => session.working);
}

/** All running background processes belonging to `threadId`, across agents, oldest first. */
export function processesIn(model: Agents, threadId: string): { agent: string; process: ProcessSummary }[] {
  return Object.keys(model.agents)
    .flatMap((agent) => processesOf(model, agent).filter((p) => p.threadId === threadId).map((process) => ({ agent, process })))
    .sort((a, b) => a.process.startedAt - b.process.startedAt);
}

/** All open watches started from `threadId`, across agents, oldest first. */
export function watchesIn(model: Agents, threadId: string): { agent: string; watch: WatchSummary }[] {
  return Object.keys(model.agents)
    .flatMap((agent) => watchesOf(model, agent).filter((w) => w.fromThread === threadId).map((watch) => ({ agent, watch })))
    .sort((a, b) => a.watch.startedAt - b.watch.startedAt);
}

/** All open watches waiting on `threadId` (reverse watches), across agents, oldest first. */
export function waitsOnThread(model: Agents, threadId: string): { agent: string; watch: WatchSummary }[] {
  return Object.keys(model.agents)
    .flatMap((agent) => watchesOf(model, agent).filter((w) => w.toThread === threadId).map((watch) => ({ agent, watch })))
    .sort((a, b) => a.watch.startedAt - b.watch.startedAt);
}

/** All pending one-shot triggers targeting `threadId`, across agents, soonest first. */
export function onceTriggersIn(model: Agents, threadId: string): { agent: string; trigger: OnceTrigger }[] {
  return Object.keys(model.agents)
    .flatMap((agent) => onceTriggersOf(model, agent).filter((t) => t.threadId === threadId).map((trigger) => ({ agent, trigger })))
    .sort((a, b) => a.trigger.due - b.trigger.due);
}

/** All standing triggers targeting `threadId`, across agents. */
export function standingTriggersIn(model: Agents, threadId: string): { agent: string; trigger: TriggerSummary }[] {
  return Object.entries(model.agents)
    .flatMap(([agent, said]) => (said.triggers ?? []).filter((t) => t.thread === threadId).map((trigger) => ({ agent, trigger })))
    .sort((a, b) => a.trigger.name.localeCompare(b.trigger.name));
}

/** Which thread-control client commands have something to act on in a thread. */
export interface StillFlags {
  kill: boolean;
  drop: boolean;
  cancel: boolean;
  pause: boolean;
  resume: boolean;
}

/** Which thread-control commands are relevant in the open thread (or all false if none is open). */
export function stillFlagsIn(model: Agents, threadId: string | undefined): StillFlags {
  if (threadId === undefined) return { kill: false, drop: false, cancel: false, pause: false, resume: false };
  const standing = standingTriggersIn(model, threadId);
  return {
    kill: processesIn(model, threadId).length > 0,
    drop: watchesIn(model, threadId).length > 0,
    cancel: onceTriggersIn(model, threadId).length > 0,
    pause: standing.some((each) => each.trigger.on),
    resume: standing.some((each) => !each.trigger.on),
  };
}
