import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { fauxAssistantMessage, fauxToolCall, type Message, type ToolResultMessage } from "@earendil-works/pi-ai";
import { UserEntry } from "@earendil-works/pi-durable";
import type { ChatToolsOptions } from "../chat-tools/index.ts";
import { callingTools, roomWith, searchesToGoOn, startAgentRig } from "../testing/index.ts";
import { COMPACTION_REMINDER } from "./durable.ts";
import { matchIn, type Readable, showEntries } from "./entry-text.durable.ts";
import { type OlderEntries, searchHistory } from "./index.ts";
import { type SearchedSession, searchSessions } from "./session.durable.ts";

const timeout = 60_000;

test("history searches and reads pre-compaction session entries and injects the compaction reminder", { timeout }, async (t) => {
  const seenRequests: (readonly Message[])[] = [];
  const toolResults: { name: string; isError: boolean; text: string }[] = [];
  let searchHitRef: string | undefined;

  const script = (messages: readonly Message[]) => {
    // Pi's built-in CompactionTask calls the model with a system prompt asking for a summary.
    const system = messages[0]?.role === "system" ? textOf(messages[0].content) : "";
    if (system.includes("context summarization assistant")) {
      return fauxAssistantMessage("## Goal\nCompacted earlier work (specific details omitted).");
    }

    seenRequests.push(messages);
    const userCount = messages.filter((m) => m.role === "user").length;
    const recentResults = resultsAfterLastUser(messages);
    for (const result of recentResults.slice(toolResults.length === 0 ? 0 : recentResults.length - 1)) {
      if (recentResults.length > 0 && result === recentResults.at(-1)) {
        toolResults.push({ name: result.toolName, isError: result.isError, text: textOf(result.content) });
      }
    }

    const lastUser = messages.findLast((m) => m.role === "user");
    const lastText = lastUser === undefined ? "" : textOf(lastUser.content);

    // Turn 1: run bash printing a unique pre-compaction needle.
    if (lastText.includes("RUN_NEEDLE")) {
      if (recentResults.length === 0) {
        return fauxAssistantMessage([fauxToolCall("bash", { command: "printf 'SECRET_NEEDLE_7741\\n'" }, { id: "call-bash" })], {
          stopReason: "toolUse",
        });
      }
      return fauxAssistantMessage("Ran the check.");
    }

    // Turn 2: filler turn that grows the context past the small test contextWindow on the next turn.
    if (lastText.includes("FILLER_ONE")) {
      return fauxAssistantMessage(`Acknowledged filler one. ${"alpha ".repeat(4_500)}`);
    }

    // Turn 3 (after compaction): search for the needle, expand around the hit, and read right before compaction.
    if (lastText.includes("RECALL_NOW")) {
      if (recentResults.length === 0) {
        return fauxAssistantMessage(
          [fauxToolCall("history", { action: "search", query: "SECRET_NEEDLE_7741" }, { id: "call-search" })],
          { stopReason: "toolUse" },
        );
      }
      if (recentResults.length === 1) {
        const searchOut = textOf(recentResults[0]!.content);
        const match = /\[(e\d+)\]/.exec(searchOut);
        searchHitRef = match?.[1];
        assert.ok(searchHitRef, `expected pre-compaction entry ref in:\n${searchOut}`);
        return fauxAssistantMessage(
          [fauxToolCall("history", { action: "read", ref: searchHitRef, limit: 6 }, { id: "call-read-ref" })],
          { stopReason: "toolUse" },
        );
      }
      if (recentResults.length === 2) {
        return fauxAssistantMessage([fauxToolCall("history", { action: "read", limit: 6 }, { id: "call-read-compact" })], {
          stopReason: "toolUse",
        });
      }
      return fauxAssistantMessage(`Recovered via ${searchHitRef}.`);
    }

    return fauxAssistantMessage(`Fallback (${userCount}).`);
  };

  // Small context window forces Pi's default compaction policy (reserve=16384, keepRecent=20000) to compact on Turn 3.
  const rig = await startAgentRig(t, {
    script,
    contextWindow: 40_000,
    tokensPerSecond: 1_000_000,
    tokenSize: { min: 5_000, max: 10_000 },
  });

  await rig.receiptOn(await rig.say("RUN_NEEDLE"));
  await rig.receiptOn(await rig.say(`FILLER_ONE ${"beta ".repeat(10_000)}`));
  await rig.receiptOn(await rig.say(`RECALL_NOW ${"gamma ".repeat(6_000)}`));

  // Verify compaction actually happened and the post-compaction request carried the reminder (without the raw needle).
  const recallRequest = seenRequests.find((msgs) => {
    const last = msgs.findLast((m) => m.role === "user");
    return last !== undefined && textOf(last.content).includes("RECALL_NOW");
  });
  assert.ok(recallRequest, "expected Turn 3 request");
  const compactionUser = recallRequest.find(
    (m) => m.role === "user" && textOf(m.content).includes("The conversation history before this point was compacted"),
  );
  assert.ok(compactionUser, "expected Pi compaction summary in Turn 3 request");
  assert.ok(textOf(compactionUser.content).includes(COMPACTION_REMINDER.trim()), "expected history reminder appended to compaction summary");
  assert.equal(
    recallRequest.some((m) => textOf(m.content).includes("SECRET_NEEDLE_7741")),
    false,
    "pre-compaction bash needle should no longer be in live model context",
  );

  // Verify the three history tool calls succeeded and surfaced the pre-compaction bash output.
  const searchResult = toolResults.find((r) => r.name === "history" && r.text.includes("Matches for"));
  assert.ok(searchResult && !searchResult.isError, JSON.stringify(toolResults));
  assert.ok(searchResult.text.includes("[pre-compaction]"), searchResult.text);
  assert.ok(searchResult.text.includes("SECRET_NEEDLE_7741"), searchResult.text);

  const aroundResult = toolResults.find((r) => r.name === "history" && r.text.includes("<-- match"));
  assert.ok(aroundResult && !aroundResult.isError, JSON.stringify(toolResults));
  assert.ok(aroundResult.text.includes("SECRET_NEEDLE_7741"), aroundResult.text);

  const beforeCompactResult = toolResults.find((r) => r.name === "history" && r.text.includes("before compaction"));
  assert.ok(beforeCompactResult && !beforeCompactResult.isError, JSON.stringify(toolResults));
  assert.ok(beforeCompactResult.text.includes("SECRET_NEEDLE_7741"), beforeCompactResult.text);
});

