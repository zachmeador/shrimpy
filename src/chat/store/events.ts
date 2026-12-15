import type { ChatEvent, Member, MessageRef, Receipt, WakeLine } from "../../contracts/chat/index.ts";
import { ATTACHMENTS_OF_MESSAGE, parseAttachments } from "./attachments.ts";
import { parseReceipts, RECEIPTS_ON_EVENT } from "./receipts.ts";
import type { Sql } from "./sql.ts";

type EventRow = {
  seq: number;
  id: string;
  kind: ChatEvent["kind"];
  at: number;
  channel_id: string;
  thread_id: string;
  text: string | null;
  /** The members a post or an edit mentioned, where `mentions` is those its message mentions now. */
  said_mentions: string | null;
  emoji: string | null;
  /** The ID of the event a receipt answers. */
  answers_id: string | null;
  status: Receipt["status"] | null;
  /** The ID of the message that answers it. */
  reply_id: string | null;
  detail: string | null;
  actor_id: string;
  actor_kind: Member["kind"];
  actor_name: string;
  message_id: string | null;
  sent_at: number | null;
  mentions: string | null;
  deleted: number | null;
  preview: string | null;
  author_id: string | null;
  author_kind: Member["kind"] | null;
  author_name: string | null;
  receipts: string;
  attachments: string;
  wake_id: string | null;
  wake_data: string | null;
};

const SELECT = `
  SELECT e.seq, e.id, e.kind, e.at,
         coalesce(m.channel_id, w.channel_id) AS channel_id,
         coalesce(m.thread_id, w.thread_id) AS thread_id,
         e.text, e.mentions AS said_mentions, e.emoji, e.status, e.detail,
         answered.id AS answers_id, replied.id AS reply_id,
         x.id AS actor_id, x.kind AS actor_kind, x.name AS actor_name,
         m.id AS message_id, m.sent_at, m.mentions, m.deleted, m.preview,
         a.id AS author_id, a.kind AS author_kind, a.name AS author_name,
         ${RECEIPTS_ON_EVENT} AS receipts,
         CASE WHEN m.seq IS NULL THEN '[]' ELSE ${ATTACHMENTS_OF_MESSAGE} END AS attachments,
         w.id AS wake_id, w.data AS wake_data
  FROM events e
  JOIN members x ON x.id = e.actor_id
  LEFT JOIN messages m ON m.seq = e.message_seq
  LEFT JOIN members a ON a.id = m.author_id
  LEFT JOIN wake_lines w ON w.seq = e.message_seq
  LEFT JOIN events answered ON answered.seq = e.answers_seq
  LEFT JOIN messages replied ON replied.seq = e.reply_seq`;

/** A column that the table's checks say a kind of event always has. */
function stored<T>(row: EventRow, column: string, value: T | null): T {
  if (value === null) throw new Error(`Event ${row.id} has no ${column}`);
  return value;
}

/** The members a post or an edit mentioned when it was written. */
const saidMentions = (row: EventRow): string[] => JSON.parse(stored(row, "mentions", row.said_mentions)) as string[];

function messageRefOf(row: EventRow): MessageRef | null {
  if (row.message_id === null) return null;
  return {
    id: row.message_id,
    author: {
      id: stored(row, "author_id", row.author_id),
      kind: stored(row, "author_kind", row.author_kind),
      name: stored(row, "author_name", row.author_name),
    },
    sentAt: stored(row, "sent_at", row.sent_at),
    mentions: JSON.parse(stored(row, "mentions", row.mentions)) as string[],
    deleted: row.deleted === 1,
    preview: stored(row, "preview", row.preview),
    attachments: parseAttachments(row.attachments),
  };
}

function toEvent(row: EventRow): ChatEvent {
  const base = {
    id: row.id,
    seq: row.seq,
    at: row.at,
    channelId: row.channel_id,
    threadId: row.thread_id,
    actor: { id: row.actor_id, kind: row.actor_kind, name: row.actor_name },
    receipts: parseReceipts(row.receipts),
  };
  switch (row.kind) {
    case "posted": {
      const message = stored(row, "message", messageRefOf(row));
      return { ...base, message, kind: row.kind, text: row.text ?? "", mentions: saidMentions(row), attachments: message.attachments };
    }
    case "edited":
      return { ...base, message: stored(row, "message", messageRefOf(row)), kind: row.kind, text: row.text ?? "", mentions: saidMentions(row) };
    case "deleted":
      return { ...base, message: stored(row, "message", messageRefOf(row)), kind: row.kind };
    case "fired":
      return {
        ...base,
        wakeId: stored(row, "wake_id", row.wake_id),
        kind: row.kind,
        wake: JSON.parse(stored(row, "wake_data", row.wake_data)) as WakeLine,
      };
    case "reacted":
    case "unreacted":
      return { ...base, message: stored(row, "message", messageRefOf(row)), kind: row.kind, emoji: row.emoji ?? "" };
    case "receipted":
      return {
        ...base,
        message: messageRefOf(row),
        kind: row.kind,
        event: stored(row, "event it answers", row.answers_id),
        status: stored(row, "status", row.status),
        reply: row.reply_id,
        detail: row.detail,
      };
  }
}

export interface EventOperations {
  /** The event with this ID, if there is one. */
  event(id: string): ChatEvent | undefined;
  /**
   * Up to `limit` events after `cursor` in the channels a member belongs to;
   * oldest first. In each channel, only those after the member joined it.
   */
  eventsAfter(memberId: string, cursor: number, limit: number): ChatEvent[];
  /** The position of the newest event, or 0 while there are none. */
  head(): number;
  /**
   * The position of the newest event after `after` in the channels a member
   * belongs to, counting in each only those after it joined, or `after` when
   * there is none, and never before the newest it was offered in a room it
   * left. Positions only grow, so a caller that knew the answer once asks only
   * about what came after it.
   */
  headOf(memberId: string, after: number): number;
}

export function eventOperations(sql: Sql): EventOperations {
  return {
    event(id) {
      const row = sql.one(`${SELECT} WHERE e.id = ?`, id) as EventRow | undefined;
      return row === undefined ? undefined : toEvent(row);
    },
    eventsAfter(memberId, cursor, limit) {
      const rows = sql.all(
        `${SELECT}
         WHERE e.seq > ?
           AND EXISTS (SELECT 1 FROM memberships s
                        WHERE s.channel_id = e.channel_id AND s.member_id = ? AND s.since_seq < e.seq)
         ORDER BY e.seq LIMIT ?`,
        cursor,
        memberId,
        limit,
      ) as EventRow[];
      return rows.map(toEvent);
    },
    head() {
      const row = sql.one("SELECT coalesce(max(seq), 0) AS head FROM events") as { head: number };
      return row.head;
    },
    headOf(memberId, after) {
      const row = sql.one(
        `SELECT max(
           coalesce(max(e.seq), ?),
           coalesce((SELECT left_seq FROM members WHERE id = ?), 0)
         ) AS head FROM events e
         WHERE e.seq > ?
           AND EXISTS (SELECT 1 FROM memberships s
                        WHERE s.channel_id = e.channel_id AND s.member_id = ? AND s.since_seq < e.seq)`,
        after,
        memberId,
        after,
        memberId,
      ) as { head: number };
      return row.head;
    },
  };
}
