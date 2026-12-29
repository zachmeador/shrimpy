import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "../../lib/testing/index.ts";
import type { Delivery } from "../turns/index.ts";
import type { Driver, Turn } from "./driver.ts";
import { createRunner } from "./runner.ts";
import { openHarnessStore } from "./store.ts";
import type { ToolsServer } from "./tools.ts";

test("stopping during lost-session catch-up does not spawn the harness and retries catch-up on the next message", async (t) => {
  const dir = tempDir(t, "runner");
  const store = openHarnessStore(join(dir, "harness.sqlite"), dir, (error) => assert.fail(error));
  t.after(() => store.close());
  const [threadId, channelId] = ["th_lost", "ch_lost"];
  store.admit({ threadId, channelId, event: { kind: "posted", id: "evt_1", seq: 1, author: "zach", text: "which word?", sentAt: Date.now() } }, 1);
  store.setSession(threadId, { id: "lost", on: "claude" });

  const runs: Turn[] = [];
  const driver: Driver = {
    run: async (turn) => {
      runs.push(turn);
      return turn.session === undefined ? { kind: "answered", text: "pelican" } : { kind: "gone" };
    },
  };
  let catchingUp!: () => void;
  const caughtUp = new Promise<void>((resolve) => (catchingUp = resolve));
  let reads = 0;
  const runner = await createRunner({
    name: "scout",
    store,
    drivers: { claude: driver, agy: driver },
    tools: { open: () => ({ command: "true", args: [], close: () => undefined }), close: async () => undefined } satisfies ToolsServer,
    delivery: { announce: async () => "told", tell: async () => "told" } satisfies Delivery,
    settings: () => ({ harness: { kind: "claude", permissions: "auto", cwd: dir }, model: undefined, effort: undefined, env: {} }),
    env: {},
    folders: [dir],
    catchUp: (_thread, _before, signal) =>
      (reads += 1) > 1
        ? Promise.resolve("zach: remember the word pelican")
        : new Promise((_resolve, reject) => {
            catchingUp();
            signal.addEventListener("abort", () => reject(signal.reason as Error), { once: true });
          }),
    onError: (error) => assert.fail(error),
  });
  t.after(() => runner.close());

  runner.wake();
  await caughtUp;
  await runner.stop(threadId);
  assert.deepEqual(
    runs.map((turn) => turn.session),
    ["lost"],
    "only attempted the lost session",
  );

  store.admit({ threadId, channelId, event: { kind: "posted", id: "evt_2", seq: 2, author: "zach", text: "still there?", sentAt: Date.now() } }, 2);
  runner.wake();
  await runner.settle(AbortSignal.timeout(5_000));
  assert.deepEqual(
    runs.map((turn) => turn.session),
    ["lost", "lost", undefined],
    "next message retries the lost session and creates a new one",
  );
  assert.match(runs.at(-1)?.prompt ?? "", /pelican[\s\S]*which word\?[\s\S]*still there\?/, "includes catch-up history followed by both messages");
});

test("failed catch-up after a lost session preserves the session and unseen messages for the next turn", async (t) => {
  const dir = tempDir(t, "runner");
  const store = openHarnessStore(join(dir, "harness.sqlite"), dir, (error) => assert.fail(error));
  t.after(() => store.close());
  const [threadId, channelId] = ["th_lost", "ch_lost"];
  store.admit({ threadId, channelId, event: { kind: "posted", id: "evt_1", seq: 1, author: "zach", text: "which word?", sentAt: Date.now() } }, 1);
  store.setSession(threadId, { id: "lost", on: "claude" });

  const runs: Turn[] = [];
  const driver: Driver = {
    run: async (turn) => {
      runs.push(turn);
      return turn.session === undefined ? { kind: "answered", text: "pelican" } : { kind: "gone" };
    },
  };
  let reads = 0;
  const told: string[] = [];
  const runner = await createRunner({
    name: "scout",
    store,
    drivers: { claude: driver, agy: driver },
    tools: { open: () => ({ command: "true", args: [], close: () => undefined }), close: async () => undefined } satisfies ToolsServer,
    delivery: {
      announce: async () => "told",
      tell: async (_input, outcome) => {
        told.push(outcome.kind);
        return "told";
      },
    } satisfies Delivery,
    settings: () => ({ harness: { kind: "claude", permissions: "auto", cwd: dir }, model: undefined, effort: undefined, env: {} }),
    env: {},
    folders: [dir],
    catchUp: async () => {
      if ((reads += 1) === 1) throw new Error("Chat is unreachable.");
      return "zach: remember the word pelican";
    },
    onError: (error) => assert.fail(error),
  });
  t.after(() => runner.close());

  runner.wake();
  await runner.settle(AbortSignal.timeout(5_000));
  await runner.untilTold(AbortSignal.timeout(5_000));
  assert.deepEqual(runs.map((turn) => turn.session), ["lost"], "does not start a new session without catch-up history");
  assert.deepEqual(told, ["failed"]);

  store.admit({ threadId, channelId, event: { kind: "posted", id: "evt_2", seq: 2, author: "zach", text: "still there?", sentAt: Date.now() } }, 2);
  runner.wake();
  await runner.settle(AbortSignal.timeout(5_000));
  assert.deepEqual(runs.map((turn) => turn.session), ["lost", "lost", undefined]);
  assert.match(runs.at(-1)?.prompt ?? "", /pelican[\s\S]*which word\?[\s\S]*still there\?/, "includes catch-up history followed by both messages");
});
