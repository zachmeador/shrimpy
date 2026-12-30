import type { Step, StoreFormat } from "../../lib/migration/node.ts";

/** The tables' version, kept in the store's `user_version`. */
const SCHEMA_VERSION = 17;

/**
 * A change to the tables: the SQL that brings a store from the version before
 * to `version`, run in the transaction that opens the store with foreign keys
 * suspended until `PRAGMA foreign_key_check` passes before commit, so a table
 * whose checks or references change can be rebuilt cleanly.
 */
export interface ChatStep extends Step {
  readonly statements: readonly string[];
}

/** The chat store's format: the tables a new store is made with, and the steps that bring an older one up to date. */
export interface ChatFormat extends StoreFormat<ChatStep> {
  readonly schema: string;
}

/**
 * `events` is the log, and the one thing that gives positions. AUTOINCREMENT
 * keeps `seq` from ever being reused, so a cursor stays meaningful for the life
 * of the store. Every change to a message writes its event in the same
 * transaction as the change, and the events are deleted only with their room.
 *
 * A message is what its events add up to, kept folded in `messages`. It takes
 * the position of the event that posted it, which is why a post has no
 * `target_seq`: it names the message it makes. `message_seq` is the message an
 * event names, either way. A post or an edit keeps the members its text
 * mentioned then in its own `mentions`, since the message's are replaced at
 * each edit. A `fired` event makes a wake line in `wake_lines`, a peer of
 * `messages` that keeps what woke the agent (a trigger, a background command,
 * or a watched agent's reply) without putting a blank row in `messages`.
 *
 * A receipt is an event too. It names the message of the event it answers, and
 * carries the receipt in `answers_seq`, `status`, `reply_seq` and `detail`.
 * `receipts` keeps the one that stands for each member and event, as
 * `reactions` keeps the emoji that stand. A failed receipt always has a
 * detail, a skipped or answered one may, and no other has one.
 *
 * A thread's `revision` counts the renames, archives and pins that changed it,
 * and the messages that brought it back from the archive, so that a rename, an
 * archive or a pin can name the revision it was decided on. `pinned` is when
 * it was pinned in its channel, or null.
 *
 * A DM is found by its `direct_key`, the two members' IDs in order, and a room
 * by its `room_key`, its name in lower case, which no other room has. A member
 * is offered a channel's events after its `since_seq`: the position of the
 * newest event when it joined, so that nothing from before comes with it.
 * A member's `left_seq` is the position of the newest event it was offered in
 * a room it has left, or 0, so that where its feed ends never moves back past
 * a place it has reached. Every column that names an event or a message has an
 * index, so that deleting a room checks what refers to each row it deletes
 * without reading every row of the log.
 *
 * `requests` keeps each request a member made of a message, by the member's
 * own ID for it: a post, an edit, a delete, a reaction or one taken back. It
 * names the message the request posted or changed, and keeps a digest of what
 * the request said, so that a retry can be told from another request that
 * reuses the ID.
 *
 * `read_marks` keeps a member's read mark in a thread: the position of the last
 * message it has seen there. A mark only moves forward. It is no event, so
 * nothing in the log or the feed tells of it.
 *
 * `attachments` keeps each file a member sends, from the upload that starts it.
 * `received` counts the bytes that have come, kept in `attachment_pieces` in
 * the order they came, each piece by where it starts. A file is its sender's
 * alone until a post of theirs names it: then `message_seq` is the message and
 * `position` its place among the message's files. `request_id` is the sender's
 * own ID for the upload, so a retry finds it. A deleted message's files go,
 * bytes and all.
 *
 * `store` has one row: the store's own ID, made when the store was and never
 * changed.
 */
