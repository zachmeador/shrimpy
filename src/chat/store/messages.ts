import type { Member, Message, Reaction, SearchHit, ThreadItem } from "../../contracts/chat/index.ts";
import { newId } from "../../lib/ids/index.ts";
import { matchesTerms } from "../../lib/text/index.ts";
import { appendEvent } from "./append.ts";
import { ATTACHMENTS_OF_MESSAGE, attachmentOperations, parseAttachments } from "./attachments.ts";
import type { ReportChange } from "./changes.ts";
import { parseReceipts, RECEIPTS_ON_MESSAGE } from "./receipts.ts";
import type { Sql } from "./sql.ts";
import { bumpThread, refreshPreview } from "./threads.ts";
import { loadWakeLines } from "./wake-lines.ts";

type MessageRow = {
  seq: number;
  event_id: string;
  id: string;
  channel_id: string;
  thread_id: string;
  text: string;
  sent_at: number;
  edited_at: number | null;
  deleted: number;
  mentions: string;
  author_id: string;
  author_kind: Member["kind"];
  author_name: string;
  reactions: string;
  receipts: string;
  attachments: string;
};

type ItemRef = { seq: number; kind: "message" | "wake" };

/**
 * The reactions on the message that the query calls `m`, as a JSON array: one
 * entry for each emoji in the order it first appeared, naming who put it there
 * in the order they did.
 */
const REACTIONS_ON_MESSAGE = `
  (SELECT json_group_array(json_object('emoji', g.emoji, 'memberIds', json(g.member_ids)) ORDER BY g.first)
     FROM (SELECT emoji, min(event_seq) AS first, json_group_array(member_id ORDER BY event_seq) AS member_ids
             FROM reactions
            WHERE message_seq = m.seq
            GROUP BY emoji) g)`;

const SELECT_MESSAGE = `
  SELECT m.seq, p.id AS event_id, m.id, m.channel_id, m.thread_id, m.text, m.sent_at, m.edited_at, m.deleted, m.mentions,
         a.id AS author_id, a.kind AS author_kind, a.name AS author_name,
         ${REACTIONS_ON_MESSAGE} AS reactions,
         ${RECEIPTS_ON_MESSAGE} AS receipts,
         ${ATTACHMENTS_OF_MESSAGE} AS attachments
  FROM messages m
  JOIN events p ON p.seq = m.seq
  JOIN members a ON a.id = m.author_id`;

const toMessage = (row: MessageRow): Message => ({
  kind: "message",
  id: row.id,
  seq: row.seq,
  event: row.event_id,
  channelId: row.channel_id,
  threadId: row.thread_id,
  author: { id: row.author_id, kind: row.author_kind, name: row.author_name },
  text: row.text,
  attachments: parseAttachments(row.attachments),
  sentAt: row.sent_at,
  editedAt: row.edited_at,
  deleted: row.deleted === 1,
  mentions: JSON.parse(row.mentions) as string[],
  reactions: JSON.parse(row.reactions) as Reaction[],
  receipts: parseReceipts(row.receipts),
});

/** The message at a position, as it now stands. It must exist. */
export function loadMessage(sql: Sql, seq: number): Message {
  const row = sql.one(`${SELECT_MESSAGE} WHERE m.seq = ?`, seq) as MessageRow | undefined;
  if (row === undefined) throw new Error(`Message ${seq} was not stored`);
  return toMessage(row);
}

/** Hydrate an ordered list of `(seq, kind)` references into `ThreadItem`s in the same order. */
function hydrateItems(sql: Sql, refs: readonly ItemRef[]): ThreadItem[] {
  if (refs.length === 0) return [];
  const messageSeqs = refs.filter((ref) => ref.kind === "message").map((ref) => ref.seq);
  const wakeSeqs = refs.filter((ref) => ref.kind === "wake").map((ref) => ref.seq);
  const bySeq = new Map<number, ThreadItem>();
  if (messageSeqs.length > 0) {
    const placeholders = messageSeqs.map(() => "?").join(", ");
    for (const row of sql.all(`${SELECT_MESSAGE} WHERE m.seq IN (${placeholders})`, ...messageSeqs) as MessageRow[]) {
      bySeq.set(row.seq, toMessage(row));
    }
  }
  for (const wake of loadWakeLines(sql, wakeSeqs)) bySeq.set(wake.seq, wake);
  return refs.map(({ seq }) => {
    const item = bySeq.get(seq);
    if (item === undefined) throw new Error(`Thread item ${seq} was not stored`);
    return item;
  });
}

export interface NewMessage {
  threadId: string;
  authorId: string;
  text: string;
  sentAt: number;
  mentions: string[];
  /** The start of the text, for places that show only that. */
  preview: string;
  /** The finished uploads that are its files, in the order it shows them. */
  attachments?: readonly string[];
}

export interface MessageEdit {
  actorId: string;
  at: number;
  text: string;
  mentions: string[];
  preview: string;
}

