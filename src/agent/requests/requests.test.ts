import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { JsonValue } from "@earendil-works/chord/json";
import { type AssistantMessage, fauxAssistantMessage, type Message } from "@earendil-works/pi-ai";
import { type ConversationId, createRegistry, defineDoc, defineDocFamily, Harness, LiveDoc } from "@earendil-works/pi-durable";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { inputTokens, type RequestMessage, type RequestSummary, Session } from "../../contracts/agent/index.ts";
import { talkTo } from "../../contracts/chat/testing/index.ts";
import { eventually, stopAfter, tempDir, useRuntimeDir, waitForView } from "../../lib/testing/index.ts";
import { homePaths } from "../home/index.ts";
import { openHost } from "../host/durable.ts";
import { MAX_CAPTURED_REQUESTS, openSession, RequestDetailDoc, RequestsIndexDoc, sessionOfThread, SessionsDoc } from "../records/durable.ts";
import { createSessions } from "../sessions/durable.ts";
import {
  answered,
  assistantItems,
  attachThread,
  fauxModels,
  type ObservedProviderRequest,
  releaseGate,
  roomWith,
  SCOUT,
  startAgentChild,
  startAgentRig,
  startChatServer,
  writeStorageOf,
} from "../testing/index.ts";
import { createRequests } from "./durable.ts";

const timeout = 60_000;
const context = BACKGROUND_CONTEXT;

test("captured requests match the exact provider payload across tool rounds and survive agent restart", { timeout }, async (t) => {
  const observed: ObservedProviderRequest[] = [];
  const home = tempDir(t, "requests-ground-truth");
  const paths = homePaths(home);
  writeFileSync(paths.config, JSON.stringify({ name: "scout" }));
  writeFileSync(paths.soul, "You are Scout, a careful observer.\n");
  mkdirSync(paths.context, { recursive: true });
  writeFileSync(join(paths.context, "notes.md"), "Remember the north star.\n");
  const skillDir = join(paths.skills, "custom-note");
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(join(skillDir, "SKILL.md"), "---\ndescription: Custom skill for testing\n---\nDetails.\n");

  const rig = await startAgentRig(t, {
    home,
    scenario: "chat",
    tokensPerSecond: 100_000,
    onRequest: (req) => observed.push(req),
  });

  // "files" triggers a tool round (`bash`) followed by a second model call for the final answer.
  await rig.receiptOn(await rig.say("check the files please"));
  assert.equal(observed.length, 2, "expected 2 model requests (tool call + final answer)");

  const { session } = await rig.attach();
  const page = await session.requests({ limit: 10 });
  assert.equal(page.before, null);
  assert.equal(page.items.length, 2);

  // Newest first: item 0 is the final answer, item 1 is the tool-calling request.
  const [newest, oldest] = page.items;
  assert.ok(newest !== undefined && oldest !== undefined);
  assert.equal(oldest.captured, true);
  assert.equal(newest.captured, true);
  assert.equal(oldest.outcome.kind, "ended");
  assert.equal(oldest.outcome.how, "called_tools");
  assert.equal(newest.outcome.kind, "ended");
  assert.equal(newest.outcome.how, "finished");
  assert.ok(oldest.assistantEntry !== null && newest.assistantEntry !== null);
  assert.ok(newest.assistantEntry > oldest.assistantEntry);

  // Verify cursor pagination returns the two requests one by one.
  const p1 = await session.requests({ limit: 1 });
  assert.equal(p1.items.length, 1);
  assert.equal(p1.items[0]!.id, newest.id);
  assert.equal(p1.before, `entry:${String(newest.assistantEntry)}`);
  const p2 = await session.requests({ before: p1.before, limit: 1 });
  assert.equal(p2.items.length, 1);
  assert.equal(p2.items[0]!.id, oldest.id);
  assert.equal(p2.before, null);

  // Inspect both requests and compare directly against what the faux provider received.
  const req1 = await session.request({ id: oldest.id });
  const req2 = await session.request({ id: newest.id });
  const latest = await session.request();
  const byEntry = await session.request({ entry: newest.assistantEntry });
  assert.ok(req1 !== null && req2 !== null && latest !== null && byEntry !== null);
  assert.deepEqual(latest, req2, "default request() returns latest captured request");
  assert.deepEqual(byEntry, req2, "request({ entry }) resolves the request behind that assistant entry");

  assertMessagesMatchProvider(req1.effectiveMessages, observed[0]!.messages);
  assertMessagesMatchProvider(req2.effectiveMessages, observed[1]!.messages);

  assert.deepEqual(
    req1.tools.map((tool) => tool.name),
    observed[0]!.tools.map((tool) => tool.name),
  );
  assert.deepEqual(
    req1.tools.map((tool) => tool.parameters),
    observed[0]!.tools.map((tool) => JSON.stringify(tool.parameters)),
  );

  const sectionByKey = new Map(req1.sections.map((section) => [section.key, section.text]));
  assert.ok(sectionByKey.has("shrimpy"));
  assert.ok(sectionByKey.get("soul")?.includes("You are Scout, a careful observer."));
  assert.ok(sectionByKey.get("context")?.includes("context/notes.md"));
  assert.ok(sectionByKey.get("context")?.includes("Remember the north star."));
  assert.ok(sectionByKey.get("skills")?.includes("custom-note"));

  assert.equal(req1.settings.provider, observed[0]!.model.provider);
  assert.equal(req1.settings.id, observed[0]!.model.id);
  assert.equal(req1.settings.modelSource, "home");
  assert.ok(req1.settings.contextWindow !== null && req1.settings.contextWindow > 0);
  assert.ok(req2.rawEntries.some((entry) => entry.kind === "tool_result" && entry.status === "included"));

  assert.equal(oldest.outcome.kind, "ended");
  assert.equal(newest.outcome.kind, "ended");
  assert.ok(oldest.outcome.usage !== null && newest.outcome.usage !== null);
  assert.ok(newest.outcome.usage.cacheRead > 0);
  const oldestIn = oldest.outcome.usage.input + oldest.outcome.usage.cacheRead + oldest.outcome.usage.cacheWrite;
  const newestIn = newest.outcome.usage.input + newest.outcome.usage.cacheRead + newest.outcome.usage.cacheWrite;
  assert.equal(inputTokens(oldest.outcome.usage), oldestIn);
  assert.equal(inputTokens(newest.outcome.usage), newestIn);
  assert.equal(session.view.status.usage.input, oldestIn + newestIn, "the session's tokens in are its requests' input");

  // Stop and restart the agent on the same home: reconstructed requests remain identical.
  await rig.agent.close({ now: true });
  const restarted = await startAgentRig(t, {
    home,
    chat: rig.chat,
    scenario: "chat",
    tokensPerSecond: 100_000,
  });
  const { session: afterRestart } = await restarted.attach(rig.thread.id);
  const restartedPage = await afterRestart.requests({ limit: 10 });
  assert.equal(restartedPage.items.length, 2);
  const restartedReq2 = await afterRestart.request({ id: newest.id });
  assert.deepEqual(restartedReq2, req2, "reconstructed request after restart matches live request");
});