export const SCHEMA = `
CREATE TABLE store (
  id TEXT NOT NULL
) STRICT;

CREATE TABLE members (
  id TEXT NOT NULL PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('person', 'agent')),
  name TEXT NOT NULL,
  left_seq INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE channels (
  id TEXT NOT NULL PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('dm', 'room')),
  name TEXT,
  direct_key TEXT UNIQUE,
  room_key TEXT UNIQUE,
  CHECK ((kind = 'dm') = (direct_key IS NOT NULL)),
  CHECK ((kind = 'room') = (name IS NOT NULL)),
  CHECK ((kind = 'room') = (room_key IS NOT NULL))
) STRICT;

CREATE TABLE memberships (
  channel_id TEXT NOT NULL REFERENCES channels (id),
  member_id TEXT NOT NULL REFERENCES members (id),
  since_seq INTEGER NOT NULL,
  PRIMARY KEY (channel_id, member_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX memberships_by_member ON memberships (member_id, channel_id);

CREATE TABLE threads (
  id TEXT NOT NULL PRIMARY KEY,
  channel_id TEXT NOT NULL REFERENCES channels (id),
  name TEXT,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  revision INTEGER NOT NULL DEFAULT 0,
  preview TEXT,
  message_count INTEGER NOT NULL DEFAULT 0,
  last_seq INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  pinned INTEGER
) STRICT;
CREATE INDEX threads_by_channel ON threads (channel_id, updated_at DESC, last_seq DESC);

CREATE TABLE events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('posted', 'edited', 'deleted', 'reacted', 'unreacted', 'receipted', 'fired')),
  channel_id TEXT NOT NULL REFERENCES channels (id),
  target_seq INTEGER REFERENCES events (seq),
  message_seq INTEGER GENERATED ALWAYS AS (coalesce(target_seq, seq)) VIRTUAL,
  actor_id TEXT NOT NULL REFERENCES members (id),
  at INTEGER NOT NULL,
  text TEXT,
  mentions TEXT,
  emoji TEXT,
  answers_seq INTEGER REFERENCES events (seq),
  status TEXT CHECK (status IN ('answered', 'silent', 'stopped', 'skipped', 'failed')),
  reply_seq INTEGER REFERENCES messages (seq),
  detail TEXT,
  CHECK ((kind IN ('posted', 'fired')) = (target_seq IS NULL)),
  CHECK ((kind IN ('posted', 'edited')) = (text IS NOT NULL)),
  CHECK ((kind IN ('posted', 'edited')) = (mentions IS NOT NULL)),
  CHECK ((kind IN ('reacted', 'unreacted')) = (emoji IS NOT NULL)),
  CHECK ((kind = 'receipted') = (answers_seq IS NOT NULL)),
  CHECK ((kind = 'receipted') = (status IS NOT NULL)),
  CHECK ((kind = 'receipted' AND status = 'answered') = (reply_seq IS NOT NULL)),
  CHECK (kind <> 'receipted' OR status <> 'failed' OR detail IS NOT NULL),
  CHECK (detail IS NULL OR (kind = 'receipted' AND status IN ('failed', 'skipped', 'answered')))
) STRICT;
CREATE INDEX events_by_message ON events (message_seq, seq);
CREATE INDEX events_by_target ON events (target_seq);
CREATE INDEX events_by_answers ON events (answers_seq);
CREATE INDEX events_by_reply ON events (reply_seq);

CREATE TABLE messages (
  seq INTEGER PRIMARY KEY REFERENCES events (seq),
  id TEXT NOT NULL UNIQUE,
  channel_id TEXT NOT NULL REFERENCES channels (id),
  thread_id TEXT NOT NULL REFERENCES threads (id),
  author_id TEXT NOT NULL REFERENCES members (id),
  text TEXT NOT NULL,
  preview TEXT NOT NULL,
  sent_at INTEGER NOT NULL,
  edited_at INTEGER,
  deleted INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1)),
  mentions TEXT NOT NULL
) STRICT;
CREATE INDEX messages_by_thread ON messages (thread_id, seq);
CREATE INDEX messages_by_author ON messages (channel_id, author_id, seq);

CREATE TABLE wake_lines (
  seq INTEGER PRIMARY KEY REFERENCES events (seq),
  id TEXT NOT NULL UNIQUE,
  channel_id TEXT NOT NULL REFERENCES channels (id),
  thread_id TEXT NOT NULL REFERENCES threads (id),
  author_id TEXT NOT NULL REFERENCES members (id),
  sent_at INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('trigger', 'process', 'answer')),
  data TEXT NOT NULL
) STRICT;
CREATE INDEX wake_lines_by_thread ON wake_lines (thread_id, seq);

CREATE TABLE reactions (
  message_seq INTEGER NOT NULL REFERENCES messages (seq),
  member_id TEXT NOT NULL REFERENCES members (id),
  emoji TEXT NOT NULL,
  event_seq INTEGER NOT NULL REFERENCES events (seq),
  PRIMARY KEY (message_seq, member_id, emoji)
) STRICT, WITHOUT ROWID;
CREATE INDEX reactions_by_event ON reactions (event_seq);

CREATE TABLE receipts (
  event_seq INTEGER NOT NULL REFERENCES events (seq),
  member_id TEXT NOT NULL REFERENCES members (id),
  status TEXT NOT NULL CHECK (status IN ('answered', 'silent', 'stopped', 'skipped', 'failed')),
  reply_seq INTEGER REFERENCES messages (seq),
  detail TEXT,
  PRIMARY KEY (event_seq, member_id),
  CHECK ((status = 'answered') = (reply_seq IS NOT NULL)),
  CHECK (status <> 'failed' OR detail IS NOT NULL),
  CHECK (detail IS NULL OR status IN ('failed', 'skipped', 'answered'))
) STRICT, WITHOUT ROWID;
CREATE INDEX receipts_by_reply ON receipts (reply_seq);

CREATE TABLE requests (
  member_id TEXT NOT NULL REFERENCES members (id),
  request_id TEXT NOT NULL,
  message_seq INTEGER NOT NULL REFERENCES events (seq),
  digest TEXT NOT NULL,
  PRIMARY KEY (member_id, request_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX requests_by_message ON requests (message_seq);

CREATE TABLE read_marks (
  member_id TEXT NOT NULL REFERENCES members (id),
  thread_id TEXT NOT NULL REFERENCES threads (id),
  message_seq INTEGER NOT NULL REFERENCES messages (seq),
  PRIMARY KEY (member_id, thread_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE mutes (
  member_id TEXT NOT NULL REFERENCES members (id),
  thread_id TEXT NOT NULL REFERENCES threads (id),
  PRIMARY KEY (member_id, thread_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE attachments (
  id TEXT NOT NULL PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES members (id),
  request_id TEXT NOT NULL,
  name TEXT NOT NULL,
  media_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  received INTEGER NOT NULL DEFAULT 0,
  width INTEGER,
  height INTEGER,
  created_at INTEGER NOT NULL,
  message_seq INTEGER REFERENCES messages (seq),
  position INTEGER,
  UNIQUE (owner_id, request_id),
  CHECK ((message_seq IS NULL) = (position IS NULL)),
  CHECK (received <= size),
  CHECK ((width IS NULL) = (height IS NULL))
) STRICT;
CREATE INDEX attachments_by_message ON attachments (message_seq, position);
CREATE INDEX attachments_by_age ON attachments (created_at) WHERE message_seq IS NULL;

CREATE TABLE attachment_pieces (
  attachment_id TEXT NOT NULL REFERENCES attachments (id),
  start INTEGER NOT NULL,
  data BLOB NOT NULL,
  PRIMARY KEY (attachment_id, start)
) STRICT;
`;

