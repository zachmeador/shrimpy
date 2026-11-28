import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import type { AgentModel } from "../contracts/agent/index.ts";
import { runCli } from "./index.ts";
import { captureIo, declareLocalModel, serve, startModelServer, useShrimpyDir } from "./testing/index.ts";

const timeout = 90_000;

async function run(...args: string[]) {
  const cli = captureIo();
  const code = await runCli(args, cli.io);
  return { code, out: cli.out.join("\n"), err: cli.err.join("\n") };
}

test("models lists what a running agent can use, each written as agent init --model takes it", { timeout }, async (t) => {
  const home = join(useShrimpyDir(t), "agents", "scout");
  const model = await startModelServer(t);
  assert.equal((await run("agent", "init", "scout", "--model", "local/test-model")).code, 0);
  declareLocalModel(home, { url: model.url, model: "test-model" });
  await serve(t, home);

  const listed = await run("models", "--agent", home);
  const data = await run("models", "--json", "--agent", home);

  assert.equal(listed.code, 0, listed.err);
  assert.ok(listed.out.includes("local/test-model"), listed.out);
  assert.equal(data.code, 0, data.err);
  const local = (JSON.parse(data.out) as AgentModel[]).filter((each) => each.provider === "local");
  assert.deepEqual(local.map(({ provider, id }) => [provider, id]), [["local", "test-model"]]);
});
