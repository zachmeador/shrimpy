import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ModelId, TurnFailure } from "../contracts/agent/index.ts";
import { initHome, providerPaths } from "../contracts/agent/node.ts";
import { MAX_RECEIPT_DETAIL_LENGTH } from "../contracts/chat/index.ts";
import { talkTo } from "../contracts/chat/testing/index.ts";
import { tempDir, useRuntimeDir } from "../lib/testing/index.ts";
import { openSignIns, startHomeAgent } from "./index.ts";
import { attachThread, closeAfter, refuseRequests, startChatServer } from "./testing/index.ts";

const timeout = 30_000;

const openai = { provider: "openai", id: "gpt-4.1-mini" };

const badKey = { error: { message: "Incorrect API key provided: sk-made-up.", type: "invalid_request_error", code: "invalid_api_key" } };

async function scoutOn(t: TestContext, model: ModelId, auth: { folder?: object; home?: object }, status: number, body: object) {
  useRuntimeDir(t);
  const folder = tempDir(t, "folder");
  const { paths } = initHome(join(folder, "agents", "scout"), { name: "scout", model });
  const providers = join(folder, "providers");
  mkdirSync(providers, { mode: 0o700 });
  mkdirSync(dirname(paths.auth), { recursive: true });
  if (auth.folder !== undefined) writeFileSync(providerPaths(providers).auth, JSON.stringify(auth.folder), { mode: 0o600 });
  if (auth.home !== undefined) writeFileSync(paths.auth, JSON.stringify(auth.home), { mode: 0o600 });
  const asked = refuseRequests(t, status, body);
  await startChatServer(t);
  closeAfter(t, await startHomeAgent(paths.root, auth.folder === undefined && auth.home !== undefined ? {} : { providers }));
  const talk = await talkTo(t, "scout");
  const failure = async (): Promise<TurnFailure | null> => {
    const { connection, session } = await attachThread(t, paths.root, talk.thread.id);
    await connection.close();
    return session.view.status.failure;
  };
  const failed = async (text: string): Promise<{ receipt: string; failure: TurnFailure | null }> => {
    const receipt = await talk.receiptOn(await talk.say(text));
    assert.equal(receipt.status, "failed", JSON.stringify(receipt));
    return { receipt: receipt.detail ?? "", failure: await failure() };
  };
  return { providers, ownAuth: paths.auth, asked, failed, failure };
}

test("a key the provider refuses, and then no key at all, fail the turn as a sign-in, naming the provider and shrimpy login", { timeout }, async (t) => {
  const { providers, asked, failed, failure } = await scoutOn(t, openai, { folder: { openai: { type: "api_key", key: "sk-made-up" } } }, 401, badKey);

  const refused = await failed("hi");
  assert.equal(asked.length, 1, "the request reached the provider");
  assert.equal(refused.failure?.reason, "sign_in_failed");
  for (const said of [refused.receipt, refused.failure.detail ?? ""]) assert.match(said, /shrimpy login openai\b/);

  assert.notEqual(await (await openSignIns(providers)).signOut("openai"), undefined);
  const missing = await failed("hi again");
  assert.equal(asked.length, 1, "no request left without a key");
  assert.equal(missing.failure?.reason, "sign_in_failed");
  for (const said of [missing.receipt, missing.failure.detail ?? ""]) assert.match(said, /shrimpy login openai\b/);

  writeFileSync(providerPaths(providers).auth, "{");
  assert.notEqual(await failure(), null, "a malformed auth.json leaves the session open, with its last turn's failure");
});

test("a sign-in that ran out and that the provider won't renew fails the turn as a sign-in, naming the provider and shrimpy login", { timeout }, async (t) => {
  const ranOut = { type: "oauth", access: "made-up", refresh: "made-up", expires: Date.now() - 60_000, clientId: "made-up" };
  const { asked, failed } = await scoutOn(t, openai, { folder: { openai: ranOut } }, 400, { error: "invalid_grant" });

  const { receipt, failure } = await failed("hi");
  assert.equal(asked.length, 1, "only the renewal was asked for");
  assert.equal(failure?.reason, "sign_in_failed");
  for (const said of [receipt, failure.detail ?? ""]) assert.match(said, /shrimpy login openai\b/);
});

test("OpenAI Codex turning away a token, which Pi reports with no status, names openai-codex, sends the person to openai and keeps what it said", { timeout }, async (t) => {
  t.mock.property(globalThis, "WebSocket", undefined);
  const account = Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "made-up" } })).toString("base64url");
  const signedIn = { type: "oauth", access: `e30.${account}.`, refresh: "made-up", expires: Date.now() + 3_600_000 };
  const said = `Your authentication token has expired. Please try signing in again. ${"Request ID made-up. ".repeat(20)}`;
  const expired = { error: { message: said, code: "token_expired" } };
  const { asked, failed } = await scoutOn(t, { provider: "openai-codex", id: "gpt-6.1-sol" }, { folder: { "openai-codex": signedIn } }, 401, expired);

  const { receipt, failure } = await failed("hi");
  assert.equal(asked.length, 1, "the request reached the provider");
  assert.equal(failure?.reason, "sign_in_failed");
  for (const words of [receipt, failure.detail ?? ""]) {
    assert.match(words, /openai-codex/);
    assert.match(words, /shrimpy login openai\b/);
    assert.doesNotMatch(words, /shrimpy login openai-codex/, "which can't sign in to it");
    assert.match(words, /Your authentication token has expired/, "what the provider said is kept");
  }
  assert.ok(receipt.length <= MAX_RECEIPT_DETAIL_LENGTH, receipt);
});

test("a refused key that the agent's own home holds is named with that file, which shrimpy login doesn't write", { timeout }, async (t) => {
  const { ownAuth, failed } = await scoutOn(t, openai, { folder: {}, home: { openai: { type: "api_key", key: "sk-made-up" } } }, 401, badKey);

  const { receipt, failure } = await failed("hi");
  assert.equal(failure?.reason, "sign_in_failed");
  for (const said of [receipt, failure.detail ?? ""]) {
    assert.ok(said.includes(ownAuth), said);
    assert.doesNotMatch(said, /shrimpy login openai\b/);
  }
});

test("an agent started with no Shrimpy folder is told to put a key in its own auth.json, which is all it reads", { timeout }, async (t) => {
  const { ownAuth, failed } = await scoutOn(t, openai, { home: { openai: { type: "api_key", key: "sk-made-up" } } }, 401, badKey);
  await failed("hi");

  writeFileSync(ownAuth, "{}");
  const { receipt, failure } = await failed("hi again");
  assert.equal(failure?.reason, "sign_in_failed");
  for (const said of [receipt, failure.detail ?? ""]) {
    assert.ok(said.includes(ownAuth), said);
    assert.doesNotMatch(said, /shrimpy login/);
  }
});