/**
 * Every operation that changes a message writes the event that records the
 * change in the same transaction, and writes none when nothing would change.
 */
export interface MessageOperations {
  /**
   * Add a message to a thread, with its post event. An archived thread is
   * brought back, which takes it to its next revision.
   */
  appendMessage(message: NewMessage): Message;
  message(id: string): Message | undefined;
  messageAt(seq: number): Message;
  latestMessageBefore(threadId: string, seq: number): Message | undefined;
  /** The position of the last message a member wrote in each channel it belongs to, deleted or not, by channel ID. A channel it never wrote in is left out. */
  lastWrittenBy(memberId: string): Record<string, number>;
  /** Up to `limit` items (messages and wake lines) of a thread older than `before`, or the newest when it is null; oldest first. */
  messagesIn(threadId: string, before: number | null, limit: number): ThreadItem[];
  /** Up to `limit` items (messages and wake lines) of a thread centered around `seq`, oldest first. */
  messagesAround(threadId: string, seq: number, limit: number): ThreadItem[];
  /** Search non-deleted messages matching every lowercase term, older than `before` if given, newest first. */
  searchMessages(options: {
    memberId: string;
    readsAll: boolean;
    terms: readonly string[];
    channelId?: string;
    threadId?: string;
    before?: number;
    limit: number;
  }): SearchHit[];
  /** Change what a message says. The message stays as it is if it already says that. It must not be deleted. */
  editMessage(message: Message, edit: MessageEdit): Message;
  /**
   * Delete a message: it keeps its place and loses its text, its reactions and
   * the text its events carried. A message already deleted stays as it is.
   */
  deleteMessage(message: Message, actorId: string, at: number): Message;
}