test("a request cut off by a crash before anything streamed ends interrupted with no answer, and the next attempt keeps its own", { timeout }, async (t) => {
  useRuntimeDir(t);
  const home = tempDir(t, "requests-crash");
  await startChatServer(t);
  const first = await startAgentChild(t, home, "gated", 400);
  const talk = await talkTo(t, SCOUT);
  const asked = await talk.say("hello");
  await talk.untilWorking();
  const before = await attachThread(t, home, talk.thread.id);
  await eventually(() => before.session.requests(), (page) => page.items.some((item) => item.outcome.kind === "in_flight"), {
    what: "the request to be in flight",
  });
  await first.kill("SIGKILL");
  await before.connection.close().catch(() => undefined);

  releaseGate(home);
  await startAgentChild(t, home, "gated", 400);
  assert.equal((await talk.receiptOn(asked)).status, "answered");
  const { session } = await attachThread(t, home, talk.thread.id);
  const answer = assistantItems(await waitForView(session, answered)).at(-1);
  const [retried, cut] = (await session.requests()).items;
  assert.deepEqual(pairing(cut), { attempt: 1, assistantEntry: null, how: "interrupted" });
  assert.deepEqual(pairing(retried), { attempt: 2, assistantEntry: answer?.entry, how: "finished" });
});