const MUTES: ChatStep = {
  version: 14,
  statements: [
    `CREATE TABLE mutes (
      member_id TEXT NOT NULL REFERENCES members (id),
      thread_id TEXT NOT NULL REFERENCES threads (id),
      PRIMARY KEY (member_id, thread_id)
    ) STRICT, WITHOUT ROWID`,
  ],
};

const WAKE_LINES: ChatStep = {
  version: 15,
  statements: [
    `CREATE TABLE wake_lines_new (
      seq INTEGER PRIMARY KEY REFERENCES events (seq),
      id TEXT NOT NULL UNIQUE,
      channel_id TEXT NOT NULL REFERENCES channels (id),
      thread_id TEXT NOT NULL REFERENCES threads (id),
      author_id TEXT NOT NULL REFERENCES members (id),
      sent_at INTEGER NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('trigger', 'process', 'answer')),
      data TEXT NOT NULL
    ) STRICT`,
    `INSERT INTO wake_lines_new (seq, id, channel_id, thread_id, author_id, sent_at, kind, data)
     SELECT w.message_seq,
            CASE WHEN m.id LIKE 'msg_%' THEN 'wake_' || substr(m.id, 5) ELSE m.id END,
            m.channel_id, m.thread_id, m.author_id, m.sent_at, w.kind, w.data
       FROM wake_lines w
       JOIN messages m ON m.seq = w.message_seq`,
    "DROP TABLE wake_lines",
    "ALTER TABLE wake_lines_new RENAME TO wake_lines",
    "CREATE INDEX wake_lines_by_thread ON wake_lines (thread_id, seq)",
    `CREATE TABLE events_new (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL CHECK (kind IN ('posted', 'edited', 'deleted', 'reacted', 'unreacted', 'receipted', 'fired')),
      channel_id TEXT NOT NULL REFERENCES channels (id),
      target_seq INTEGER REFERENCES events (seq),
      message_seq INTEGER GENERATED ALWAYS AS (coalesce(target_seq, seq)) VIRTUAL,
      actor_id TEXT NOT NULL REFERENCES members (id),
      at INTEGER NOT NULL,
      text TEXT,
      mentions TEXT,
      emoji TEXT,
      answers_seq INTEGER REFERENCES events (seq),
      status TEXT CHECK (status IN ('answered', 'silent', 'stopped', 'skipped', 'failed')),
      reply_seq INTEGER REFERENCES messages (seq),
      detail TEXT,
      CHECK ((kind IN ('posted', 'fired')) = (target_seq IS NULL)),
      CHECK ((kind IN ('posted', 'edited')) = (text IS NOT NULL)),
      CHECK ((kind IN ('posted', 'edited')) = (mentions IS NOT NULL)),
      CHECK ((kind IN ('reacted', 'unreacted')) = (emoji IS NOT NULL)),
      CHECK ((kind = 'receipted') = (answers_seq IS NOT NULL)),
      CHECK ((kind = 'receipted') = (status IS NOT NULL)),
      CHECK ((kind = 'receipted' AND status = 'answered') = (reply_seq IS NOT NULL)),
      CHECK (kind <> 'receipted' OR status <> 'failed' OR detail IS NOT NULL),
      CHECK (detail IS NULL OR (kind = 'receipted' AND status IN ('failed', 'skipped', 'answered')))
    ) STRICT`,
    `INSERT INTO events_new (seq, id, kind, channel_id, target_seq, actor_id, at, text, mentions, emoji, answers_seq, status, reply_seq, detail)
     SELECT seq, id, kind, channel_id, target_seq, actor_id, at, text, mentions, emoji, answers_seq, status, reply_seq, detail
       FROM events`,
    "DROP TABLE events",
    "ALTER TABLE events_new RENAME TO events",
    "CREATE INDEX events_by_message ON events (message_seq, seq)",
    `CREATE TABLE requests_new (
      member_id TEXT NOT NULL REFERENCES members (id),
      request_id TEXT NOT NULL,
      message_seq INTEGER NOT NULL REFERENCES events (seq),
      digest TEXT NOT NULL,
      PRIMARY KEY (member_id, request_id)
    ) STRICT, WITHOUT ROWID`,
    `INSERT INTO requests_new (member_id, request_id, message_seq, digest)
     SELECT member_id, request_id, message_seq, digest FROM requests`,
    "DROP TABLE requests",
    "ALTER TABLE requests_new RENAME TO requests",
    `UPDATE read_marks
        SET message_seq = (
              SELECT max(m.seq)
                FROM messages m
               WHERE m.thread_id = read_marks.thread_id
                 AND m.seq < read_marks.message_seq
                 AND m.seq NOT IN (SELECT seq FROM wake_lines)
            )
      WHERE message_seq IN (SELECT seq FROM wake_lines)
        AND EXISTS (
              SELECT 1
                FROM messages m
               WHERE m.thread_id = read_marks.thread_id
                 AND m.seq < read_marks.message_seq
                 AND m.seq NOT IN (SELECT seq FROM wake_lines)
            )`,
    "DELETE FROM read_marks WHERE message_seq IN (SELECT seq FROM wake_lines)",
    "UPDATE receipts SET status = 'silent', reply_seq = NULL, detail = NULL WHERE reply_seq IN (SELECT seq FROM wake_lines)",
    "UPDATE events SET status = 'silent', reply_seq = NULL, detail = NULL WHERE reply_seq IN (SELECT seq FROM wake_lines)",
    "DELETE FROM messages WHERE seq IN (SELECT seq FROM wake_lines)",
  ],
};

const ROOMS_LEFT_AND_DELETED: ChatStep = {
  version: 16,
  statements: [
    "ALTER TABLE members ADD COLUMN left_seq INTEGER NOT NULL DEFAULT 0",
    "CREATE INDEX events_by_target ON events (target_seq)",
    "CREATE INDEX events_by_answers ON events (answers_seq)",
    "CREATE INDEX events_by_reply ON events (reply_seq)",
    "CREATE INDEX reactions_by_event ON reactions (event_seq)",
    "CREATE INDEX receipts_by_reply ON receipts (reply_seq)",
    "CREATE INDEX requests_by_message ON requests (message_seq)",
  ],
};

const LAST_WRITTEN: ChatStep = {
  version: 17,
  statements: ["CREATE INDEX messages_by_author ON messages (channel_id, author_id, seq)"],
};

/** This release's format, which a change to `SCHEMA` changes. */
export const CHAT_FORMAT: ChatFormat = {
  schema: SCHEMA,
  current: SCHEMA_VERSION,
  oldest: { version: 13, release: "3.0.0" },
  steps: [MUTES, WAKE_LINES, ROOMS_LEFT_AND_DELETED, LAST_WRITTEN],
};
