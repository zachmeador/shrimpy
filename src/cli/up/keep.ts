import { setTimeout as delay } from "node:timers/promises";
import { asError } from "../../lib/errors/index.ts";
import { backoff } from "../../lib/retry/index.ts";
import { capitalize } from "../../lib/text/index.ts";
import type { Io } from "../io/index.ts";
import { describeEnd } from "../programs/index.ts";
import type { StartedServer } from "./here.ts";
import type { Held, Started } from "./launch.ts";
import { lengthOf, type Pace } from "./pace.ts";

/** `up` keeping the gateway and the chat server it started running. */
export interface Keeper {
  /** Stop watching and wait for any restart under way. Running servers stay in `crew` for `up` to stop. */
  close(): Promise<void>;
}

export interface KeepOptions {
  io: Io;
  /** What `up` started: a server that ends leaves it, and one that restarts joins it so `up` stops it at the end. */
  crew: Started[];
  pace: Pace;
  servers: readonly StartedServer[];
}

type Mode =
  | { kind: "running"; current: Started }
  | { kind: "waiting"; pause: number }
  | { kind: "starting" }
  | { kind: "stopped" };

/**
 * Keep every local server (`gateway` or `chat`) that `up` started running. One
 * that ends by itself is started again alone, after a pause that grows while
 * it keeps failing and starts over once it stays up for `pace.stableMs`. A
 * restart that fails is said once while it keeps failing the same way.
 */
export function keepServers(options: KeepOptions): Keeper {
  const closing = new AbortController();
  const tasks = options.servers.map((server) =>
    supervise(options.io, options.crew, options.pace, server, closing.signal).catch((error: unknown) => {
      options.io.err(asError(error).message);
    }),
  );
  return {
    async close() {
      closing.abort();
      await Promise.all(tasks);
    },
  };
}

async function supervise(
  io: Io,
  crew: Started[],
  pace: Pace,
  server: StartedServer,
  signal: AbortSignal,
): Promise<void> {
  const pauses = backoff({ firstMs: pace.pauseMs, maxMs: pace.longestPauseMs });
  let mode: Mode = { kind: "running", current: server.started };
  let failure: string | undefined;

  while (mode.kind !== "stopped") {
    switch (mode.kind) {
      case "running": {
        const { current } = mode;
        const ended = await raceAbort(current.program.ended, signal);
        if (ended === undefined) {
          mode = { kind: "stopped" };
          break;
        }
        leave(crew, current);
        if (Date.now() - (current.startedAt ?? 0) >= pace.stableMs) pauses.reset();
        const pause = pauses.next();
        io.err(
          `${capitalize(current.what)} (pid ${current.program.pid}) ended by itself (${describeEnd(ended)}). ` +
            `It is started again after ${lengthOf(pause)}.`,
        );
        mode = { kind: "waiting", pause };
        break;
      }
      case "waiting": {
        mode = (await sleep(mode.pause, signal)) ? { kind: "starting" } : { kind: "stopped" };
        break;
      }
      case "starting": {
        const held: Held = [];
        try {
          const { started, announce } = await server.restart(held);
          crew.push(started);
          failure = undefined;
          if (signal.aborted) {
            mode = { kind: "stopped" };
            break;
          }
          announce();
          mode = { kind: "running", current: started };
        } catch (error) {
          if (signal.aborted) {
            mode = { kind: "stopped" };
            break;
          }
          const message = asError(error).message;
          const came = [message, ...held.map((each) => each.line)].join("\n");
          if (came !== failure) {
            for (const { stream, line } of held) io[stream](`[${server.label}] ${line}`);
            io.err(message);
            failure = came;
          }
          mode = { kind: "waiting", pause: pauses.next() };
        }
        break;
      }
    }
  }
}

function leave(crew: Started[], member: Started): void {
  const at = crew.indexOf(member);
  if (at !== -1) crew.splice(at, 1);
}

/** Resolve with `promise`'s value, or undefined if `signal` aborts first. */
function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T | undefined> {
  if (signal.aborted) return Promise.resolve(undefined);
  return new Promise<T | undefined>((resolve, reject) => {
    const onAbort = (): void => resolve(undefined);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(asError(error));
      },
    );
  });
}

/** Wait `ms`, returning false if `signal` aborted before the time was up. */
async function sleep(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return false;
  try {
    await delay(ms, undefined, { signal });
    return true;
  } catch {
    return false;
  }
}