test("a request cut off by stopping the agent at once is sent again, and is listed once, with the answer that finished", { timeout }, async (t) => {
  const rig = await startAgentRig(t, { tokensPerSecond: 40 });
  const asked = await rig.say("stream a long answer");
  await rig.untilWorking();
  const { session: streaming } = await rig.attach();
  await waitForView(streaming, (view) => (assistantItems(view).at(-1)?.text.length ?? 0) > 60);
  await rig.agent.close({ now: true });

  const next = await startAgentRig(t, { home: rig.home, chat: rig.chat, tokensPerSecond: 4000 });
  assert.equal((await next.receiptOn(asked)).status, "answered");
  const { session } = await next.attach();
  const [partial, complete] = assistantItems(await waitForView(session, answered));
  assert.equal(partial?.ended?.how, "interrupted");
  const { items } = await session.requests();
  assert.deepEqual(items.map(pairing), [{ attempt: 1, assistantEntry: complete?.entry, how: "finished" }]);
});

test("a request stopped while it streams ends interrupted, with what streamed as its answer", { timeout }, async (t) => {
  const rig = await startAgentRig(t, { tokensPerSecond: 40 });
  await rig.say("stream a long answer");
  await rig.untilWorking();
  const { session } = await rig.attach();
  await waitForView(session, (view) => (assistantItems(view).at(-1)?.text.length ?? 0) > 60);
  await session.stop();
  const view = await waitForView(session, (view) => view.status.activity.kind === "idle" && assistantItems(view).at(-1)?.ended !== null);
  const partial = assistantItems(view).at(-1);
  const [stopped] = (await session.requests()).items;
  assert.deepEqual(pairing(stopped), { attempt: 1, assistantEntry: partial?.entry, how: "interrupted" });
});

const asksForSummary = (messages: readonly Message[]): boolean =>
  messages[0]?.role === "system" && textOf(messages[0].content).includes("context summarization assistant");

test("captures post-beforeRequest hook deltas after compaction, whose summary is asked for without reasoning", { timeout }, async (t) => {
  const observed: ObservedProviderRequest[] = [];
  const summaries: ObservedProviderRequest[] = [];
  const script = (messages: readonly Message[]) => {
    if (asksForSummary(messages)) return fauxAssistantMessage("## Goal\nCompacted earlier work.");
    const lastUser = messages.findLast((m) => m.role === "user");
    const lastText = lastUser === undefined ? "" : textOf(lastUser.content);
    if (lastText.includes("FILLER_TURN")) {
      return fauxAssistantMessage(`Filler reply. ${"alpha ".repeat(4_500)}`);
    }
    return fauxAssistantMessage("Done.");
  };

  const rig = await startAgentRig(t, {
    script,
    contextWindow: 40_000,
    reasoning: true,
    tokensPerSecond: 1_000_000,
    tokenSize: { min: 5_000, max: 10_000 },
    onRequest: (req) => void (asksForSummary(req.messages) ? summaries : observed).push(req),
  });

  await rig.receiptOn(await rig.say("FIRST_TURN"));
  await rig.receiptOn(await rig.say(`FILLER_TURN ${"beta ".repeat(10_000)}`));
  await rig.receiptOn(await rig.say(`AFTER_COMPACT ${"gamma ".repeat(6_000)}`));

  const { session } = await rig.attach();
  const latest = await session.request();
  assert.ok(latest !== null);
  assert.equal(latest.summary.compacted, true, "turn 3 followed a blocking compaction");
  assert.ok(summaries.length > 0 && summaries.every((request) => request.options?.reasoning === undefined));
  assert.ok(observed.every((request) => request.options?.reasoning === "medium"));

  // Reconstructed effectiveMessages matches the exact provider messages, including `compactionNoteHook`'s reminder.
  const actualLast = observed.at(-1)!;
  assertMessagesMatchProvider(latest.effectiveMessages, actualLast.messages);

  const hooked = latest.effectiveMessages.filter((msg) => msg.modifiedByHook);
  assert.equal(hooked.length, 1, "only the compaction summary message was modified by beforeRequest");
  assert.equal(hooked[0]!.role, "user");
  const hookedText = hooked[0]!.blocks.map((block) => (block.type === "text" ? block.text : "")).join("");
  assert.ok(hookedText.includes("Earlier messages and tool outputs from before this compaction are still searchable"));

  // Unmodified messages remain false.
  assert.ok(latest.effectiveMessages.some((msg) => msg.role === "user" && !msg.modifiedByHook));
  assert.ok(latest.rawEntries.some((entry) => entry.head !== null));
});