test("history searches across threads and rooms, reads around sparse chat seqs, and respects admin vs non-admin visibility", { timeout }, async (t) => {
  // Scout is the first agent on the roster (admin).
  let roomMsgRef: string | undefined;
  const scoutScript = (messages: readonly Message[]) => {
    const recent = resultsAfterLastUser(messages);
    const last = messages.findLast((m) => m.role === "user");
    const lastText = last === undefined ? "" : textOf(last.content);

    if (lastText.includes("SEED_OTHER_THREAD")) {
      return fauxAssistantMessage("Noted: backup server is cashmoney-99.");
    }
    if (lastText.includes("SEARCH_EVERYTHING")) {
      if (recent.length === 0) {
        return fauxAssistantMessage(
          [
            fauxToolCall("history", { action: "search", query: "cashmoney-99", all: true }, { id: "c-all" }),
            fauxToolCall("history", { action: "search", query: "secret-quartz", in: "#secret" }, { id: "c-secret" }),
            fauxToolCall("thread", { action: "list", to: "#secret" }, { id: "c-list-secret" }),
          ],
          { stopReason: "toolUse" },
        );
      }
      if (recent.length === 3) {
        const secretOut = textOf(recent[1]!.content);
        const match = /\[(th_[0-9a-z]{12}#m\d+)\]/.exec(secretOut);
        roomMsgRef = match?.[1];
        assert.ok(roomMsgRef, `expected chat message ref in:\n${secretOut}`);
        return fauxAssistantMessage(
          [fauxToolCall("history", { action: "read", ref: roomMsgRef, limit: 3 }, { id: "c-read-msg" })],
          { stopReason: "toolUse" },
        );
      }
      const readOut = textOf(recent[3]!.content);
      return fauxAssistantMessage(`FOUND:${textOf(recent[0]!.content).includes("cashmoney-99")}:${readOut.includes("before-quartz") && readOut.includes("after-quartz")}:${textOf(recent[2]!.content).includes("Threads in the room #secret")}`);
    }
    return fauxAssistantMessage("ok");
  };

  const scout = await startAgentRig(t, { name: "scout", script: scoutScript, tokensPerSecond: 1_000_000 });

  // Second agent (maya) and third agent (rex) are non-admins.
  const maya = await scout.chat.agent("maya");
  const rexModel = callingTools(
    [
      [
        { name: "history", args: { action: "search", query: "secret-quartz", all: true } },
        { name: "history", args: { action: "search", query: "secret-quartz", in: "#secret" } },
      ],
    ],
    "Checked.",
  );
  const rex = await startAgentRig(t, {
    name: "rex",
    chat: scout.chat,
    script: rexModel.script,
    tokensPerSecond: 1_000_000,
  });

  // Create #secret with only you and maya (neither scout nor rex is in it), with interleaved messages so seq is sparse.
  const secret = await roomWith(t, scout.chat, "secret", [maya.you]);
  await scout.say("before-quartz", secret.pinned.id);
  const otherThread = await scout.newThread("Other");
  await scout.receiptOn(await scout.say("SEED_OTHER_THREAD", otherThread.id));
  await scout.say("middle secret-quartz target", secret.pinned.id);
  await scout.say("noise in other thread", otherThread.id);
  await scout.say("after-quartz", secret.pinned.id);

  // Admin scout searches its other thread (`all: true`), searches `#secret` it isn't in, lists `#secret`, and reads around the hit.
  const mainThread = await scout.newThread("Main");
  await scout.receiptOn(await scout.say("SEARCH_EVERYTHING", mainThread.id));
  const replies = await scout.replies(mainThread.id);
  assert.equal(replies.at(-1)?.text, "FOUND:true:true:true");

  // Non-admin rex sees nothing from #secret via `all: true` and is refused on `in: "#secret"`.
  await rex.receiptOn(await rex.say("try reading secret"));
  const [allRes, secretRes] = rexModel.answers;
  assert.ok(allRes !== undefined && secretRes !== undefined, JSON.stringify(rexModel.answers));
  assert.equal(allRes.isError, false);
  assert.ok(allRes.text.includes("No matches"), allRes.text);
  assert.equal(secretRes.isError, true);
  assert.equal(secretRes.text.includes("secret-quartz"), false);
});

test("history takes a query with no action, a thread ID as ref, an empty before, and ref with before, and refuses a thread ID as before", { timeout }, async (t) => {
  let otherThreadId = "";
  const results: { isError: boolean; text: string }[] = [];
  const script = (messages: readonly Message[]) => {
    const recent = resultsAfterLastUser(messages);
    const last = messages.findLast((m) => m.role === "user");
    if (last === undefined || !textOf(last.content).includes("TRY_SHAPES")) return fauxAssistantMessage("Noted.");
    const calls = [
      () => ({ query: "plum-4417" }),
      () => ({ query: "plum-4417", all: true }),
      () => ({ action: "read", ref: otherThreadId }),
      () => ({ action: "read", ref: /\[(e\d+)\]/.exec(textOf(recent[0]!.content))?.[1] ?? "", before: "" }),
      () => ({ action: "read", before: otherThreadId }),
      () => ({ action: "read", ref: otherThreadId, before: `e${entryAfterSeed(textOf(recent[2]!.content))}` }),
      () => ({ action: "read", ref: `${otherThreadId}#e1`, before: "th_000000000000#e9" }),
    ];
    const next = calls[recent.length];
    if (next !== undefined) {
      return fauxAssistantMessage([fauxToolCall("history", next(), { id: `call-${recent.length}` })], { stopReason: "toolUse" });
    }
    results.push(...recent.map((result) => ({ isError: result.isError, text: textOf(result.content) })));
    return fauxAssistantMessage("Done.");
  };

  const rig = await startAgentRig(t, { script, tokensPerSecond: 1_000_000 });
  const other = await rig.newThread("Other");
  otherThreadId = other.id;
  await rig.receiptOn(await rig.say("seed plum-4417 elsewhere", other.id));
  await rig.receiptOn(await rig.say("TRY_SHAPES plum-4417"));

  const [here, everywhere, thread, around, stepBack, both, twoThreads] = results;
  assert.ok(here && !here.isError && here.text.includes("Matches for"), JSON.stringify(results));
  assert.equal(here.text.includes(otherThreadId), false, here.text);
  assert.ok(everywhere && !everywhere.isError && everywhere.text.includes(otherThreadId), JSON.stringify(results));
  assert.ok(thread && !thread.isError && thread.text.includes("seed plum-4417 elsewhere"), JSON.stringify(results));
  assert.equal(thread.text.includes("TRY_SHAPES"), false, thread.text);
  assert.ok(around && !around.isError && around.text.includes("<-- match"), JSON.stringify(results));
  assert.ok(stepBack && stepBack.isError, JSON.stringify(results));
  assert.ok(both && !both.isError && both.text.includes("seed plum-4417 elsewhere"), JSON.stringify(results));
  assert.equal(both.text.includes("Noted."), false, both.text);
  assert.ok(twoThreads?.isError && twoThreads.text.includes("different threads"), JSON.stringify(results));
});

test("history search across sessions returns the newest matches first, whichever thread is older", { timeout }, async (t) => {
  const model = callingTools([[{ name: "history", args: { query: "kelp-8810", all: true, limit: 2 } }]]);
  const rig = await startAgentRig(t, {
    script: (messages, home) => {
      const last = messages.findLast((m) => m.role === "user");
      return last !== undefined && textOf(last.content).includes("SEARCH_NOW") ? model.script(messages, home) : fauxAssistantMessage("Noted.");
    },
    tokensPerSecond: 1_000_000,
  });
  const old = await rig.newThread("Old and busy");
  await rig.receiptOn(await rig.say("first kelp-8810", old.id));
  const recent = await rig.newThread("New and quiet");
  await rig.receiptOn(await rig.say("second kelp-8810", recent.id));
  await rig.receiptOn(await rig.say("third kelp-8810", old.id));
  const asking = await rig.newThread("Asking");
  await rig.receiptOn(await rig.say("SEARCH_NOW", asking.id));

  const text = model.answers[0]?.text ?? "";
  const session = text.slice(text.indexOf("Session history"), text.indexOf("Chat messages"));
  assert.deepEqual([...session.matchAll(/(first|second|third) kelp-8810/g)].map(([, which]) => which), ["third", "second"], text);
});

test("following the calls a history search gives shows every older match once, newest first, from sessions and from chat", { timeout }, async (t) => {
  const pages: string[] = [];
  const rig = await startAgentRig(t, {
    script: (messages) => {
      const last = messages.findLast((m) => m.role === "user");
      if (last === undefined || !textOf(last.content).includes("SEARCH_NOW")) return fauxAssistantMessage("Noted.");
      const results = resultsAfterLastUser(messages).map((result) => textOf(result.content));
      const next = [{ query: "kelp-8810", all: true, limit: 2 }, ...results.flatMap(searchesToGoOn)][results.length];
      if (next !== undefined) {
        return fauxAssistantMessage([fauxToolCall("history", next, { id: `call-${results.length}` })], { stopReason: "toolUse" });
      }
      pages.push(...results);
      return fauxAssistantMessage("Done.");
    },
    tokensPerSecond: 1_000_000,
  });
  const threads = [await rig.newThread("One"), await rig.newThread("Two")];
  for (const [index, thread] of [0, 1, 1, 0, 1].entries()) {
    await rig.receiptOn(await rig.say(`${index + 1}: kelp-8810`, threads[thread]!.id));
  }
  await rig.receiptOn(await rig.say("SEARCH_NOW", (await rig.newThread("Asking")).id));

  const found = (heading: string): string[] =>
    pages.flatMap((page) => page.split("\n\n").filter((section) => section.startsWith(heading)))
      .flatMap((section) => [...section.matchAll(/(\d): kelp-8810/g)].map(([, which]) => which!));
  assert.deepEqual(found("Session history"), ["5", "4", "3", "2", "1"], pages.join("\n---\n"));
  assert.deepEqual(found("Chat messages"), ["5", "4", "3", "2", "1"], pages.join("\n---\n"));
});

test("a page of matches too long for the model to be shown whole ends early, with the calls that go on from what it shows", { timeout }, async (t) => {
  const wide = "界".repeat(240);
  const pages: string[] = [];
  const rig = await startAgentRig(t, {
    script: (messages) => {
      const last = messages.findLast((m) => m.role === "user");
      if (last === undefined || !textOf(last.content).includes("SEARCH_NOW")) return fauxAssistantMessage("Noted.");
      const results = resultsAfterLastUser(messages).map((result) => textOf(result.content));
      const next = [{ query: "kelp", all: true, limit: 50 }, ...results.flatMap(searchesToGoOn)][results.length];
      if (next !== undefined) {
        return fauxAssistantMessage([fauxToolCall("history", next, { id: `call-${results.length}` })], { stopReason: "toolUse" });
      }
      pages.push(...results);
      return fauxAssistantMessage("Done.");
    },
    tokensPerSecond: 1_000_000,
    contextWindow: 200_000,
  });
  const newestFirst: string[] = [];
  for (let each = 1; each <= 35; each += 1) {
    await rig.receiptOn(await rig.say(`${each}: kelp ${wide}`));
    newestFirst.unshift(String(each));
  }
  await rig.receiptOn(await rig.say("SEARCH_NOW", (await rig.newThread("Asking")).id));

  const found = (heading: string): string[] =>
    pages.flatMap((page) => page.split("\n\n").filter((section) => section.startsWith(heading)))
      .flatMap((section) => [...section.matchAll(/(\d+): kelp/g)].map(([, which]) => which!));
  const [first = ""] = pages;
  assert.equal(searchesToGoOn(first).length, 2, first);
  assert.deepEqual(found("Session history"), newestFirst);
  assert.deepEqual(found("Chat messages"), newestFirst);
});

test("a search that stops at the most entries it reads of a session goes on from there, repeating and missing no match", async () => {
  // Session "b" is read to the most entries, just when the next match is one of session "a" at the entry before.
  const older = { id: 5, text: "kelp in b" };
  const boundary = { id: 6, text: "kelp in a" };
  const filler = Array.from({ length: 4_001 }, (_, index) => ({ id: 7 + index, text: "nothing" }));
  const sessions = [sessionOf("a", [boundary]), sessionOf("b", [older, ...filler])];

  const first = await searchSessions(sessions, ["kelp"], undefined, 5, BACKGROUND_CONTEXT);
  assert.equal(first.older?.kind, "unsearched");
  const second = await searchSessions(sessions, ["kelp"], first.older.entryId, 5, BACKGROUND_CONTEXT);
  assert.equal(second.older, undefined);
  assert.deepEqual([...first.hits, ...second.hits].map((hit) => hit.entryId), [boundary.id, older.id]);
});

test("a search that loses chat keeps what it found, and says where to go on from", async () => {
  const lost = new AbortController();
  const message = { seq: 10, threadId: "th_000000000000", channelId: "ch_none", sentAt: 1, text: "kelp in chat", author: { name: "maya" } };
  let answers: unknown[][] = [];
  const live = {
    self: { id: "mb_none" },
    lost: lost.signal,
    chat: {
      channels: () => [],
      readOnlyChannels: () => [],
      async search() {
        const next = answers.shift();
        if (next !== undefined) return next;
        lost.abort();
        throw new Error("lost");
      },
    },
  };
  const search = async (older: OlderEntries | undefined): Promise<string> => {
    const found = await searchHistory(
      { chat: () => live } as unknown as ChatToolsOptions,
      { threadId: message.threadId, channelId: message.channelId },
      { query: "kelp" },
      undefined,
      async () => ({ hits: [], older }),
    );
    return "text" in found ? found.text : found.problem;
  };

  answers = [[{ message, threadName: null }]];
  const afterAPage = await search(undefined);
  assert.ok(afterAPage.includes("kelp in chat"), afterAPage);
  assert.deepEqual(searchesToGoOn(afterAPage), [{ query: "kelp", before: "th_000000000000#m10" }]);

  const beforeAnything = await search({ kind: "unsearched", threadId: message.threadId, entryId: 7 });
  assert.deepEqual(searchesToGoOn(beforeAnything), [{ query: "kelp", before: "e7" }], beforeAnything);
});

test("reading a hit shows a match far into a long entry, with the calls that show the rest of it, and what is around it in short", { timeout }, async (t) => {
  // The first word searched for is also at the start, far from where both are.
  const command = "echo kelp log; seq -f 'line %g of a log too long for one read' 1 300; echo kelp count: 7741; seq -f 'line %g of a log too long for one read' 301 700";
  const search = { query: "kelp 7741" };
  const answers: string[] = [];
  const rig = await startAgentRig(t, {
    script: (messages) => {
      const last = textOf(messages.findLast((m) => m.role === "user")?.content ?? "");
      const results = resultsAfterLastUser(messages).map((result) => textOf(result.content));
      const call = (name: string, args: Parameters<typeof fauxToolCall>[1]) =>
        fauxAssistantMessage([fauxToolCall(name, args, { id: `call-${results.length}` })], { stopReason: "toolUse" });
      if (last.includes("PRINT_LONG") && results.length === 0) return call("bash", { command });
      if (last.includes("SEARCH_FIRST") && results.length === 0) return call("history", search);
      if (!last.includes("OPEN_IT")) return fauxAssistantMessage("Noted.");
      const [found, read] = results;
      if (found === undefined) return call("history", search);
      if (read === undefined) return call("history", { action: "read", ref: /\[([^\]]+)\][^\n]* tool bash/.exec(found)?.[1] ?? "" });
      const next = results.length === 2 ? readToGoOn("before", read) : readToGoOn("after", results.at(-1)!);
      if (next !== undefined) return call("history", next);
      answers.push(...results);
      return fauxAssistantMessage("Done.");
    },
    tokensPerSecond: 1_000_000,
    contextWindow: 200_000,
  });
  for (const text of ["PRINT_LONG", "SEARCH_FIRST", "OPEN_IT"]) await rig.receiptOn(await rig.say(text));

  const [, read = "", ...rest] = answers;
  assert.ok(read.includes("\nkelp count: 7741\n"), read);
  const parts = rest.map((text) => /<-- match\n(?:\(\d+ characters before this.*\n)?([^]*?)\n(?:\(\d+ characters after this|\nEarlier entries)/.exec(text)?.[1]);
  const lines = Array.from({ length: 700 }, (_, index) => `line ${index + 1} of a log too long for one read`);
  assert.equal(parts.join(""), ["kelp log", ...lines.slice(0, 300), "kelp count: 7741", ...lines.slice(300)].join("\n"), "the calls that show the rest miss nothing");
  assert.ok(read.includes("SEARCH_FIRST") && read.includes("kelp 7741"), read);
  assert.equal(read.includes("Matches for"), false, read);
});

test("reading a hit shows the place where the words are closest together, and all of them when they fit in one read", () => {
  const read = (text: string): string => {
    const entry = entryOf(1, text);
    const from = matchIn(entry, ["pin", "threads"])?.from ?? 0;
    return showEntries([entry], { entryId: 1, from }, (id) => `e${id}`).text;
  };
  const passed = "ok - a reply is posted once\n";
  const log = `ok - pin\n${passed.repeat(430)}ok - threads\n${passed.repeat(430)}not ok 901 - pin threads\n${passed.repeat(430)}`;
  assert.ok(read(log).includes("not ok 901 - pin threads"), read(log));

  const apart = read(`${passed.repeat(430)}FIRST pin\n${"-".repeat(9_000)}\nLAST threads\n${passed.repeat(430)}`);
  assert.ok(apart.includes("FIRST pin") && apart.includes("LAST threads"), apart);
});

test("following the calls a read gives shows the newer entries that didn't fit in it", { timeout }, async (t) => {
  const pages: string[] = [];
  const rig = await startAgentRig(t, {
    script: (messages) => {
      const last = messages.findLast((m) => m.role === "user");
      if (last === undefined || !textOf(last.content).includes("OPEN_IT")) return fauxAssistantMessage("Noted.");
      const [found, ...reads] = resultsAfterLastUser(messages).map((result) => textOf(result.content));
      const call = (args: Parameters<typeof fauxToolCall>[1]) =>
        fauxAssistantMessage([fauxToolCall("history", args, { id: `call-${reads.length}-${found === undefined}` })], { stopReason: "toolUse" });
      if (found === undefined) return call({ query: "kelp-1" });
      const ref = (reads.length === 0 ? /\[(e[^\]]+)\]/ : /ref: "(e\d+)", limit: 11 /).exec(reads.at(-1) ?? found)?.[1];
      if (ref !== undefined && reads.length < 6) return call({ action: "read", ref, limit: 11 });
      pages.push(...reads);
      return fauxAssistantMessage("Done.");
    },
    tokensPerSecond: 1_000_000,
    contextWindow: 200_000,
  });
  for (let each = 1; each <= 6; each += 1) await rig.receiptOn(await rig.say(`kelp-${each} ${"界".repeat(12_000)}`));
  await rig.receiptOn(await rig.say("OPEN_IT"));

  const shown = (text: string): string[] => ["1", "2", "3", "4", "5", "6"].filter((each) => text.includes(`kelp-${each} 界`));
  const [first = ""] = pages;
  assert.ok(shown(first).includes("1") && !shown(first).includes("6"), first);
  assert.deepEqual(shown(pages.join("\n")), ["1", "2", "3", "4", "5", "6"], pages.join("\n---\n"));
});

test("a read of many long entries keeps the one it opens, within what a tool can show the model", () => {
  const entries = Array.from({ length: 50 }, (_, index) => entryOf(index + 1, `${index + 1}: ${"界".repeat(12_000)}`));
  const read = showEntries(entries, { entryId: 40, from: 0 }, (id) => `e${id}`);
  assert.ok(read.text.includes("40: 界"));
  assert.ok(Buffer.byteLength(read.text) < 48 * 1024, `${Buffer.byteLength(read.text)} bytes`);
  assert.ok(read.leftOutEarlier && read.text.startsWith(`[e${read.oldestId}]`), "says where to read on from");
});

test("history marks tool calls on an interrupted assistant turn as not run", { timeout }, async (t) => {
  let readOut = "";
  const script = (messages: readonly Message[]) => {
    const recent = resultsAfterLastUser(messages);
    const last = messages.findLast((m) => m.role === "user");
    const lastText = last === undefined ? "" : textOf(last.content);
    if (lastText.includes("ABORT_WITH_CALL")) {
      return fauxAssistantMessage([fauxToolCall("bash", { command: "echo never-ran" }, { id: "call-aborted" })], {
        stopReason: "aborted",
      });
    }
    if (lastText.includes("READ_HISTORY")) {
      if (recent.length === 0) {
        return fauxAssistantMessage([fauxToolCall("history", { action: "read", limit: 10 }, { id: "call-read" })], {
          stopReason: "toolUse",
        });
      }
      readOut = textOf(recent[0]!.content);
      return fauxAssistantMessage("Read.");
    }
    return fauxAssistantMessage("ok");
  };

  const rig = await startAgentRig(t, { script, tokensPerSecond: 1_000_000 });
  await rig.receiptOn(await rig.say("ABORT_WITH_CALL"));
  await rig.receiptOn(await rig.say("READ_HISTORY"));

  assert.match(readOut, /not run/i);
  assert.ok(readOut.includes("bash"), readOut);
});

/** A session to search that holds a message from a person for each of `messages`, oldest first. */
function sessionOf(threadId: string, messages: readonly { id: number; text: string }[]): SearchedSession {
  const entries = messages.map(({ id, text }) => ({ id, kind: UserEntry.kind, model: [{ role: "user", content: text, timestamp: id }] })).reverse();
  const conversation = {
    async entries(query: { maxEntryId?: number }, limit: number, cursor: number | undefined) {
      const left = entries.filter(({ id }) => id <= Math.min(query.maxEntryId ?? Infinity, cursor ?? Infinity));
      const items = left.slice(0, limit);
      return { items, next: left.length > limit ? items.at(-1)!.id - 1 : undefined };
    },
  };
  return { threadId, label: threadId, conversation: conversation as unknown as SearchedSession["conversation"] };
}

/** A message from a person, as a read of a session gets it. */
function entryOf(id: number, text: string): Readable {
  const message = { role: "user", content: text, timestamp: id } as const;
  return { entry: { id, kind: UserEntry.kind, model: [message] } as unknown as Readable["entry"], read: { kind: "user", message } };
}

/** The arguments of the call that a read gives for what is before or after the part of an entry it shows, if there is any. */
function readToGoOn(side: "before" | "after", read: string): { action: string; ref: string; limit: number } | undefined {
  const ref = new RegExp(`${side} this: history\\(\\{ action: "read", ref: "([^"]+)", limit: 1 \\}\\)`).exec(read)?.[1];
  return ref === undefined ? undefined : { action: "read", ref, limit: 1 };
}

/** The entry ID of the assistant's reply in a read of a session, which follows the message it replied to. */
function entryAfterSeed(read: string): string {
  return /#e(\d+)\][^\n]*\n(?=Noted\.)/.exec(read)?.[1] ?? "";
}

function resultsAfterLastUser(messages: readonly Message[]): ToolResultMessage[] {
  const results: ToolResultMessage[] = [];
  for (const message of messages.toReversed()) {
    if (message.role === "user") break;
    if (message.role === "toolResult") results.unshift(message);
  }
  return results;
}

function textOf(content: Message["content"] | ToolResultMessage["content"]): string {
  if (typeof content === "string") return content;
  return content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
}
