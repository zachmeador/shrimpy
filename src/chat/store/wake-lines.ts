import type { Member, WakeEntry, WakeLine } from "../../contracts/chat/index.ts";
import { newId } from "../../lib/ids/index.ts";
import { appendEvent } from "./append.ts";
import type { ReportChange } from "./changes.ts";
import { parseReceipts, RECEIPTS_ON_WAKE } from "./receipts.ts";
import type { Sql } from "./sql.ts";
import { bumpThread } from "./threads.ts";

type WakeRow = {
  seq: number;
  event_id: string;
  id: string;
  channel_id: string;
  thread_id: string;
  sent_at: number;
  author_id: string;
  author_kind: Member["kind"];
  author_name: string;
  wake_data: string;
  receipts: string;
};

const SELECT_WAKE = `
  SELECT w.seq, p.id AS event_id, w.id, w.channel_id, w.thread_id, w.sent_at, w.data AS wake_data,
         a.id AS author_id, a.kind AS author_kind, a.name AS author_name,
         ${RECEIPTS_ON_WAKE} AS receipts
  FROM wake_lines w
  JOIN events p ON p.seq = w.seq
  JOIN members a ON a.id = w.author_id`;

const toWakeEntry = (row: WakeRow): WakeEntry => ({
  kind: "wake",
  id: row.id,
  seq: row.seq,
  event: row.event_id,
  channelId: row.channel_id,
  threadId: row.thread_id,
  author: { id: row.author_id, kind: row.author_kind, name: row.author_name },
  sentAt: row.sent_at,
  wake: JSON.parse(row.wake_data) as WakeLine,
  receipts: parseReceipts(row.receipts),
});

/** The wake line at a position, as it now stands. It must exist. */
export function loadWakeLine(sql: Sql, seq: number): WakeEntry {
  const row = sql.one(`${SELECT_WAKE} WHERE w.seq = ?`, seq) as WakeRow | undefined;
  if (row === undefined) throw new Error(`Wake line ${seq} was not stored`);
  return toWakeEntry(row);
}

/** Load wake lines for the given positions. */
export function loadWakeLines(sql: Sql, seqs: readonly number[]): WakeEntry[] {
  if (seqs.length === 0) return [];
  const placeholders = seqs.map(() => "?").join(", ");
  return (sql.all(`${SELECT_WAKE} WHERE w.seq IN (${placeholders})`, ...seqs) as WakeRow[]).map(toWakeEntry);
}

export interface NewWakeLine {
  threadId: string;
  authorId: string;
  sentAt: number;
  wake: WakeLine;
}

export interface WakeLineOperations {
  /**
   * Add a wake line to a thread, with its `fired` event. An archived thread is
   * brought back, which takes it to its next revision.
   */
  appendWakeLine(line: NewWakeLine): WakeEntry;
  wakeLine(id: string): WakeEntry | undefined;
  wakeLineAt(seq: number): WakeEntry;
}

export function wakeLineOperations(sql: Sql, report: ReportChange): WakeLineOperations {
  return {
    appendWakeLine(line) {
      const thread = sql.one("SELECT channel_id FROM threads WHERE id = ?", line.threadId) as
        | { channel_id: string }
        | undefined;
      if (thread === undefined) throw new Error(`Unknown thread ${line.threadId}`);
      const fired = appendEvent(sql, {
        kind: "fired",
        channelId: thread.channel_id,
        actorId: line.authorId,
        at: line.sentAt,
      });
      sql.run(
        `INSERT INTO wake_lines (seq, id, channel_id, thread_id, author_id, sent_at, kind, data)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        fired.seq,
        newId("wake"),
        thread.channel_id,
        line.threadId,
        line.authorId,
        line.sentAt,
        line.wake.kind,
        JSON.stringify(line.wake),
      );
      bumpThread(sql, line.threadId, fired.seq, line.sentAt);
      report({ kind: "event", channelId: thread.channel_id, threadId: line.threadId });
      return loadWakeLine(sql, fired.seq);
    },
    wakeLine(id) {
      const row = sql.one(`${SELECT_WAKE} WHERE w.id = ?`, id) as WakeRow | undefined;
      return row === undefined ? undefined : toWakeEntry(row);
    },
    wakeLineAt: (seq) => loadWakeLine(sql, seq),
  };
}