test("preserves each request's active section text across reloads and marks failed assistant entries excluded", { timeout }, async (t) => {
  const home = tempDir(t, "requests-reload-excluded");
  const paths = homePaths(home);
  writeFileSync(paths.config, JSON.stringify({ name: "scout", wake: { ops: "mentions" } }));
  mkdirSync(paths.context, { recursive: true });
  const noteFile = join(paths.context, "guide.md");
  writeFileSync(noteFile, "Guide version ONE.\n");

  const rig = await startAgentRig(t, {
    home,
    scenario: "mixed",
    tokensPerSecond: 100_000,
    lookEveryMs: 60_000,
  });

  const room = await roomWith(t, rig.chat, "ops", [rig.partner]);
  await rig.receiptOn(await rig.say("@scout hello in ops", room.pinned.id));
  await rig.receiptOn(await rig.say("@scout refuse", room.pinned.id));

  // Update guide.md to version TWO, reload the agent, and run another turn.
  writeFileSync(noteFile, "Guide version TWO with updated instructions.\n");
  const connection = await rig.connect();
  await connection.reload();
  await rig.receiptOn(await rig.say("@scout second check", room.pinned.id));

  const session = await connection.attach(room.pinned.id);
  const page = await session.requests({ limit: 10 });
  assert.equal(page.items.length, 3);
  const [req3Summary, _req2Summary, req1Summary] = page.items;
  assert.ok(req1Summary !== undefined && req3Summary !== undefined);

  const req1 = await session.request({ id: req1Summary.id });
  const req3 = await session.request({ id: req3Summary.id });
  assert.ok(req1 !== null && req3 !== null);

  assert.ok(req1.sections.find((s) => s.key === "context")?.text.includes("Guide version ONE."));
  assert.ok(req3.sections.find((s) => s.key === "context")?.text.includes("Guide version TWO with updated instructions."));

  assert.ok(
    req3.rawEntries.some((entry) => entry.kind === "assistant" && entry.status === "excluded_stop_reason" && entry.statusDetail === "error"),
    JSON.stringify(req3.rawEntries.map(({ id, kind, status, statusDetail }) => ({ id, kind, status, statusDetail }))),
  );
});

test("preserves an unrecognized provider stopReason in detail on both the session view and request outcome", { timeout }, async (t) => {
  const rig = await startAgentRig(t, {
    script: () => fauxAssistantMessage("Filtered.", { stopReason: "content_filter" as AssistantMessage["stopReason"] }),
    tokensPerSecond: 100_000,
  });

  await rig.receiptOn(await rig.say("hello"));
  const { session } = await rig.attach();
  const answer = assistantItems(session.view).at(-1);
  assert.deepEqual(answer?.ended, { how: "other", detail: "content_filter" });

  const [item] = (await session.requests()).items;
  assert.ok(item !== undefined && item.outcome.kind === "ended");
  assert.equal(item.outcome.how, "other");
  assert.equal(item.outcome.detail, "content_filter");
});

