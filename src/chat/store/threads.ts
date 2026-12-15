import { agentCommandIn, type Thread, THREAD_ID_PREFIX } from "../../contracts/chat/index.ts";
import { newId } from "../../lib/ids/index.ts";
import type { ReportChange } from "./changes.ts";
import type { Sql } from "./sql.ts";

type ThreadRow = {
  id: string;
  channel_id: string;
  name: string | null;
  preview: string | null;
  archived: number;
  pinned: number | null;
  revision: number;
  updated_at: number;
};

const COLUMNS = "id, channel_id, name, preview, archived, pinned, revision, updated_at";

/** A thread as stored. Who is working in it lives in memory, never in the store. */
export type ThreadRecord = Omit<Thread, "working">;

const toThread = (row: ThreadRow): ThreadRecord => ({
  id: row.id,
  channelId: row.channel_id,
  name: row.name,
  preview: row.preview,
  archived: row.archived === 1,
  pinned: row.pinned,
  revision: row.revision,
  updatedAt: row.updated_at,
});

export interface ThreadOperations {
  thread(id: string): ThreadRecord | undefined;
  /**
   * A channel's threads: the pinned ones first, oldest pin first, and then the
   * most recently updated first. Threads updated in the same millisecond go in
   * the order of their newest messages.
   */
  threadsIn(channelId: string): ThreadRecord[];
  /** Start a thread. */
  addThread(channelId: string, name: string | null, now: number): ThreadRecord;
  /** Name a thread, which takes it to its next revision. A thread that has the name already stays as it is. */
  renameThread(id: string, name: string): ThreadRecord;
  /** Archive a thread or bring it back, which takes it to its next revision. A thread that is that already stays as it is. */
  archiveThread(id: string, archived: boolean): ThreadRecord;
  /**
   * Pin a thread as at `at`, or unpin it with null, which takes it to its next
   * revision. A thread that is that already stays as it is, and a pinned one
   * keeps when it was pinned.
   */
  pinThread(id: string, at: number | null): ThreadRecord;
  /** How many messages the thread holds. */
  messageCount(id: string): number;
}

/** Create a thread's row, pinned at `pinned` or not. A room's first thread is made with the room. */
export function insertThread(sql: Sql, thread: { channelId: string; name: string | null; pinned: number | null; now: number }): string {
  const id = newId(THREAD_ID_PREFIX);
  sql.run(
    "INSERT INTO threads (id, channel_id, name, pinned, updated_at) VALUES (?, ?, ?, ?, ?)",
    id,
    thread.channelId,
    thread.name,
    thread.pinned,
    thread.now,
  );
  return id;
}

/** Whether the message at `seq` is the line an agent said about a command: a receipt on a command names it as its reply. */
function answersCommand(sql: Sql, seq: number): boolean {
  const answered = sql.all(
    `SELECT c.text FROM receipts r
       JOIN events e ON e.seq = r.event_seq
       JOIN messages c ON c.seq = e.message_seq
      WHERE r.reply_seq = ?`,
    seq,
  ) as { text: string }[];
  return answered.some((row) => agentCommandIn(row.text) !== undefined);
}

/** How many messages are read at a time while looking for the one a thread is named for. */
const PREVIEW_BATCH = 20;

/**
 * Make a thread's preview the preview of its first message that is still there
 * and is neither a command for agents nor the line an agent said about one, or
 * nothing when it has none. A thread that someone starts with a command is
 * named for the first thing said in it after, and until then has no preview. A
 * message is what its events add up to, so the preview follows its edits, and
 * a deleted message leaves no trace in it.
 */
export function refreshPreview(sql: Sql, threadId: string): void {
  let after = -1;
  let preview: string | null = null;
  for (;;) {
    const batch = sql.all(
      `SELECT m.seq, m.text, m.preview FROM messages m
       WHERE m.thread_id = ? AND m.deleted = 0 AND m.seq > ?
       ORDER BY m.seq LIMIT ?`,
      threadId,
      after,
      PREVIEW_BATCH,
    ) as { seq: number; text: string; preview: string }[];
    const named = batch.find((row) => agentCommandIn(row.text) === undefined && !answersCommand(sql, row.seq));
    if (named !== undefined) {
      preview = named.preview;
      break;
    }
    const last = batch.at(-1);
    if (batch.length < PREVIEW_BATCH || last === undefined) break;
    after = last.seq;
  }
  sql.run("UPDATE threads SET preview = ? WHERE id = ?", preview, threadId);
}

/** Record a new item in `threadId`, keeping `updated_at` monotonic and unarchiving if needed. */
export function bumpThread(sql: Sql, threadId: string, seq: number, at: number): void {
  sql.run(
    `UPDATE threads
     SET message_count = message_count + 1, last_seq = ?, updated_at = max(updated_at, ?),
         revision = revision + archived, archived = 0
     WHERE id = ?`,
    seq,
    at,
    threadId,
  );
}

export function threadOperations(sql: Sql, report: ReportChange): ThreadOperations {
  const find = (id: string): ThreadRecord | undefined => {
    const row = sql.one(`SELECT ${COLUMNS} FROM threads WHERE id = ?`, id) as ThreadRow | undefined;
    return row === undefined ? undefined : toThread(row);
  };
  const get = (id: string): ThreadRecord => {
    const thread = find(id);
    if (thread === undefined) throw new Error(`Unknown thread ${id}`);
    return thread;
  };
  return {
    thread: find,
    threadsIn(channelId) {
      const rows = sql.all(
        `SELECT ${COLUMNS} FROM threads WHERE channel_id = ?
         ORDER BY pinned IS NULL, pinned, updated_at DESC, last_seq DESC, rowid DESC`,
        channelId,
      ) as ThreadRow[];
      return rows.map(toThread);
    },
    addThread(channelId, name, now) {
      const id = insertThread(sql, { channelId, name, pinned: null, now });
      report({ kind: "thread", channelId, threadId: id });
      return get(id);
    },
    renameThread(id, name) {
      const changed = sql.run("UPDATE threads SET name = ?, revision = revision + 1 WHERE id = ? AND name IS NOT ?", name, id, name);
      const thread = get(id);
      if (changed > 0) report({ kind: "thread", channelId: thread.channelId, threadId: id });
      return thread;
    },
    archiveThread(id, archived) {
      const flag = archived ? 1 : 0;
      const changed = sql.run("UPDATE threads SET archived = ?, revision = revision + 1 WHERE id = ? AND archived <> ?", flag, id, flag);
      const thread = get(id);
      if (changed > 0) report({ kind: "thread", channelId: thread.channelId, threadId: id });
      return thread;
    },
    pinThread(id, at) {
      const changed = sql.run("UPDATE threads SET pinned = ?, revision = revision + 1 WHERE id = ? AND (pinned IS NULL) <> (? IS NULL)", at, id, at);
      const thread = get(id);
      if (changed > 0) report({ kind: "thread", channelId: thread.channelId, threadId: id });
      return thread;
    },
    messageCount(id) {
      const row = sql.one("SELECT message_count FROM threads WHERE id = ?", id) as
        | { message_count: number }
        | undefined;
      return row?.message_count ?? 0;
    },
  };
}
