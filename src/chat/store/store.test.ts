import assert from "node:assert/strict";
import { existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import type { Member } from "../../contracts/chat/index.ts";
import { migrationCopy } from "../../lib/migration/node.ts";
import { stopAfter, tempDir } from "../../lib/testing/index.ts";
import { agent, openTestStore, person, reportToStderr, writeStoreOf } from "../testing/index.ts";
import { type ChannelRecord, type Change, CHAT_FORMAT, type ChatFormat, openStore, type Store, type Transaction } from "./index.ts";

function openDm(tx: Transaction, first: Member, second: Member): ChannelRecord {
  tx.saveMember(first);
  tx.saveMember(second);
  return tx.createDirectChannel(first, second);
}

/** A thread of a new DM between `first` and `second`, made at `now`. */
function threadOfDm(tx: Transaction, first: Member, second: Member, now = 1000): string {
  return tx.addThread(openDm(tx, first, second).id, null, now).id;
}

function post(tx: Transaction, threadId: string, author: Member, text: string, sentAt = 2000) {
  return tx.appendMessage({
    threadId,
    authorId: author.id,
    text,
    sentAt,
    mentions: [],
    preview: text,
  });
}

test("threads updated in the same millisecond are listed in the order of their messages", (t) => {
  const { store } = openTestStore(t);
  const zach = person("Zach");
  store.transaction((tx) => {
    const channel = openDm(tx, zach, agent("Shrimpy"));
    const main = tx.addThread(channel.id, null, 1000).id;
    const side = tx.addThread(channel.id, "side", 1000).id;

    post(tx, side, zach, "first", 5000);
    post(tx, main, zach, "second", 5000);
    assert.deepEqual(
      tx.threadsIn(channel.id).map((thread) => thread.id),
      [main, side],
    );

    post(tx, side, zach, "third", 5000);
    assert.deepEqual(
      tx.threadsIn(channel.id).map((thread) => thread.id),
      [side, main],
    );
  });
});

test("an older clock reading does not make a thread look older", (t) => {
  const { store } = openTestStore(t);
  store.transaction((tx) => {
    const threadId = threadOfDm(tx, person("Zach"), agent("Shrimpy"));
    post(tx, threadId, person("Zach"), "later", 5000);
    post(tx, threadId, person("Zach"), "earlier", 4000);

    assert.equal(tx.thread(threadId)?.updatedAt, 5000);
  });
});

test("a transaction that fails leaves nothing behind and tells nobody", (t) => {
  const { store } = openTestStore(t);
  const heard: Change[] = [];
  store.subscribe((change) => heard.push(change));
  const zach = person("Zach");

  assert.throws(
    () =>
      store.transaction((tx) => {
        post(tx, threadOfDm(tx, zach, agent("Shrimpy")), zach, "never kept");
        throw new Error("changed my mind");
      }),
    /changed my mind/,
  );

  store.transaction((tx) => {
    assert.equal(tx.head(), 0);
    assert.deepEqual(tx.channelsOf(zach.id), []);
    assert.equal(tx.member(zach.id), undefined);
  });
  assert.deepEqual(heard, []);
});

test("the store's directory is private to its owner", (t) => {
  const { dataDir } = openTestStore(t);

  assert.equal(statSync(join(dataDir, "state")).mode & 0o777, 0o700);
});

test("a store from before 3.0.0 is refused, in words that name its folder and the release to update through, and left as it is", (t) => {
  const dataDir = tempDir(t, "chat-old");
  mkdirSync(join(dataDir, "state"));
  const file = join(dataDir, "state", "chat.sqlite");
  const old = new DatabaseSync(file);
  // The version the chat server wrote until the move.
  old.exec("CREATE TABLE skips (message_seq INTEGER, member_id TEXT); PRAGMA user_version = 7");
  old.close();

  assert.throws(
    () => openStore(dataDir, { onError: reportToStderr }),
    (error: Error) => error.message.includes(dataDir) && error.message.includes(`shrimpy update ${CHAT_FORMAT.oldest.release}`),
  );

  const after = new DatabaseSync(file);
  const tables = after.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
  after.close();
  assert.deepEqual(
    tables.map((table) => table.name),
    ["skips"],
  );
});

test("the next release copies a store aside and migrates it, and this one then refuses it, naming the copy, until the copy is put back", (t) => {
  const dataDir = tempDir(t, "chat-update");
  const file = join(dataDir, "state", "chat.sqlite");
  const onError = reportToStderr;
  const zach = person("Zach");
  const texts = (store: Store, threadId: string): (string | null)[] =>
    store.transaction((tx) => tx.messagesIn(threadId, null, 10).map((item) => (item.kind === "message" ? item.text : null)));
  // The next release adds a column to the threads.
  const next: ChatFormat = {
    ...CHAT_FORMAT,
    current: CHAT_FORMAT.current + 1,
    steps: [...CHAT_FORMAT.steps, { version: CHAT_FORMAT.current + 1, statements: ["ALTER TABLE threads ADD COLUMN colour TEXT"] }],
  };
  const today = openStore(dataDir, { onError });
  const threadId = today.transaction((tx) => {
    const thread = threadOfDm(tx, zach, agent("Shrimpy"));
    post(tx, thread, zach, "said before the update");
    return thread;
  });
  today.close();

  const updated = openStore(dataDir, { onError, format: next });
  assert.deepEqual(texts(updated, threadId), ["said before the update"]);
  updated.close();
  const raw = new DatabaseSync(file, { readOnly: true });
  const columns = raw.prepare("SELECT name FROM pragma_table_info('threads')").all().map((column) => column.name);
  raw.close();
  assert.ok(columns.includes("colour"), "the next release's step ran");
  const copy = migrationCopy(file);
  assert.ok(existsSync(copy));

  assert.throws(
    () => openStore(dataDir, { onError }),
    (error: Error) => error.message.includes(copy),
  );

  renameSync(copy, file);
  const back = openStore(dataDir, { onError });
  assert.deepEqual(texts(back, threadId), ["said before the update"]);
  back.close();
});

test("a store as 3.0.0 wrote it is copied aside and migrated: wake lines move out of messages, read marks remap, and mutes work", (t) => {
  const dataDir = tempDir(t, "chat-3.0.0");
  const file = writeStoreOf(dataDir, "3.0.0");
  const pre = new DatabaseSync(file);
  try {
    pre.prepare("UPDATE read_marks SET message_seq = 5 WHERE member_id = 'mem_zach' AND thread_id = 'th_1z9e92680wgr'").run();
    pre
      .prepare(
        `INSERT INTO events (seq, id, kind, channel_id, target_seq, actor_id, at, answers_seq, status, reply_seq, detail)
         VALUES (12, 'evt_wake_receipt', 'receipted', 'ch_ft2b8fj92m76', 5, 'mem_scout', 1797220490000, 5, 'answered', 6, NULL)`,
      )
      .run();
    pre
      .prepare("INSERT INTO receipts (event_seq, member_id, status, reply_seq, detail) VALUES (5, 'mem_scout', 'answered', 6, NULL)")
      .run();

    pre
      .prepare(
        `INSERT INTO threads (id, channel_id, name, archived, revision, preview, message_count, last_seq, updated_at, pinned)
         VALUES ('th_wake_only', 'ch_ft2b8fj92m76', 'wake-only', 0, 0, NULL, 1, 13, 1797220500000, NULL)`,
      )
      .run();
    pre
      .prepare(
        `INSERT INTO events (seq, id, kind, channel_id, target_seq, actor_id, at)
         VALUES (13, 'evt_wake_only', 'fired', 'ch_ft2b8fj92m76', NULL, 'mem_scout', 1797220500000)`,
      )
      .run();
    pre
      .prepare(
        `INSERT INTO messages (seq, id, channel_id, thread_id, author_id, text, preview, sent_at, edited_at, deleted, mentions)
         VALUES (13, 'msg_wakeonly0000', 'ch_ft2b8fj92m76', 'th_wake_only', 'mem_scout', '', '', 1797220500000, NULL, 0, '[]')`,
      )
      .run();
    pre
      .prepare(
        `INSERT INTO wake_lines (message_seq, kind, data)
         VALUES (13, 'trigger', '{"kind":"trigger","name":"nightly","firedAt":1797220500000,"prompt":"Run.","output":null}')`,
      )
      .run();
    pre.prepare("INSERT INTO read_marks (member_id, thread_id, message_seq) VALUES ('mem_zach', 'th_wake_only', 13)").run();

    pre
      .prepare(
        `INSERT INTO events (seq, id, kind, channel_id, target_seq, actor_id, at)
         VALUES (14, 'evt_wake_reply', 'fired', 'ch_ft2b8fj92m76', NULL, 'mem_scout', 1797220790000)`,
      )
      .run();
    pre
      .prepare(
        `INSERT INTO messages (seq, id, channel_id, thread_id, author_id, text, preview, sent_at, edited_at, deleted, mentions)
         VALUES (14, 'msg_wakereply000', 'ch_ft2b8fj92m76', 'th_ajr4y3v27fzc', 'mem_scout', '', '', 1797220790000, NULL, 0, '[]')`,
      )
      .run();
    pre
      .prepare(
        `INSERT INTO wake_lines (message_seq, kind, data)
         VALUES (14, 'trigger', '{"kind":"trigger","name":"deploys","firedAt":1797220790000,"prompt":"Check.","output":null}')`,
      )
      .run();
    pre
      .prepare(
        `INSERT INTO events (seq, id, kind, channel_id, target_seq, actor_id, at, answers_seq, status, reply_seq, detail)
         VALUES (15, 'evt_reply_to_wake', 'receipted', 'ch_ft2b8fj92m76', 7, 'mem_scout', 1797220795000, 7, 'answered', 14, NULL)`,
      )
      .run();
    pre
      .prepare("INSERT INTO receipts (event_seq, member_id, status, reply_seq, detail) VALUES (7, 'mem_scout', 'answered', 14, NULL)")
      .run();
  } finally {
    pre.close();
  }

  const store = openStore(dataDir, { onError: reportToStderr });
  stopAfter(t, () => store.close());

  const copy = new DatabaseSync(migrationCopy(file), { readOnly: true });
  try {
    assert.equal((copy.prepare("PRAGMA user_version").get() as { user_version: number }).user_version, 13, "the copy is the store as 3.0.0 left it");
  } finally {
    copy.close();
  }

  store.transaction((tx) => {
    const dm = tx.directChannel("mem_zach", "mem_scout") ?? assert.fail("no DM of zach and scout");
    const threads = tx.threadsIn(dm.id);
    const deploys = threads.find((thread) => thread.id === "th_ajr4y3v27fzc");
    const disk = threads.find((thread) => thread.id === "th_1z9e92680wgr");
    const wakeOnly = threads.find((thread) => thread.id === "th_wake_only");
    assert.ok(deploys !== undefined && disk !== undefined && wakeOnly !== undefined);

    const diskItems = tx.messagesIn(disk.id, null, 10);
    assert.deepEqual(
      diskItems.map((item) => (item.kind === "message" ? ["message", item.text] : ["wake", item.wake.kind])),
      [
        ["message", "How full is the disk?"],
        ["message", "91%, mostly old logs."],
        ["wake", "trigger"],
        ["message", "I can clear them tonight."],
      ],
    );
    const migratedWake = diskItems[2];
    assert.ok(migratedWake?.kind === "wake");
    assert.equal(migratedWake.id, "wake_v8ft2hf4d69g");
    assert.equal(migratedWake.receipts.length, 1);
    assert.equal(migratedWake.receipts[0]?.status, "answered");

    const wakeOnlyItems = tx.messagesIn(wakeOnly.id, null, 10);
    assert.equal(wakeOnlyItems.length, 1);
    assert.ok(wakeOnlyItems[0]?.kind === "wake");
    assert.equal(wakeOnlyItems[0].id, "wake_wakeonly0000");
    assert.equal(tx.markIn("mem_zach", wakeOnly.id), 0, "read mark on wake-only thread was deleted");

    const deployQuestion = tx.message("msg_81dvvxa75g1q");
    assert.ok(deployQuestion !== undefined);
    const [receipt, ...moreReceipts] = deployQuestion.receipts;
    assert.ok(receipt !== undefined && moreReceipts.length === 0);
    assert.equal(receipt.status, "silent");
    assert.equal(receipt.reply, null);
    const receiptEvent = tx.event("evt_reply_to_wake");
    assert.ok(receiptEvent?.kind === "receipted");
    assert.equal(receiptEvent.status, "silent");
    assert.equal(receiptEvent.reply, null);

    assert.equal(tx.markIn("mem_zach", disk.id), 2, "read mark on wake line 5 moved back to real message 2");
    assert.deepEqual([tx.unreadIn("mem_zach", disk.id), tx.unreadIn("mem_zach", deploys.id)], [1, 1]);
    assert.deepEqual(tx.mutedInChannel("mem_zach", dm.id), []);

    tx.muteThread("mem_zach", disk, true);
    assert.deepEqual([tx.mutedIn("mem_zach", disk.id), tx.mutedInChannel("mem_zach", dm.id)], [true, [disk.id]]);
  });
  store.close();

  const migrated = new DatabaseSync(file, { readOnly: true });
  try {
    assert.deepEqual(migrated.prepare("PRAGMA foreign_key_check").all(), [], "foreign keys hold after migration");
    const blankMessages = migrated.prepare("SELECT seq FROM messages WHERE seq IN (SELECT seq FROM wake_lines)").all();
    assert.deepEqual(blankMessages, [], "wake lines are no longer rows in messages");
  } finally {
    migrated.close();
  }
});

test("a store as 3.1.0 wrote it is copied aside and migrated, and a member that then leaves a room keeps where its feed ended", (t) => {
  const dataDir = tempDir(t, "chat-3.1.0");
  const file = writeStoreOf(dataDir, "3.1.0");
  const store = openStore(dataDir, { onError: reportToStderr });
  stopAfter(t, () => store.close());

  const copy = new DatabaseSync(migrationCopy(file), { readOnly: true });
  try {
    assert.equal((copy.prepare("PRAGMA user_version").get() as { user_version: number }).user_version, 15, "the copy is the store as 3.1.0 left it");
  } finally {
    copy.close();
  }

  store.transaction((tx) => {
    const ops = tx.roomNamed("ops") ?? assert.fail("no room ops");
    assert.deepEqual(
      ops.members.map((member) => member.id),
      ["mem_crab", "mem_scout", "mem_zach"],
    );
    assert.equal(tx.headOf("mem_zach", 0), 10, "zach last heard from the room");
    assert.deepEqual(tx.lastWrittenBy("mem_zach"), { ch_ft2b8fj92m76: 7 }, "and last wrote in the DM with scout, before the store was migrated");
    tx.removeFromChannel(ops.id, ["mem_zach"]);
    assert.deepEqual(
      tx.channelsOf("mem_zach").map((channel) => channel.kind),
      ["dm"],
    );
    assert.equal(tx.headOf("mem_zach", 0), 10, "and its feed still ends there");
    assert.deepEqual(tx.eventsAfter("mem_zach", 10, 10), []);
  });
  store.close();

  const indexesOf = (path: string): string[] => {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      return (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL ORDER BY name").all() as { name: string }[]).map(
        (row) => row.name,
      );
    } finally {
      db.close();
    }
  };
  const fresh = openTestStore(t);
  fresh.store.close();
  assert.deepEqual(indexesOf(file), indexesOf(join(fresh.dataDir, "state", "chat.sqlite")), "a migrated store has every index a new one has");
});