test("caps captured request records per session, retires evicted details, keeps paging cursors valid across eviction, and reconstructs evicted turns from Pi's log", { timeout }, async (t) => {
  const home = tempDir(t, "requests-cap");
  const { models, model } = fauxModels({
    home,
    script: (messages) => fauxAssistantMessage(messages.filter(({ role }) => role === "user").length === 1 ? "alpha ".repeat(20_000) : "ok"),
  });
  const host = await openHost({ home, models });
  stopAfter(t, () => host.close());

  const defaults = { model, cwd: home, effort: "medium" as const };
  const sessions = createSessions(host.harness, defaults, models);
  const requests = createRequests(host.harness, {
    homeModel: () => ({ model, fromHome: true }),
  });
  host.install(requests.extension);
  host.resume();

  await host.harness.commit(async (tx) => {
    await openSession(tx, defaults, { threadId: "th_capped", channelId: "ch_1" });
  }, context);

  const firstTwoIds: string[] = [];
  for (let i = 1; i <= MAX_CAPTURED_REQUESTS + 1; i += 1) {
    const { submission } = await sessions.steer("th_capped", `turn number ${String(i)}`, `req-${String(i)}`, context);
    if (i === 1) {
      const id = (await sessionOfThread(host.harness, "th_capped", context))!.conversationId;
      await eventually(async () => (await host.harness.snapshot(LiveDoc, id, context))?.generation?.message !== undefined, Boolean);
      await sessions.stop("th_capped", context);
    }
    const settled = await sessions.wait("th_capped", submission, context);
    assert.equal(settled.status, i === 1 ? "cancelled" : "answered");
    if (i <= 2) {
      const newest = (await requests.list("th_capped", { limit: 1 }, context)).items[0];
      assert.ok(newest !== undefined && newest.captured);
      assert.equal(newest.thinkingLevel, "medium");
      firstTwoIds.push(newest.id);
    }
  }

  const page1 = await requests.list("th_capped", { limit: MAX_CAPTURED_REQUESTS }, context);
  assert.equal(page1.items.length, MAX_CAPTURED_REQUESTS);
  assert.ok(page1.items.every((item) => item.captured));
  assert.ok(page1.before !== null);

  const { submission } = await sessions.steer("th_capped", `turn number ${String(MAX_CAPTURED_REQUESTS + 2)}`, "req-extra", context);
  assert.equal((await sessions.wait("th_capped", submission, context)).status, "answered");

  const page2 = await requests.list("th_capped", { before: page1.before, limit: 10 }, context);
  assert.equal(page2.items.length, 1);
  assert.equal(page2.before, null);
  const oldest = page2.items[0]!;
  assert.equal(oldest.captured, false);
  assert.ok(oldest.id.startsWith("entry:"));

  const conversationId = (await sessionOfThread(host.harness, "th_capped", context))?.conversationId;
  assert.ok(conversationId !== undefined);
  assert.equal(await host.harness.snapshot(RequestDetailDoc, conversationId, firstTwoIds[0]!, context), undefined);
  assert.equal(await host.harness.snapshot(RequestDetailDoc, conversationId, firstTwoIds[1]!, context), undefined);

  const all = await requests.list("th_capped", { limit: MAX_CAPTURED_REQUESTS + 10 }, context);
  assert.equal(all.items.length, MAX_CAPTURED_REQUESTS + 2);
  assert.equal(all.items.filter((item) => item.captured).length, MAX_CAPTURED_REQUESTS);
  assert.notEqual(await host.harness.snapshot(RequestDetailDoc, conversationId, all.items[0]!.id, context), undefined);

  const rebuilt = await requests.inspect("th_capped", { id: oldest.id }, context);
  assert.ok(rebuilt !== null);
  assert.equal(rebuilt.summary.captured, false);
  assert.deepEqual(
    all.items.slice(-2).map((item) => [item.captured, item.thinkingLevel]),
    [[false, "medium"], [false, "unknown"]],
    "a finished reply keeps the level it was requested at, and a stopped one has none recorded",
  );
  assert.equal(rebuilt.settings.thinkingLevel, "unknown");
  assert.ok(rebuilt.effectiveMessages.some((m) => m.role === "user" && m.blocks.some((b) => b.type === "text" && b.text.includes("turn number 1"))));
});

