import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "../../lib/testing/index.ts";
import type { Ended, Program } from "../programs/index.ts";
import { captureIo } from "../testing/index.ts";
import type { StartedServer } from "./here.ts";
import { keepServers } from "./keep.ts";
import type { Listening, Started } from "./launch.ts";
import type { Pace } from "./pace.ts";

interface FakeProgram {
  started: Started;
  crash(ended?: Ended): void;
}

function fakeServer(pid: number): FakeProgram {
  let resolveEnded!: (ended: Ended) => void;
  const ended = new Promise<Ended>((resolve) => {
    resolveEnded = resolve;
  });
  const program: Program<Listening> = {
    pid,
    listening: { pid },
    ended,
    signal: () => undefined,
    stop: async () => {
      resolveEnded({ code: 0, signal: null });
      return ended;
    },
  };
  return {
    started: { role: "chat", what: "the chat server", program, startedAt: Date.now() },
    crash: (how = { code: null, signal: "SIGKILL" }) => resolveEnded(how),
  };
}

test("closing during a restart pause stops at once without starting again", async () => {
  const captured = captureIo();
  const initial = fakeServer(101);
  const crew: Started[] = [initial.started];
  let restarts = 0;
  const server: StartedServer = {
    label: "chat",
    started: initial.started,
    restart: async () => {
      restarts += 1;
      return { started: fakeServer(102).started, announce: () => undefined };
    },
  };
  const pace: Pace = { lookMs: 60_000, pauseMs: 60_000, longestPauseMs: 60_000, stableMs: 60_000 };
  const keeper = keepServers({ io: captured.io, crew, pace, servers: [server] });

  initial.crash();
  await until(() => crew.length === 0, "dead server to leave crew");

  const startedAt = Date.now();
  await keeper.close();
  assert.ok(Date.now() - startedAt < 5_000, "close cancels the pause instead of waiting");
  assert.equal(restarts, 0);
  assert.deepEqual(crew, []);
});

test("a restart that finishes while closing still joins crew so up stops it", async () => {
  const captured = captureIo();
  const initial = fakeServer(201);
  const replacement = fakeServer(202);
  const crew: Started[] = [initial.started];
  let inFlight = false;
  let releaseRestart!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseRestart = resolve;
  });
  const server: StartedServer = {
    label: "chat",
    started: initial.started,
    restart: async () => {
      inFlight = true;
      await gate;
      return { started: replacement.started, announce: () => undefined };
    },
  };
  const pace: Pace = { lookMs: 10, pauseMs: 10, longestPauseMs: 40, stableMs: 60_000 };
  const keeper = keepServers({ io: captured.io, crew, pace, servers: [server] });

  initial.crash();
  await until(() => inFlight, "restart to begin");
  const closing = keeper.close();
  releaseRestart();
  await closing;

  assert.deepEqual(crew, [replacement.started], "the newly started process stays in crew for stopAll");
});

test("repeated identical restart failures are reported once until the server comes back", async () => {
  const captured = captureIo();
  const initial = fakeServer(301);
  const recovered = fakeServer(302);
  const crew: Started[] = [initial.started];
  let attempts = 0;
  let announced = 0;
  const server: StartedServer = {
    label: "chat",
    started: initial.started,
    restart: async (held) => {
      attempts += 1;
      if (attempts <= 3) {
        held.push({ stream: "err", line: "lock busy" });
        throw new Error("Could not start the chat server (exit code 1).");
      }
      return { started: recovered.started, announce: () => { announced += 1; } };
    },
  };
  const pace: Pace = { lookMs: 10, pauseMs: 10, longestPauseMs: 20, stableMs: 60_000 };
  const keeper = keepServers({ io: captured.io, crew, pace, servers: [server] });

  initial.crash();
  await until(() => crew.includes(recovered.started), "server to recover on fourth attempt");
  await keeper.close();

  const failureLines = captured.err.filter((line) => line.includes("Could not start the chat server"));
  assert.equal(failureLines.length, 1, `identical failure said once:\n${captured.err.join("\n")}`);
  assert.equal(announced, 1);
});