export function messageOperations(sql: Sql, report: ReportChange): MessageOperations {
  const files = attachmentOperations(sql);
  const select = (where: string, ...params: (string | number | null)[]): Message[] =>
    (sql.all(`${SELECT_MESSAGE} ${where}`, ...params) as MessageRow[]).map(toMessage);

  const refsBefore = (threadId: string, before: number | null, limit: number): ItemRef[] =>
    sql.all(
      `SELECT seq, kind FROM (
         SELECT seq, 'message' AS kind FROM messages WHERE thread_id = ? AND (? IS NULL OR seq < ?)
         UNION ALL
         SELECT seq, 'wake' AS kind FROM wake_lines WHERE thread_id = ? AND (? IS NULL OR seq < ?)
         ORDER BY seq DESC LIMIT ?
       ) ORDER BY seq`,
      threadId,
      before,
      before,
      threadId,
      before,
      before,
      limit,
    ) as ItemRef[];

  const refsAfter = (threadId: string, seq: number, limit: number): ItemRef[] =>
    sql.all(
      `SELECT seq, 'message' AS kind FROM messages WHERE thread_id = ? AND seq > ?
       UNION ALL
       SELECT seq, 'wake' AS kind FROM wake_lines WHERE thread_id = ? AND seq > ?
       ORDER BY seq ASC LIMIT ?`,
      threadId,
      seq,
      threadId,
      seq,
      limit,
    ) as ItemRef[];

  return {
    appendMessage(post) {
      const thread = sql.one("SELECT channel_id FROM threads WHERE id = ?", post.threadId) as
        | { channel_id: string }
        | undefined;
      if (thread === undefined) throw new Error(`Unknown thread ${post.threadId}`);
      const posted = appendEvent(sql, {
        kind: "posted",
        channelId: thread.channel_id,
        actorId: post.authorId,
        at: post.sentAt,
        text: post.text,
        mentions: post.mentions,
      });
      sql.run(
        `INSERT INTO messages (seq, id, channel_id, thread_id, author_id, text, preview, sent_at, mentions)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        posted.seq,
        newId("msg"),
        thread.channel_id,
        post.threadId,
        post.authorId,
        post.text,
        post.preview,
        post.sentAt,
        JSON.stringify(post.mentions),
      );
      if (post.attachments !== undefined) files.attachTo(posted.seq, post.attachments);
      bumpThread(sql, post.threadId, posted.seq, post.sentAt);
      refreshPreview(sql, post.threadId);
      report({ kind: "event", channelId: thread.channel_id, threadId: post.threadId });
      return loadMessage(sql, posted.seq);
    },
    message: (id) => select("WHERE m.id = ?", id)[0],
    messageAt: (seq) => loadMessage(sql, seq),
    latestMessageBefore: (threadId, seq) => select("WHERE m.thread_id = ? AND m.seq < ? ORDER BY m.seq DESC LIMIT 1", threadId, seq)[0],
    lastWrittenBy(memberId) {
      const rows = sql.all(
        `SELECT s.channel_id, (SELECT max(m.seq) FROM messages m WHERE m.channel_id = s.channel_id AND m.author_id = s.member_id) AS seq
           FROM memberships s
          WHERE s.member_id = ?`,
        memberId,
      ) as { channel_id: string; seq: number | null }[];
      return Object.fromEntries(rows.flatMap((row) => (row.seq === null ? [] : [[row.channel_id, row.seq]])));
    },
    messagesIn(threadId, before, limit) {
      return hydrateItems(sql, refsBefore(threadId, before, limit));
    },
    messagesAround(threadId, seq, limit) {
      const halfBefore = Math.floor((limit - 1) / 2);
      const upTo = refsBefore(threadId, seq + 1, halfBefore + 1);
      const afterLimit = Math.max(limit - upTo.length, limit - halfBefore - 1);
      const after = afterLimit <= 0 ? [] : refsAfter(threadId, seq, afterLimit);
      const combined = [...upTo, ...after];
      if (combined.length < limit && upTo.length === halfBefore + 1 && upTo[0] !== undefined) {
        const extra = refsBefore(threadId, upTo[0].seq, limit - combined.length);
        return hydrateItems(sql, [...extra, ...combined]);
      }
      return hydrateItems(sql, combined);
    },
    searchMessages({ memberId, readsAll, terms, channelId, threadId, before, limit }) {
      const clauses = ["m.deleted = 0", "m.text <> ''"];
      const params: (string | number | null)[] = [];
      if (!readsAll) {
        clauses.push("m.channel_id IN (SELECT channel_id FROM memberships WHERE member_id = ?)");
        params.push(memberId);
      }
      if (channelId !== undefined) {
        clauses.push("m.channel_id = ?");
        params.push(channelId);
      }
      if (threadId !== undefined) {
        clauses.push("m.thread_id = ?");
        params.push(threadId);
      }
      if (before !== undefined) {
        clauses.push("m.seq < ?");
        params.push(before);
      }
      const asciiTerms = terms.filter((term) => /^[\x00-\x7f]+$/.test(term));
      const hasUnicode = asciiTerms.length < terms.length;
      for (const term of asciiTerms) {
        clauses.push("lower(m.text) LIKE ? ESCAPE '\\'");
        params.push(`%${term.replace(/[\\%_]/g, "\\$&")}%`);
      }
      const query = `
        SELECT m.seq, p.id AS event_id, m.id, m.channel_id, m.thread_id, m.text, m.sent_at, m.edited_at, m.deleted, m.mentions,
               a.id AS author_id, a.kind AS author_kind, a.name AS author_name,
               ${REACTIONS_ON_MESSAGE} AS reactions,
               ${RECEIPTS_ON_MESSAGE} AS receipts,
               ${ATTACHMENTS_OF_MESSAGE} AS attachments,
               t.name AS thread_name
        FROM messages m
        JOIN events p ON p.seq = m.seq
        JOIN members a ON a.id = m.author_id
        JOIN threads t ON t.id = m.thread_id
        WHERE ${clauses.join(" AND ")}
        ORDER BY m.seq DESC${hasUnicode ? "" : " LIMIT ?"}`;
      const rows = (
        hasUnicode ? sql.all(query, ...params) : sql.all(query, ...params, limit)
      ) as (MessageRow & { thread_name: string | null })[];
      const hits: SearchHit[] = [];
      for (const row of rows) {
        if (hasUnicode && !matchesTerms(row.text, terms)) continue;
        hits.push({ message: toMessage(row), threadName: row.thread_name });
        if (hits.length >= limit) break;
      }
      return hits;
    },
    editMessage(message, edit) {
      if (message.deleted) throw new Error(`Message ${message.id} is deleted and cannot be edited`);
      if (message.text === edit.text) return message;
      appendEvent(sql, {
        kind: "edited",
        channelId: message.channelId,
        targetSeq: message.seq,
        actorId: edit.actorId,
        at: edit.at,
        text: edit.text,
        mentions: edit.mentions,
      });
      sql.run(
        "UPDATE messages SET text = ?, preview = ?, mentions = ?, edited_at = ? WHERE seq = ?",
        edit.text,
        edit.preview,
        JSON.stringify(edit.mentions),
        edit.at,
        message.seq,
      );
      refreshPreview(sql, message.threadId);
      report({ kind: "event", channelId: message.channelId, threadId: message.threadId });
      return loadMessage(sql, message.seq);
    },
    deleteMessage(message, actorId, at) {
      if (message.deleted) return message;
      appendEvent(sql, {
        kind: "deleted",
        channelId: message.channelId,
        targetSeq: message.seq,
        actorId,
        at,
      });
      sql.run("UPDATE messages SET text = '', preview = '', deleted = 1 WHERE seq = ?", message.seq);
      sql.run("DELETE FROM reactions WHERE message_seq = ?", message.seq);
      files.dropFilesOf(message.seq);
      // The text is gone from the log as well as from the message. The events stay: that it happened is a fact.
      sql.run("UPDATE events SET text = '' WHERE message_seq = ? AND kind IN ('posted', 'edited')", message.seq);
      refreshPreview(sql, message.threadId);
      report({ kind: "event", channelId: message.channelId, threadId: message.threadId });
      return loadMessage(sql, message.seq);
    },
  };
}