test("upgrading a v1 store with more than 100 captured requests retires all excess details on the next capture", { timeout }, async (t) => {
  const home = tempDir(t, "requests-v1-over-cap");
  const database = writeStorageOf(home, "3.1.0-from-3.0.0");
  const { models, model } = fauxModels({ home, script: () => fauxAssistantMessage("ok"), tokensPerSecond: 1_000_000 });

  type JsonRecord = { [key: string]: JsonValue };
  const RequestsIndexV1 = defineDoc<{ items: JsonRecord[] }>({
    kind: "shrimpy.requests",
    version: 1,
    scope: "conversation",
    history: "latest",
    fork: "current",
    initial: () => ({ items: [] }),
    checkpointWhen: () => false,
  });
  const RequestDetailV1 = defineDocFamily<JsonRecord, JsonRecord>({
    kind: "shrimpy.request",
    version: 1,
    scope: "conversation",
    history: "latest",
    fork: "initial",
    family: true,
    initial: (seed) => seed,
    checkpointWhen: () => false,
  });

  let threadId = "";
  let conversationId!: ConversationId;
  const oldestIds: string[] = [];
  {
    const storage = await openNodeSqliteStorage(database);
    const seedHarness = await Harness.open(
      storage,
      { models, registry: createRegistry(), env: () => new NodeExecutionEnv({ cwd: home }) },
      context,
    );
    try {
      const sessions = await seedHarness.snapshot(SessionsDoc, context);
      const first = sessions === undefined ? undefined : Object.entries(sessions.sessions)[0];
      assert.ok(first !== undefined);
      const [foundThread, record] = first;
      threadId = foundThread;
      conversationId = record.conversationId;

      const existingIndex = await seedHarness.snapshot(RequestsIndexV1, conversationId, context);
      assert.ok(existingIndex !== undefined && existingIndex.items.length > 0);
      const sampleSummary = existingIndex.items[0]!;
      const sampleDetail = await seedHarness.snapshot(RequestDetailV1, conversationId, sampleSummary.id as string, context);
      assert.ok(sampleDetail !== undefined);

      await seedHarness.commit(async (tx) => {
        const indexDoc = await tx.doc(RequestsIndexV1, conversationId);
        const need = MAX_CAPTURED_REQUESTS + 2 - indexDoc.items.length;
        for (let i = 0; i < need; i += 1) {
          const taskId = 90_000 + i;
          const id = `${String(taskId)}:1`;
          const at = (sampleSummary.at as number) + i + 1;
          await tx.doc(RequestDetailV1, conversationId, id, { ...sampleDetail, id, taskId, at });
          indexDoc.items.push({ ...sampleSummary, id, taskId, at });
        }
        oldestIds.push(...indexDoc.items.slice(0, 4).map((item) => item.id as string));
      }, context);
    } finally {
      await seedHarness.close(context);
    }
  }

  const host = await openHost({ home, models });
  stopAfter(t, () => host.close());
  const defaults = { model, cwd: home, effort: "medium" as const };
  const sessions = createSessions(host.harness, defaults, models);
  const requests = createRequests(host.harness, { homeModel: () => ({ model, fromHome: true }) });
  host.install(requests.extension);
  host.resume();

  const beforeIndex = await host.harness.snapshot(RequestsIndexDoc, conversationId, context);
  assert.equal(beforeIndex?.items.length, MAX_CAPTURED_REQUESTS + 2);
  assert.notEqual(await host.harness.snapshot(RequestDetailDoc, conversationId, oldestIds[0]!, context), undefined);

  const { submission } = await sessions.steer(threadId, "one more turn after upgrade", "req-after-upgrade", context);
  assert.equal((await sessions.wait(threadId, submission, context)).status, "answered");

  const afterIndex = await host.harness.snapshot(RequestsIndexDoc, conversationId, context);
  assert.equal(afterIndex?.items.length, MAX_CAPTURED_REQUESTS);
  assert.equal(await host.harness.snapshot(RequestDetailDoc, conversationId, oldestIds[0]!, context), undefined);
  assert.equal(await host.harness.snapshot(RequestDetailDoc, conversationId, oldestIds[1]!, context), undefined);
  assert.equal(await host.harness.snapshot(RequestDetailDoc, conversationId, oldestIds[2]!, context), undefined);
  assert.notEqual(await host.harness.snapshot(RequestDetailDoc, conversationId, oldestIds[3]!, context), undefined);
});

test("refuses Session.requests and Session.request to a non-admin agent", { timeout }, async (t) => {
  const rig = await startAgentRig(t, { scenario: "chat", tokensPerSecond: 100_000 });
  await rig.receiptOn(await rig.say("hello scout"));

  // Second agent on the roster is not an admin and may not watch scout's session.
  const maya = await rig.chat.agent("maya");
  const held = await maya.host.get(Session, { agent: rig.partner.id, session: rig.thread.id }, context);
  stopAfter(t, () => held.release());
  assert.notEqual(held.refusal.value, null);
  assert.equal((await held.requests({ limit: 10 }, context)).kind, "refused");
  assert.equal((await held.request({}, context)).kind, "refused");
});

