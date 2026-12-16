CREATE TABLE store (
  id TEXT NOT NULL
) STRICT;
CREATE TABLE members (
  id TEXT NOT NULL PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('person', 'agent')),
  name TEXT NOT NULL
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
CREATE TABLE reactions (
  message_seq INTEGER NOT NULL REFERENCES messages (seq),
  member_id TEXT NOT NULL REFERENCES members (id),
  emoji TEXT NOT NULL,
  event_seq INTEGER NOT NULL REFERENCES events (seq),
  PRIMARY KEY (message_seq, member_id, emoji)
) STRICT, WITHOUT ROWID;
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
CREATE TABLE read_marks (
  member_id TEXT NOT NULL REFERENCES members (id),
  thread_id TEXT NOT NULL REFERENCES threads (id),
  message_seq INTEGER NOT NULL REFERENCES messages (seq),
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
CREATE TABLE mutes (
      member_id TEXT NOT NULL REFERENCES members (id),
      thread_id TEXT NOT NULL REFERENCES threads (id),
      PRIMARY KEY (member_id, thread_id)
    ) STRICT, WITHOUT ROWID;
CREATE TABLE "wake_lines" (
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
CREATE TABLE "events" (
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
CREATE TABLE "requests" (
      member_id TEXT NOT NULL REFERENCES members (id),
      request_id TEXT NOT NULL,
      message_seq INTEGER NOT NULL REFERENCES events (seq),
      digest TEXT NOT NULL,
      PRIMARY KEY (member_id, request_id)
    ) STRICT, WITHOUT ROWID;
INSERT INTO store (id) VALUES ('store_m3kn5yd511dr');
INSERT INTO members (id, kind, name) VALUES ('mem_zach', 'person', 'zach');
INSERT INTO members (id, kind, name) VALUES ('mem_scout', 'agent', 'scout');
INSERT INTO members (id, kind, name) VALUES ('mem_crab', 'agent', 'crab');
INSERT INTO channels (id, kind, name, direct_key, room_key) VALUES ('ch_ft2b8fj92m76', 'dm', NULL, '["mem_scout","mem_zach"]', NULL);
INSERT INTO channels (id, kind, name, direct_key, room_key) VALUES ('ch_ndhbn5hcp3xn', 'room', 'ops', NULL, 'ops');
INSERT INTO channels (id, kind, name, direct_key, room_key) VALUES ('ch_fqss78zwndad', 'dm', NULL, '["mem_crab","mem_scout"]', NULL);
INSERT INTO memberships (channel_id, member_id, since_seq) VALUES ('ch_fqss78zwndad', 'mem_crab', 10);
INSERT INTO memberships (channel_id, member_id, since_seq) VALUES ('ch_fqss78zwndad', 'mem_scout', 10);
INSERT INTO memberships (channel_id, member_id, since_seq) VALUES ('ch_ft2b8fj92m76', 'mem_scout', 0);
INSERT INTO memberships (channel_id, member_id, since_seq) VALUES ('ch_ft2b8fj92m76', 'mem_zach', 0);
INSERT INTO memberships (channel_id, member_id, since_seq) VALUES ('ch_ndhbn5hcp3xn', 'mem_crab', 8);
INSERT INTO memberships (channel_id, member_id, since_seq) VALUES ('ch_ndhbn5hcp3xn', 'mem_scout', 8);
INSERT INTO memberships (channel_id, member_id, since_seq) VALUES ('ch_ndhbn5hcp3xn', 'mem_zach', 8);
INSERT INTO threads (id, channel_id, name, archived, revision, preview, message_count, last_seq, updated_at, pinned) VALUES ('th_1z9e92680wgr', 'ch_ft2b8fj92m76', NULL, 0, 0, 'How full is the disk?', 4, 6, 1797220480000, NULL);
INSERT INTO threads (id, channel_id, name, archived, revision, preview, message_count, last_seq, updated_at, pinned) VALUES ('th_ajr4y3v27fzc', 'ch_ft2b8fj92m76', 'deploys', 0, 0, 'The log from last night.', 2, 8, 1797220780000, NULL);
INSERT INTO threads (id, channel_id, name, archived, revision, preview, message_count, last_seq, updated_at, pinned) VALUES ('th_1fv5tgd6wj5v', 'ch_ndhbn5hcp3xn', NULL, 0, 0, '@zach the deploy is stuck.', 2, 10, 1797220960000, 1797220840000);
INSERT INTO threads (id, channel_id, name, archived, revision, preview, message_count, last_seq, updated_at, pinned) VALUES ('th_adkr376w8vmb', 'ch_fqss78zwndad', 'plans', 0, 0, 'Shall we sync the ROMs?', 1, 11, 1797221140000, NULL);
INSERT INTO messages (seq, id, channel_id, thread_id, author_id, text, preview, sent_at, edited_at, deleted, mentions) VALUES (1, 'msg_1w4a64v0t6cw', 'ch_ft2b8fj92m76', 'th_1z9e92680wgr', 'mem_zach', 'How full is the disk?', 'How full is the disk?', 1797220180000, NULL, 0, '[]');
INSERT INTO messages (seq, id, channel_id, thread_id, author_id, text, preview, sent_at, edited_at, deleted, mentions) VALUES (2, 'msg_dwjrstdyj9vz', 'ch_ft2b8fj92m76', 'th_1z9e92680wgr', 'mem_scout', '91%, mostly old logs.', '91%, mostly old logs.', 1797220240000, NULL, 0, '[]');
INSERT INTO messages (seq, id, channel_id, thread_id, author_id, text, preview, sent_at, edited_at, deleted, mentions) VALUES (6, 'msg_w3vxdbpm5kf4', 'ch_ft2b8fj92m76', 'th_1z9e92680wgr', 'mem_scout', 'I can clear them tonight.', 'I can clear them tonight.', 1797220480000, NULL, 0, '[]');
INSERT INTO messages (seq, id, channel_id, thread_id, author_id, text, preview, sent_at, edited_at, deleted, mentions) VALUES (7, 'msg_81dvvxa75g1q', 'ch_ft2b8fj92m76', 'th_ajr4y3v27fzc', 'mem_zach', 'The log from last night.', 'The log from last night.', 1797220720000, NULL, 0, '[]');
INSERT INTO messages (seq, id, channel_id, thread_id, author_id, text, preview, sent_at, edited_at, deleted, mentions) VALUES (8, 'msg_nrr6k1d414pg', 'ch_ft2b8fj92m76', 'th_ajr4y3v27fzc', 'mem_scout', 'Deployed 3.0.0.', 'Deployed 3.0.0.', 1797220780000, NULL, 0, '[]');
INSERT INTO messages (seq, id, channel_id, thread_id, author_id, text, preview, sent_at, edited_at, deleted, mentions) VALUES (9, 'msg_atzyk5vfebym', 'ch_ndhbn5hcp3xn', 'th_1fv5tgd6wj5v', 'mem_scout', '@zach the deploy is stuck.', '@zach the deploy is stuck.', 1797220900000, NULL, 0, '["mem_zach"]');
INSERT INTO messages (seq, id, channel_id, thread_id, author_id, text, preview, sent_at, edited_at, deleted, mentions) VALUES (10, 'msg_qe4vyb6zgk51', 'ch_ndhbn5hcp3xn', 'th_1fv5tgd6wj5v', 'mem_crab', 'Looking.', 'Looking.', 1797220960000, NULL, 0, '[]');
INSERT INTO messages (seq, id, channel_id, thread_id, author_id, text, preview, sent_at, edited_at, deleted, mentions) VALUES (11, 'msg_kp6j0260tpg6', 'ch_fqss78zwndad', 'th_adkr376w8vmb', 'mem_crab', 'Shall we sync the ROMs?', 'Shall we sync the ROMs?', 1797221140000, NULL, 0, '[]');
INSERT INTO reactions (message_seq, member_id, emoji, event_seq) VALUES (2, 'mem_zach', '👍', 4);
INSERT INTO receipts (event_seq, member_id, status, reply_seq, detail) VALUES (1, 'mem_scout', 'answered', 2, NULL);
INSERT INTO read_marks (member_id, thread_id, message_seq) VALUES ('mem_zach', 'th_1z9e92680wgr', 2);
INSERT INTO attachments (id, owner_id, request_id, name, media_type, size, received, width, height, created_at, message_seq, position) VALUES ('att_7h7nwn30ty8f', 'mem_zach', 'zach-3', 'deploy.log', 'text/plain', 17, 17, NULL, NULL, 1797220660000, 7, 0);
INSERT INTO attachment_pieces (attachment_id, start, data) VALUES ('att_7h7nwn30ty8f', 0, X'6465706C6F7920332E302E303A206F6B0A');
INSERT INTO wake_lines (seq, id, channel_id, thread_id, author_id, sent_at, kind, data) VALUES (5, 'wake_v8ft2hf4d69g', 'ch_ft2b8fj92m76', 'th_1z9e92680wgr', 'mem_scout', 1797220420000, 'trigger', '{"kind":"trigger","name":"disk-check","firedAt":1797220420000,"prompt":"Check the disk.","output":"91%"}');
INSERT INTO events (seq, id, kind, channel_id, target_seq, actor_id, at, text, mentions, emoji, answers_seq, status, reply_seq, detail) VALUES (1, 'evt_amjwa12r9k92', 'posted', 'ch_ft2b8fj92m76', NULL, 'mem_zach', 1797220180000, 'How full is the disk?', '[]', NULL, NULL, NULL, NULL, NULL);
INSERT INTO events (seq, id, kind, channel_id, target_seq, actor_id, at, text, mentions, emoji, answers_seq, status, reply_seq, detail) VALUES (2, 'evt_jah41gj47z0k', 'posted', 'ch_ft2b8fj92m76', NULL, 'mem_scout', 1797220240000, '91%, mostly old logs.', '[]', NULL, NULL, NULL, NULL, NULL);
INSERT INTO events (seq, id, kind, channel_id, target_seq, actor_id, at, text, mentions, emoji, answers_seq, status, reply_seq, detail) VALUES (3, 'evt_gc5adsm07edq', 'receipted', 'ch_ft2b8fj92m76', 1, 'mem_scout', 1797220300000, NULL, NULL, NULL, 1, 'answered', 2, NULL);
INSERT INTO events (seq, id, kind, channel_id, target_seq, actor_id, at, text, mentions, emoji, answers_seq, status, reply_seq, detail) VALUES (4, 'evt_5bw58tmepeb8', 'reacted', 'ch_ft2b8fj92m76', 2, 'mem_zach', 1797220360000, NULL, NULL, '👍', NULL, NULL, NULL, NULL);
INSERT INTO events (seq, id, kind, channel_id, target_seq, actor_id, at, text, mentions, emoji, answers_seq, status, reply_seq, detail) VALUES (5, 'evt_xjqs28x64jn0', 'fired', 'ch_ft2b8fj92m76', NULL, 'mem_scout', 1797220420000, NULL, NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO events (seq, id, kind, channel_id, target_seq, actor_id, at, text, mentions, emoji, answers_seq, status, reply_seq, detail) VALUES (6, 'evt_b9sn5awj83wt', 'posted', 'ch_ft2b8fj92m76', NULL, 'mem_scout', 1797220480000, 'I can clear them tonight.', '[]', NULL, NULL, NULL, NULL, NULL);
INSERT INTO events (seq, id, kind, channel_id, target_seq, actor_id, at, text, mentions, emoji, answers_seq, status, reply_seq, detail) VALUES (7, 'evt_fj75t52nt0ay', 'posted', 'ch_ft2b8fj92m76', NULL, 'mem_zach', 1797220720000, 'The log from last night.', '[]', NULL, NULL, NULL, NULL, NULL);
INSERT INTO events (seq, id, kind, channel_id, target_seq, actor_id, at, text, mentions, emoji, answers_seq, status, reply_seq, detail) VALUES (8, 'evt_xvd621sjq0sj', 'posted', 'ch_ft2b8fj92m76', NULL, 'mem_scout', 1797220780000, 'Deployed 3.0.0.', '[]', NULL, NULL, NULL, NULL, NULL);
INSERT INTO events (seq, id, kind, channel_id, target_seq, actor_id, at, text, mentions, emoji, answers_seq, status, reply_seq, detail) VALUES (9, 'evt_4c8myre1bd3n', 'posted', 'ch_ndhbn5hcp3xn', NULL, 'mem_scout', 1797220900000, '@zach the deploy is stuck.', '["mem_zach"]', NULL, NULL, NULL, NULL, NULL);
INSERT INTO events (seq, id, kind, channel_id, target_seq, actor_id, at, text, mentions, emoji, answers_seq, status, reply_seq, detail) VALUES (10, 'evt_a87m7mw6zk4t', 'posted', 'ch_ndhbn5hcp3xn', NULL, 'mem_crab', 1797220960000, 'Looking.', '[]', NULL, NULL, NULL, NULL, NULL);
INSERT INTO events (seq, id, kind, channel_id, target_seq, actor_id, at, text, mentions, emoji, answers_seq, status, reply_seq, detail) VALUES (11, 'evt_52teb6q0hwv3', 'posted', 'ch_fqss78zwndad', NULL, 'mem_crab', 1797221140000, 'Shall we sync the ROMs?', '[]', NULL, NULL, NULL, NULL, NULL);
INSERT INTO requests (member_id, request_id, message_seq, digest) VALUES ('mem_crab', 'crab-1', 10, '9fcdce93fafd50d6263ca3fe6c98c3ea420d55d1aa6837194af3d1ce2eaca3be');
INSERT INTO requests (member_id, request_id, message_seq, digest) VALUES ('mem_crab', 'crab-2', 11, 'a8fc81bbd2e47f3123de87a276389e03e6b5f14d51036f095c4ec06b6bccfcb1');
INSERT INTO requests (member_id, request_id, message_seq, digest) VALUES ('mem_scout', 'scout-1', 2, 'da7f286aa8bee074669b19147d6eaef3a79178d9903f192a690da36e74ada01f');
INSERT INTO requests (member_id, request_id, message_seq, digest) VALUES ('mem_scout', 'scout-2', 5, '2585d846e73fd4f485d4a2959df6871121938710a55793a731395f864b38c91c');
INSERT INTO requests (member_id, request_id, message_seq, digest) VALUES ('mem_scout', 'scout-3', 6, '125a853387e4dc63ab41e6e3955033b021f22690d350ca46d1ce57ec2e5e226d');
INSERT INTO requests (member_id, request_id, message_seq, digest) VALUES ('mem_scout', 'scout-4', 8, '82dbc19648c0cb130c74d65fa28ac6ae82749bfc59416b79535bab53b75cfc26');
INSERT INTO requests (member_id, request_id, message_seq, digest) VALUES ('mem_scout', 'scout-5', 9, '19ce444bf9fedf3ffff0afe2b60c85342333cc4c10256ec1acaa03476eb75dea');
INSERT INTO requests (member_id, request_id, message_seq, digest) VALUES ('mem_zach', 'zach-1', 1, '0436408ed87bbf2836ed8bdc7c348d4195933e10d89c0b37094e4061ed8db1ea');
INSERT INTO requests (member_id, request_id, message_seq, digest) VALUES ('mem_zach', 'zach-2', 2, '1743324daf141975327064d73d2ce1aa2b11969294ee4656383ea4eef3980286');
INSERT INTO requests (member_id, request_id, message_seq, digest) VALUES ('mem_zach', 'zach-4', 7, 'f82ddb1caabd1e93d955352dae9a992f0a3fbf6e5238a52233478f86f898a433');
PRAGMA user_version = 15;
