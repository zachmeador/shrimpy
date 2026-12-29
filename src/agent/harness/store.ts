import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Effort, HarnessKind, SessionItem, TurnFailure } from "../../contracts/agent/index.ts";
import { newId } from "../../lib/ids/index.ts";
import { createListeners } from "../../lib/listeners/index.ts";
import { beforeOpening, copySqlite, sqliteBeside } from "../../lib/migration/node.ts";
import type { EntryPlace } from "../history/index.ts";
import { type ChatInput, type Missed, type Outstanding, type Place, type Snapshot, type TurnOutcome, takenWith, type Unshown, unshownAfter, type Watch } from "../inputs/index.ts";

const FORMAT = { current: 1, oldest: { version: 1, release: "3.2.0" }, steps: [] };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS threads (
  thread TEXT PRIMARY KEY,
  channel TEXT NOT NULL,
  made INTEGER NOT NULL,
  place TEXT,
  session TEXT,
  session_on TEXT,
  pid INTEGER,
  effort TEXT,
  looked INTEGER,
  unacted TEXT NOT NULL DEFAULT '[]',
  missed TEXT NOT NULL DEFAULT '[]',
  usage TEXT NOT NULL DEFAULT '{"input":0,"output":0,"cost":0}',
  failure TEXT
);
CREATE TABLE IF NOT EXISTS inputs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread TEXT NOT NULL,
  input TEXT NOT NULL,
  turn TEXT,
  shown INTEGER NOT NULL DEFAULT 0,
  outcome TEXT
);
CREATE TABLE IF NOT EXISTS items (
  thread TEXT NOT NULL,
  entry INTEGER NOT NULL,
  key TEXT NOT NULL,
  item TEXT NOT NULL,
  PRIMARY KEY (thread, entry)
);
CREATE UNIQUE INDEX IF NOT EXISTS items_by_key ON items (thread, key);
CREATE TABLE IF NOT EXISTS watches (id TEXT PRIMARY KEY, watch TEXT NOT NULL);
`;

/** Session item without its assigned `entry` index. */
export type Drafted = { [K in SessionItem["type"]]: Omit<Extract<SessionItem, { type: K }>, "entry"> }[SessionItem["type"]];

export type Usage = { input: number; output: number; cost: number };

/** Per-thread state persisted for an external-harness agent. */
export interface ThreadRow {
  readonly threadId: string;
  readonly channelId: string;
  readonly place: Place | undefined;
  /** Harness session ID and the harness kind that created it, once assigned. */
  readonly session: { readonly id: string; readonly on: HarnessKind } | undefined;
  /** PID of the active harness process-group leader while a turn is running. */
  readonly pid: number | undefined;
  readonly effort: Effort | undefined;
  readonly looked: number | undefined;
  readonly usage: Usage;
  readonly failure: TurnFailure | null;
}

/** Persisted input record: queued (`turn` unset), running (`turn` set, `outcome` unset), or awaiting receipt delivery (`outcome` set). */
export interface InputRow {
  readonly id: number;
  readonly threadId: string;
  readonly input: Outstanding;
  readonly turn: string | undefined;
  /** True once the harness received this turn's prompt. */
  readonly shown: boolean;
  readonly outcome: TurnOutcome | undefined;
}

/**
 * SQLite store (`state/harness.sqlite`) for an external-harness agent: feed
 * cursor, per-thread harness sessions and effort overrides, queued and running
 * inputs awaiting receipt delivery, session transcript items, and open watches.
 */
export interface HarnessStore {
  readonly recordsId: string;
  feed(): { cursor: number | undefined; store: string | undefined };
  setFeed(cursor: number, store?: string): void;
  thread(threadId: string): ThreadRow | undefined;
  threads(): ThreadRow[];
  /** Atomically advance the feed cursor, upsert thread metadata, and enqueue a chat input. */
  admit(draft: Omit<ChatInput, "earlier" | "missed" | "breadcrumbs">, position: number): void;
  waiting(threadId: string): InputRow[];
  /** Claim all queued inputs for a thread into `turn`, merging any preserved unshown events. */
  start(threadId: string, turn: string): InputRow[];
  /** Mark all inputs in `turn` as delivered to the harness. */
  shown(turn: string): void;
  /** Record `outcome` for `turn` and mark any still-streaming items or running tools as interrupted. */
  ended(turn: string, outcome: TurnOutcome): void;
  /** Return inputs whose turn finished and whose receipts have not yet been delivered. */
  telling(): InputRow[];
  told(id: number): void;
  /** Return inputs that were mid-turn when the agent last exited. */
  interrupted(): InputRow[];
  /** Cancel all queued inputs for `threadId`, preserving their events for the next input. */
  takeBack(threadId: string): InputRow[];
  /** Preserve unshown events from `inputs` for the thread's next turn. */
  keep(threadId: string, inputs: readonly Outstanding[]): void;
  inputs(): InputRow[];
  setSession(threadId: string, session: ThreadRow["session"]): void;
  setProcess(threadId: string, pid: number | undefined): void;
  setEffort(thread: { threadId: string; channelId: string }, effort: Effort | undefined): void;
  addUsage(threadId: string, usage: Usage): void;
  setFailure(threadId: string, failure: TurnFailure | null): void;
  /** Upsert a session transcript item by `key`, preserving its entry number on update. */
  putItem(threadId: string, key: string, item: Drafted): void;
  /** Read up to `limit` session items at or before `before` (or newest if omitted), plus the preceding entry cursor. */
  items(threadId: string, before: number | undefined, limit: number): { items: SessionItem[]; before: number | null };
  /** Search session items matching all `terms`, optionally scoped to a thread or channel and older than the item `before`, newest first. */
  findItems(
    terms: readonly string[],
    where: { threadId?: string; channelId?: string; before?: EntryPlace },
    limit: number,
  ): { threadId: string; item: SessionItem }[];
  watches(): Watch[];
  openWatch(watch: Watch): void;
  dropWatch(id: string): boolean;
  /** Atomically remove watch `id`, enqueue its settled input, and advance the feed cursor. */
  settle(id: string, input: Outstanding & { threadId: string; channelId: string }, position: number): void;
  /** Subscribe to store mutations; callback receives the affected `threadId` or undefined for agent-wide changes. */
  onChange(listener: (threadId: string | undefined) => void): () => void;
  close(): void;
}

type Row = Record<string, unknown>;

const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const json = (value: unknown): unknown => (typeof value === "string" ? JSON.parse(value) : undefined);

function threadOf(row: Row): ThreadRow {
  return {
    threadId: String(row.thread),
    channelId: String(row.channel),
    place: json(row.place) as Place | undefined,
    session: typeof row.session === "string" && typeof row.session_on === "string" ? { id: row.session, on: row.session_on as HarnessKind } : undefined,
    pid: typeof row.pid === "number" ? row.pid : undefined,
    effort: text(row.effort) as Effort | undefined,
    looked: typeof row.looked === "number" ? row.looked : undefined,
    usage: (json(row.usage) as Usage | undefined) ?? { input: 0, output: 0, cost: 0 },
    failure: (json(row.failure) as TurnFailure | undefined) ?? null,
  };
}

function inputOf(row: Row): InputRow {
  return {
    id: Number(row.id),
    threadId: String(row.thread),
    input: JSON.parse(String(row.input)) as Outstanding,
    turn: text(row.turn),
    shown: row.shown === 1,
    outcome: json(row.outcome) as TurnOutcome | undefined,
  };
}

export function openHarnessStore(file: string, home: string, onError: (error: Error) => void): HarnessStore {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("PRAGMA synchronous = FULL");
    const found = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
    const store = { file, beside: sqliteBeside(file), what: `Harness store for agent at ${home}`, program: "the agent", found: found === 0 ? undefined : found, format: FORMAT };
    beforeOpening(store, (to) => copySqlite(db, to));
    db.exec(SCHEMA);
    db.exec(`PRAGMA user_version = ${FORMAT.current}`);
  } catch (error) {
    db.close();
    throw error;
  }

  const changes = createListeners<string | undefined>(onError);
  const meta = (key: string): string | undefined => text((db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as Row | undefined)?.value);
  const setMeta = (key: string, value: string): void => {
    db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(key, value);
  };
  const inOne = <T>(work: () => T): T => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const done = work();
      db.exec("COMMIT");
      return done;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };
  const ensureThread = (threadId: string, channelId: string): void => {
    db.prepare("INSERT INTO threads (thread, channel, made) VALUES (?, ?, ?) ON CONFLICT (thread) DO UPDATE SET channel = excluded.channel").run(
      threadId,
      channelId,
      Date.now(),
    );
  };
  const insertInput = (threadId: string, input: Outstanding): void => {
    db.prepare("INSERT INTO inputs (thread, input) VALUES (?, ?)").run(threadId, JSON.stringify(input));
  };
  const setCursor = (position: number | undefined): void => {
    if (position !== undefined) setMeta("cursor", String(position));
  };
  const rows = (sql: string, ...params: (string | number | null)[]): Row[] => db.prepare(sql).all(...params) as Row[];
  const unshown = (threadId: string): Unshown => {
    const row = db.prepare("SELECT unacted, missed FROM threads WHERE thread = ?").get(threadId) as Row | undefined;
    return { unacted: (json(row?.unacted) as Snapshot[] | undefined) ?? [], missed: (json(row?.missed) as Missed[] | undefined) ?? [] };
  };
  const keepUnshown = (threadId: string, { unacted, missed }: Unshown): void => {
    db.prepare("UPDATE threads SET unacted = ?, missed = ? WHERE thread = ?").run(JSON.stringify(unacted), JSON.stringify(missed), threadId);
  };
  const keepSkipped = (threadId: string, inputs: readonly Outstanding[]): void => {
    if (inputs.length > 0) keepUnshown(threadId, inputs.reduce(unshownAfter, unshown(threadId)));
  };

  if (meta("records") === undefined) setMeta("records", newId("rec"));
  const recordsId = meta("records") ?? "";

  return {
    recordsId,

    feed() {
      const cursor = meta("cursor");
      return { cursor: cursor === undefined ? undefined : Number(cursor), store: meta("store") };
    },

    setFeed(cursor, chatStore) {
      inOne(() => {
        setCursor(cursor);
        if (chatStore !== undefined) setMeta("store", chatStore);
      });
    },

    thread(threadId) {
      const row = db.prepare("SELECT * FROM threads WHERE thread = ?").get(threadId) as Row | undefined;
      return row === undefined ? undefined : threadOf(row);
    },

    threads: () => rows("SELECT * FROM threads ORDER BY made, thread").map(threadOf),

    admit(draft, position) {
      inOne(() => {
        setCursor(position);
        ensureThread(draft.threadId, draft.channelId);
        insertInput(draft.threadId, { ...draft, earlier: [], missed: [] });
        const row = db.prepare("SELECT looked FROM threads WHERE thread = ?").get(draft.threadId) as Row;
        if (draft.place !== undefined) db.prepare("UPDATE threads SET place = ? WHERE thread = ?").run(JSON.stringify(draft.place), draft.threadId);
        if (draft.backlog !== undefined) {
          const looked = Math.max(typeof row.looked === "number" ? row.looked : 0, draft.event.seq);
          db.prepare("UPDATE threads SET looked = ? WHERE thread = ?").run(looked, draft.threadId);
        }
      });
      changes.notify(draft.threadId);
    },

    waiting: (threadId) => rows("SELECT * FROM inputs WHERE thread = ? AND turn IS NULL ORDER BY id", threadId).map(inputOf),

    start(threadId, turn) {
      const taken = inOne(() => {
        const waiting = rows("SELECT * FROM inputs WHERE thread = ? AND turn IS NULL ORDER BY id", threadId).map(inputOf);
        const { inputs, kept } = takenWith(unshown(threadId), waiting.map(({ input }) => input));
        keepUnshown(threadId, kept);
        const update = db.prepare("UPDATE inputs SET input = ?, turn = ? WHERE id = ?");
        waiting.forEach(({ id }, index) => update.run(JSON.stringify(inputs[index]), turn, id));
        db.prepare("UPDATE threads SET failure = NULL WHERE thread = ?").run(threadId);
        return rows("SELECT * FROM inputs WHERE turn = ? ORDER BY id", turn).map(inputOf);
      });
      changes.notify(threadId);
      return taken;
    },

    shown(turn) {
      db.prepare("UPDATE inputs SET shown = 1 WHERE turn = ?").run(turn);
    },

    ended(turn, outcome) {
      const thread = text((db.prepare("SELECT thread FROM inputs WHERE turn = ? LIMIT 1").get(turn) as Row | undefined)?.thread);
      inOne(() => {
        db.prepare("UPDATE inputs SET outcome = ? WHERE turn = ?").run(JSON.stringify(outcome), turn);
        const open = rows("SELECT thread, entry, item FROM items WHERE substr(key, 1, ?) = ?", turn.length + 1, `${turn}:`);
        for (const row of open) {
          const item = JSON.parse(String(row.item)) as SessionItem;
          const closed = cutOff(item);
          if (closed !== item) db.prepare("UPDATE items SET item = ? WHERE thread = ? AND entry = ?").run(JSON.stringify(closed), String(row.thread), Number(row.entry));
        }
      });
      changes.notify(thread);
    },

    telling: () => rows("SELECT * FROM inputs WHERE outcome IS NOT NULL ORDER BY id").map(inputOf),

    told(id) {
      const thread = text((db.prepare("SELECT thread FROM inputs WHERE id = ?").get(id) as Row | undefined)?.thread);
      db.prepare("DELETE FROM inputs WHERE id = ?").run(id);
      changes.notify(thread);
    },

    interrupted: () => rows("SELECT * FROM inputs WHERE turn IS NOT NULL AND outcome IS NULL ORDER BY id").map(inputOf),

    takeBack(threadId) {
      const taken = inOne(() => {
        const waiting = rows("SELECT * FROM inputs WHERE thread = ? AND turn IS NULL ORDER BY id", threadId).map(inputOf);
        keepSkipped(threadId, waiting.map(({ input }) => input));
        const turn = `stopped-${newId("turn")}`;
        const skipped: TurnOutcome = { kind: "skipped" };
        for (const { id } of waiting) db.prepare("UPDATE inputs SET turn = ?, outcome = ? WHERE id = ?").run(turn, JSON.stringify(skipped), id);
        return waiting;
      });
      changes.notify(threadId);
      return taken;
    },

    keep(threadId, inputs) {
      inOne(() => keepSkipped(threadId, inputs));
    },

    inputs: () => rows("SELECT * FROM inputs ORDER BY id").map(inputOf),

    setSession(threadId, session) {
      db.prepare("UPDATE threads SET session = ?, session_on = ? WHERE thread = ?").run(session?.id ?? null, session?.on ?? null, threadId);
      changes.notify(threadId);
    },

    setProcess(threadId, pid) {
      db.prepare("UPDATE threads SET pid = ? WHERE thread = ?").run(pid ?? null, threadId);
    },

    setEffort({ threadId, channelId }, effort) {
      inOne(() => {
        ensureThread(threadId, channelId);
        db.prepare("UPDATE threads SET effort = ? WHERE thread = ?").run(effort ?? null, threadId);
      });
      changes.notify(threadId);
    },

    addUsage(threadId, usage) {
      const row = db.prepare("SELECT usage FROM threads WHERE thread = ?").get(threadId) as Row | undefined;
      const had = (json(row?.usage) as Usage | undefined) ?? { input: 0, output: 0, cost: 0 };
      const now = { input: had.input + usage.input, output: had.output + usage.output, cost: had.cost + usage.cost };
      db.prepare("UPDATE threads SET usage = ? WHERE thread = ?").run(JSON.stringify(now), threadId);
      changes.notify(threadId);
    },

    setFailure(threadId, failure) {
      db.prepare("UPDATE threads SET failure = ? WHERE thread = ?").run(failure === null ? null : JSON.stringify(failure), threadId);
      changes.notify(threadId);
    },

    putItem(threadId, key, item) {
      inOne(() => {
        const kept = db.prepare("SELECT entry FROM items WHERE thread = ? AND key = ?").get(threadId, key) as Row | undefined;
        const last = db.prepare("SELECT MAX(entry) AS entry FROM items WHERE thread = ?").get(threadId) as Row;
        const entry = kept === undefined ? (typeof last.entry === "number" ? last.entry + 1 : 0) : Number(kept.entry);
        const stored = JSON.stringify({ ...item, entry });
        db.prepare("INSERT INTO items (thread, entry, key, item) VALUES (?, ?, ?, ?) ON CONFLICT (thread, entry) DO UPDATE SET item = excluded.item").run(
          threadId,
          entry,
          key,
          stored,
        );
      });
      changes.notify(threadId);
    },

    items(threadId, before, limit) {
      const found = rows(
        before === undefined
          ? "SELECT entry, item FROM items WHERE thread = ? ORDER BY entry DESC LIMIT ?"
          : "SELECT entry, item FROM items WHERE thread = ? AND entry <= ? ORDER BY entry DESC LIMIT ?",
        ...(before === undefined ? [threadId, limit + 1] : [threadId, before, limit + 1]),
      );
      const earlier = found[limit] === undefined ? null : Number(found[limit].entry);
      return { items: found.slice(0, limit).reverse().map((row) => JSON.parse(String(row.item)) as SessionItem), before: earlier };
    },

    findItems(terms, where, limit) {
      const found: { threadId: string; item: SessionItem }[] = [];
      const lowered = terms.map((term) => term.toLowerCase());
      const like = lowered.map(() => " AND item LIKE ? ESCAPE '\\'").join("");
      const patterns = lowered.map((term) => `%${JSON.stringify(term).slice(1, -1).replace(/[\\%_]/g, (found) => `\\${found}`)}%`);
      // Entries are numbered in each thread apart, so what is older than one, in every thread, goes by the row.
      const older = where.before === undefined ? "" : " AND rowid < (SELECT rowid FROM items WHERE thread = ? AND entry = ?)";
      const rest = [...patterns, ...(where.before === undefined ? [] : [where.before.threadId ?? null, where.before.entryId])];
      const all =
        where.threadId !== undefined
          ? rows(`SELECT thread, item FROM items WHERE thread = ?${like}${older} ORDER BY rowid DESC`, where.threadId, ...rest)
          : where.channelId !== undefined
            ? rows(`SELECT thread, item FROM items WHERE thread IN (SELECT thread FROM threads WHERE channel = ?)${like}${older} ORDER BY rowid DESC`, where.channelId, ...rest)
            : rows(`SELECT thread, item FROM items WHERE 1 = 1${like}${older} ORDER BY rowid DESC`, ...rest);
      for (const row of all) {
        const item = JSON.parse(String(row.item)) as SessionItem;
        const said = item.type === "user" || item.type === "assistant" ? item.text : item.type === "tool" ? `${item.name} ${item.args} ${item.output}` : "";
        const lower = said.toLowerCase();
        if (lowered.every((term) => lower.includes(term))) found.push({ threadId: String(row.thread), item });
        if (found.length >= limit) break;
      }
      return found;
    },

    watches: () => rows("SELECT watch FROM watches ORDER BY rowid").map((row) => JSON.parse(String(row.watch)) as Watch),

    openWatch(watch) {
      inOne(() => {
        for (const kept of rows("SELECT id, watch FROM watches")) {
          const other = JSON.parse(String(kept.watch)) as Watch;
          if (other.fromThread === watch.fromThread && other.toThread === watch.toThread) db.prepare("DELETE FROM watches WHERE id = ?").run(String(kept.id));
        }
        db.prepare("INSERT INTO watches (id, watch) VALUES (?, ?)").run(watch.id, JSON.stringify(watch));
      });
      changes.notify(undefined);
    },

    dropWatch(id) {
      const dropped = db.prepare("DELETE FROM watches WHERE id = ?").run(id).changes > 0;
      if (dropped) changes.notify(undefined);
      return dropped;
    },

    settle(id, input, position) {
      inOne(() => {
        setCursor(position);
        db.prepare("DELETE FROM watches WHERE id = ?").run(id);
        ensureThread(input.threadId, input.channelId);
        insertInput(input.threadId, input);
      });
      changes.notify(undefined);
      changes.notify(input.threadId);
    },

    onChange: (listener) => changes.add(listener),

    close() {
      db.close();
    },
  };
}

/** Finalize a streaming assistant item or pending/running tool item as interrupted when a turn ends. */
function cutOff(item: SessionItem): SessionItem {
  if (item.type === "assistant" && item.streaming) return { ...item, streaming: false, ended: { how: "interrupted", detail: null } };
  if (item.type === "tool" && (item.status === "running" || item.status === "pending")) return { ...item, status: "interrupted" };
  return item;
}