test("reconstructs unrecorded turns gracefully when capture did not run (pre-upgrade or failed capture)", { timeout }, async (t) => {
  const home = tempDir(t, "requests-unrecorded");
  const { models, model } = fauxModels({ home, scenario: "chat", tokensPerSecond: 100_000 });

  // Run a turn with NO requests extension installed, simulating a pre-upgrade turn or failed capture hook.
  const host1 = await openHost({ home, models });
  const defaults = { model, cwd: home, effort: "medium" as const };
  const sessions1 = createSessions(host1.harness, defaults, models);
  host1.resume();
  await host1.harness.commit(async (tx) => {
    await openSession(tx, defaults, { threadId: "th_legacy", channelId: "ch_1" });
  }, context);
  const { submission } = await sessions1.steer("th_legacy", "hello before capture", "req-legacy", context);
  const settled = await sessions1.wait("th_legacy", submission, context);
  assert.equal(settled.status, "answered");
  await host1.close();

  // Reopen with request inspection enabled and inspect the unrecorded turn.
  const host2 = await openHost({ home, models });
  stopAfter(t, () => host2.close());
  const requests = createRequests(host2.harness, {
    homeModel: () => ({ model, fromHome: true }),
  });

  const page = await requests.list("th_legacy", { limit: 10 }, context);
  assert.equal(page.items.length, 1);
  const [item] = page.items;
  assert.ok(item !== undefined);
  assert.equal(item.captured, false);
  assert.ok(item.id.startsWith("entry:"));
  assert.ok(item.assistantEntry !== null);
  assert.equal(item.outcome.kind, "ended");
  assert.equal(item.outcome.how, "finished");

  const rebuilt = await requests.inspect("th_legacy", { entry: item.assistantEntry }, context);
  assert.ok(rebuilt !== null);
  assert.equal(rebuilt.summary.captured, false);
  assert.equal(rebuilt.settings.modelSource, "unknown");
  assert.ok(rebuilt.effectiveMessages.some((m) => m.role === "user" && m.blocks.some((b) => b.type === "text" && b.text.includes("hello before capture"))));
  assert.ok(rebuilt.tools.some((tool) => tool.name === "read"));
});

function pairing(item: RequestSummary | undefined) {
  if (item === undefined) return undefined;
  return { attempt: item.attempt, assistantEntry: item.assistantEntry, how: item.outcome.kind === "ended" ? item.outcome.how : null };
}

/** Assert Shrimpy's reconstructed `effectiveMessages` matches the exact messages Pi passed to the provider. */
function assertMessagesMatchProvider(reconstructed: readonly RequestMessage[], provider: readonly Message[]): void {
  assert.equal(reconstructed.length, provider.length, "effective message count matches provider");
  for (let i = 0; i < provider.length; i += 1) {
    const actual = provider[i]!;
    const got = reconstructed[i]!;
    assert.equal(got.role, actual.role, `message ${String(i)} role matches`);
    if (actual.role === "system" && got.role === "system") {
      const expectedSections = actual.sections === undefined ? [] : Object.entries(actual.sections).map(([key, value]) => ({ key, value }));
      assert.deepEqual(got.sections, expectedSections, `system message ${String(i)} sections match`);
      assert.deepEqual(got.toolsAdded, (actual.toolsAdded ?? []).map((t) => t.name));
      assert.deepEqual(got.toolsRemoved, (actual.toolsRemoved ?? []).map((t) => t.name));
    } else if (actual.role === "user" && got.role === "user") {
      const actualText = textOf(actual.content);
      const gotText = got.blocks.map((b) => (b.type === "text" ? b.text : "")).join("");
      assert.equal(gotText, actualText, `user message ${String(i)} text matches provider exactly`);
    } else if (actual.role === "assistant" && got.role === "assistant") {
      assert.equal(got.stopReason, actual.stopReason);
      const actualCalls = actual.content.filter((b) => b.type === "toolCall").map((b) => b.name);
      const gotCalls = got.blocks.filter((b) => b.type === "toolCall").map((b) => b.name);
      assert.deepEqual(gotCalls, actualCalls);
    } else if (actual.role === "toolResult" && got.role === "toolResult") {
      assert.equal(got.toolCallId, actual.toolCallId);
      assert.equal(got.toolName, actual.toolName);
      assert.equal(got.isError, actual.isError);
      const actualText = textOf(actual.content);
      const gotText = got.blocks.map((b) => (b.type === "text" ? b.text : "")).join("");
      assert.equal(gotText, actualText, `toolResult ${String(i)} text matches provider exactly`);
    }
  }
}

function textOf(content: Message["content"]): string {
  if (typeof content === "string") return content;
  return content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
}
