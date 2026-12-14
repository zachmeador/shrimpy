import assert from "node:assert/strict";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { localTime } from "../lib/time/index.ts";
import { runCli } from "./index.ts";
import {
  captureIo,
  declareLocalModel,
  launchUp,
  localProvider,
  type ModelServer,
  serve,
  shrimpy,
  startModelServer,
  untilLinked,
  useShrimpyDir,
} from "./testing/index.ts";

/*
 * What agents take from the Shrimpy folder's providers/, through `shrimpy up`
 * and the `agent serve` processes it starts: each is its own process, and
 * nothing here reaches a real provider. And how providers/ is filled, by
 * `login` at a terminal that a test answers for.
 */

const timeout = 90_000;

const sent = (model: ModelServer): { model: string; authorization: string | undefined }[] =>
  model.requests.map((request) => ({ model: request.body.model, authorization: request.headers.authorization }));

test("agents take what their homes don't hold from the folder's providers/, and a home's own files win", { timeout }, async (t) => {
  const folder = useShrimpyDir(t);
  const shared = await startModelServer(t);
  const own = await startModelServer(t);
  // The folder has a model for every agent that names none, a server for it and a key for the server. It has them
  // before it has an agent, as a folder that was signed in first does.
  const providers = join(folder, "providers");
  mkdirSync(providers, { recursive: true });
  writeFileSync(join(providers, "default-model.json"), JSON.stringify({ provider: "local", id: "test-model" }));
  writeFileSync(
    join(providers, "models.json"),
    JSON.stringify({ providers: { local: localProvider({ url: shared.url, models: ["test-model"] }) } }),
  );
  writeFileSync(join(providers, "auth.json"), JSON.stringify({ local: { type: "api_key", key: "folder-key" } }));
  // scout names no model, and its home holds nothing. rex names a model, and has a server and a key of its own.
  assert.equal((await shrimpy(["agent", "init", "scout"])).code, 0);
  assert.equal((await shrimpy(["agent", "init", "rex", "--model", "local/other-model"])).code, 0);
  const rex = join(folder, "agents", "rex");
  declareLocalModel(rex, { url: own.url, model: "other-model" });
  writeFileSync(join(rex, "state", "pi", "auth.json"), JSON.stringify({ local: { type: "api_key", key: "rex-key" } }));

  const up = launchUp(t, []);
  await up.until(untilLinked("agent", "scout"));
  await up.until(untilLinked("agent", "rex"));
  for (const name of ["scout", "rex"]) {
    const reply = await shrimpy(["run", name, "hi"]);
    assert.equal(reply.code, 0, reply.stderr);
    assert.equal(reply.stdout, "Hello from the test model.\n");
  }

  assert.deepEqual(sent(shared), [{ model: "test-model", authorization: "Bearer folder-key" }], "scout used the folder's");
  assert.deepEqual(sent(own), [{ model: "other-model", authorization: "Bearer rex-key" }], "and rex its own");
});

test("login signs the folder in with an API key and names a model, and an agent made after it in that folder starts", { timeout }, async (t) => {
  const folder = useShrimpyDir(t);
  const providers = join(folder, "providers");
  const key = "sk-ant-made-up-for-the-test";
  // The terminal's answers, in order: which provider, its key, and the model agents start with.
  const terminal = captureIo({ terminal: true, answers: ["anthropic", key, "claude-sonnet-5-5"] });

  const code = await runCli(["login"], terminal.io);

  assert.equal(code, 0, terminal.err.join("\n"));
  assert.deepEqual(JSON.parse(readFileSync(join(providers, "auth.json"), "utf8")), { anthropic: { type: "api_key", key } });
  assert.equal(statSync(join(providers, "auth.json")).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(readFileSync(join(providers, "default-model.json"), "utf8")), {
    provider: "anthropic",
    id: "claude-sonnet-5-5",
  });
  assert.deepEqual(terminal.asked.map(({ secret }) => secret), [false, true, false], "only the key is asked for unseen");
  assert.ok(!terminal.out.join("\n").includes(key), "and it is printed nowhere");

  // An agent made with no model of its own starts on what the command saved. Starting asks the provider for nothing.
  const init = captureIo();
  assert.equal(await runCli(["agent", "init", "scout"], init.io), 0, init.err.join("\n"));
  const agent = await serve(t, "scout");
  assert.equal(agent.listening.name, "scout");
});

test("login with no provider, away from a terminal, lists the folder's sign-ins, and logout removes one and says what can't be undone", { timeout }, async (t) => {
  const folder = useShrimpyDir(t);
  const providers = join(folder, "providers");
  mkdirSync(providers, { recursive: true });
  const later = Date.now() + 86_400_000;
  const earlier = Date.now() - 86_400_000;
  writeFileSync(
    join(providers, "auth.json"),
    JSON.stringify({
      "openai-codex": { type: "oauth", access: "made-up", refresh: "made-up", expires: later },
      openai: { type: "oauth", access: "made-up", refresh: "made-up", expires: earlier },
      anthropic: { type: "api_key", key: "sk-ant-made-up" },
    }),
  );
  writeFileSync(join(providers, "default-model.json"), JSON.stringify({ provider: "openai", id: "gpt-4.1-mini" }));
  assert.equal((await shrimpy(["agent", "init", "den", "--name", "Rex", "--model", "anthropic/claude-sonnet-5-5"])).code, 0);
  assert.equal((await shrimpy(["agent", "init", "scout"])).code, 0);

  const listing = captureIo();
  assert.equal(await runCli(["login"], listing.io), 0, listing.err.join("\n"));
  assert.deepEqual(listing.asked, [], "and asks nothing");
  const row = (id: string): string => listing.out.find((line) => line.trimStart().startsWith(`${id} `)) ?? "";
  assert.ok(row("openai-codex").includes(localTime(later)), row("openai-codex"));
  assert.ok(row("openai").includes(localTime(earlier)) && row("openai").endsWith("scout"), row("openai"));
  assert.ok(row("anthropic").endsWith("Rex"), "an agent goes by the name its agent.json gives it");

  const out = captureIo();
  assert.equal(await runCli(["logout", "anthropic"], out.io), 0, out.err.join("\n"));
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(providers, "auth.json"), "utf8")) as object), ["openai-codex", "openai"]);
  assert.match(out.out.join("\n"), /\bRex\b/, "and it names the agents whose starting model is on it");
  const withheld = captureIo();
  assert.equal(await runCli(["logout", "openai-codex"], withheld.io), 0, withheld.err.join("\n"));
  assert.match(withheld.out.join("\n"), /shrimpy login openai\b/, "which can't sign the folder in to openai-codex again");
  assert.equal(await runCli(["logout", "openai-codex"], captureIo().io), 1, "a provider the folder isn't signed in to is refused");
});
