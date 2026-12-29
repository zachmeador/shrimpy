import type { Joined } from "./join.ts";
import type { AgentServer } from "./server.ts";

export interface CloseOptions {
  /** Do not wait for running turns. What they had done is kept, and they resume at the next start. */
  now?: boolean;
  /** How long running turns get to finish before they are paused. */
  graceMs?: number;
}

const DEFAULT_GRACE_MS = 5_000;

/** Runtime engine interface for graceful shutdown. */
export interface Engine {
  /** Resolve once active work finishes, or when `signal` aborts. */
  settle(signal: AbortSignal): Promise<void>;
  close(): Promise<void>;
}

/** What an agent is made of, in the order it is taken down. */
export interface Parts {
  host: Engine;
  server: AgentServer;
  /** The agent keeping up with its files, which stops looking before anything it reads from closes. */
  following: { close(): Promise<void> };
  /** Background process monitor timers to stop when shutting down. */
  processes?: { close(): void };
  /** Absent for an agent that takes no part in chat. */
  joined?: Joined;
  /** Refuse new input from clients from now on. They can still watch and stop work. */
  refuseInput: () => void;
}

/**
 * How an agent stops: it stops taking new input, from clients and from chat, and
 * stops looking at its files, gives running turns a short time to finish and
 * their replies a moment to be told to chat, then leaves the network, closes its
 * host and the home's socket, and closes the home.
 * Work that did not finish is paused and resumes at the next start. The engine
 * closes in an orderly way, so the stop does not count against the work it
 * paused, as an unexpected end does. Stopping twice does it once; the second
 * call with `now` cuts the wait short.
 */
export function stopper(parts: Parts): (options?: CloseOptions) => Promise<void> {
  const hurry = new AbortController();
  let stopping: Promise<void> | undefined;
  return (options = {}) => {
    if (options.now === true) hurry.abort();
    stopping ??= stop(parts, options.graceMs ?? DEFAULT_GRACE_MS, hurry.signal);
    return stopping;
  };
}

async function stop({ host, server, joined, following, processes, refuseInput }: Parts, graceMs: number, hurry: AbortSignal): Promise<void> {
  refuseInput();
  joined?.stopTaking();
  try {
    await following.close();
    if (!hurry.aborted) {
      const deadline = AbortSignal.any([hurry, AbortSignal.timeout(graceMs)]);
      await host.settle(deadline);
      await joined?.drain(deadline);
    }
  } finally {
    processes?.close();
    try {
      await joined?.close();
    } finally {
      try {
        await server.close();
      } finally {
        await host.close();
      }
    }
  }
}
