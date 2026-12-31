import assert from "node:assert/strict";
import { readFileSync, renameSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fauxAssistantMessage, type Message } from "@earendil-works/pi-ai";
import { applySqliteMigrations, SQLITE_MIGRATIONS } from "@earendil-works/pi-durable/storage/sqlite";
import { openNodeSqliteDatabase } from "@earendil-works/pi-durable/storage/sqlite/node";
import { migrationCopy } from "../../lib/migration/node.ts";
import { tempDir, useRuntimeDir } from "../../lib/testing/index.ts";
import { homePaths } from "../home/index.ts";
import { AGENT_STORAGE } from "./storage.ts";
import { startAgent } from "../index.ts";
import { closeAfter, connectAgent, fauxModels, SCOUT, type Script, writeStorageOf } from "../testing/index.ts";

const timeout = 30_000;

/** Pi's storage as Pi 1.0 left it: at the first version of Pi's schema, which Pi keeps unchanged in its history. */
async function leaveStorageOfPi1(database: string): Promise<void> {
  const db = await openNodeSqliteDatabase(database);
  try {
    await applySqliteMigrations(db, SQLITE_MIGRATIONS.slice(0, 1));
  } finally {
    await db.close();
  }
}

test("storage from before 3.1.0 is refused untouched, naming the release to update through, and the agent starts fresh without it", { timeout }, async (t) => {
  useRuntimeDir(t);
  const home = tempDir(t, "home");
  const { database } = homePaths(home);
  await leaveStorageOfPi1(database);
  const before = readFileSync(database);
  const start = () => startAgent({ home, name: SCOUT, ...fauxModels({ home }) });

  // An agent that starts all the same is closed, so that the test fails and doesn't hang.
  await assert.rejects(
    start().then((agent) => agent.close()),
    (error: Error) => error.message.includes(database) && error.message.includes(`shrimpy update ${AGENT_STORAGE.oldest.release}`),
  );

  assert.deepEqual(readFileSync(database), before, "the storage is as it was");
  renameSync(database, `${database}.archived`);
  closeAfter(t, await start());
});

test("storage 3.0.0 made and 3.1.0 left is copied aside and migrated, its session keeps what was said and done in it, and takes a new turn", { timeout }, async (t) => {
  useRuntimeDir(t);
  const home = tempDir(t, "home");
  const database = writeStorageOf(home, "3.1.0-from-3.0.0");
  const shown: Message[][] = [];
  const script: Script = (messages) => {
    shown.push([...messages]);
    return fauxAssistantMessage("It listed two lines.");
  };
  closeAfter(t, await startAgent({ home, name: SCOUT, ...fauxModels({ home, script }) }));

  const copy = new DatabaseSync(migrationCopy(database), { readOnly: true });
  const kept = copy.prepare("SELECT version FROM shrimpy_storage").get() as { version: number };
  assert.equal(kept.version, 6, "the copy is the storage as 3.1.0 left it");
  copy.close();

  const connection = await connectAgent(t, home);
  const [summary, ...others] = await connection.sessions();
  assert.ok(summary !== undefined && others.length === 0, "the one session it had");
  const session = await connection.attach(summary.threadId);
  const { items } = session.view;
  assert.deepEqual(
    items.map((item) => item.type),
    ["user", "assistant", "tool", "assistant", "user", "assistant"],
  );
  const [asked, , listing, answer, thanks] = items;
  assert.ok(asked?.type === "user" && asked.text.endsWith("\nWhich files are in your home?"));
  assert.ok(listing?.type === "tool" && listing.name === "bash" && listing.output === "listing the work directory\ndone\n");
  assert.ok(answer?.type === "assistant" && answer.text.startsWith("The command finished."));
  assert.ok(thanks?.type === "user" && thanks.text.endsWith("\nThanks, that is all."));

  const beforeRequests = await session.requests({ limit: 10 });
  assert.equal(beforeRequests.items.length, 3, "all three requests 3.0.0 captured survived migration");
  assert.ok(beforeRequests.items.every((item) => item.captured));
  const migratedDetail = await session.request({ id: beforeRequests.items[0]!.id });
  assert.ok(migratedDetail !== null && migratedDetail.summary.captured);

  const { submission } = await session.steer("What did the listing say?");
  const settled = await session.wait(submission);
  assert.deepEqual(settled, { status: "answered", text: "It listed two lines." });
  const afterRequests = await session.requests({ limit: 10 });
  assert.equal(afterRequests.items.length, 4, "new turn appends a captured request onto migrated storage");
  const [given, ...more] = shown;
  assert.ok(given !== undefined && more.length === 0, "the new turn made one request");
  assert.deepEqual(
    given.filter((message) => message.role !== "system").map((message) => message.role),
    ["user", "assistant", "toolResult", "assistant", "user", "assistant", "user"],
    "the model is given the session's history before the new question",
  );
});

test("migrates 3.1.0 storage with a backup while preserving session history and taking new turns", { timeout }, async (t) => {
  useRuntimeDir(t);
  const home = tempDir(t, "home");
  const database = writeStorageOf(home, "3.1.0");
  const shown: Message[][] = [];
  const script: Script = (messages) => {
    shown.push([...messages]);
    return fauxAssistantMessage("It listed two lines.");
  };
  closeAfter(t, await startAgent({ home, name: SCOUT, ...fauxModels({ home, script }) }));

  const copy = new DatabaseSync(migrationCopy(database), { readOnly: true });
  const kept = copy.prepare("SELECT version FROM shrimpy_storage").get() as { version: number };
  assert.equal(kept.version, 6, "backup preserves the 3.1.0 schema version");
  copy.close();

  const connection = await connectAgent(t, home);
  const [summary, ...others] = await connection.sessions();
  assert.ok(summary !== undefined && others.length === 0, "existing session is preserved");
  const session = await connection.attach(summary.threadId);
  assert.deepEqual(
    session.view.items.map((item) => item.type),
    ["user", "assistant", "tool", "assistant", "user", "assistant"],
  );

  const { submission } = await session.steer("What did the listing say?");
  assert.deepEqual(await session.wait(submission), { status: "answered", text: "It listed two lines." });
  assert.deepEqual(
    shown[0]?.filter((message) => message.role !== "system").map((message) => message.role),
    ["user", "assistant", "toolResult", "assistant", "user", "assistant", "user"],
    "model receives prior session history before the new question",
  );
});

