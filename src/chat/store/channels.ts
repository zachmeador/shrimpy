import type { Member } from "../../contracts/chat/index.ts";
import { nameKey } from "../../contracts/gateway/index.ts";
import { newId } from "../../lib/ids/index.ts";
import type { ReportChange } from "./changes.ts";
import { type MemberRow, toMember } from "./members.ts";
import type { Sql } from "./sql.ts";
import { insertThread } from "./threads.ts";

/** A channel as stored. A DM has no name of its own; each side sees the other member's. A room's is its own. */
export interface ChannelRecord {
  id: string;
  kind: "dm" | "room";
  name: string | null;
  /** In order of ID, so every member sees the same list. */
  members: Member[];
}

type ChannelMemberRow = { [K in keyof MemberRow]: MemberRow[K] | null } & {
  channel_id: string;
  channel_kind: ChannelRecord["kind"];
  channel_name: string | null;
};

const CHANNEL_WITH_MEMBERS = `
  SELECT c.id AS channel_id, c.kind AS channel_kind, c.name AS channel_name,
         m.id, m.kind, m.name
  FROM channels c
  LEFT JOIN memberships s ON s.channel_id = c.id
  LEFT JOIN members m ON m.id = s.member_id`;

export interface ChannelOperations {
  channel(id: string): ChannelRecord | undefined;
  /** The channels a member belongs to, oldest first. */
  channelsOf(memberId: string): ChannelRecord[];
  /** The channels a member does not belong to, oldest first. */
  channelsWithout(memberId: string): ChannelRecord[];
  /** The DM between two members, in either order. */
  directChannel(first: string, second: string): ChannelRecord | undefined;
  /** Open a DM between two members already on record. It has no thread yet. */
  createDirectChannel(first: Member, second: Member): ChannelRecord;
  /** The room called `name`, whatever the case, if there is one. It is any room, whether or not the caller is in it. */
  roomNamed(name: string): ChannelRecord | undefined;
  /** Make a room with one thread, pinned, with members already on record in it. No other room may have its name. */
  createRoom(name: string, members: Member[], now: number): ChannelRecord;
  /** Put members already on record in a channel. One that is in already stays as it is. */
  addToChannel(channelId: string, members: Member[]): ChannelRecord;
  /** Take members out of a channel. One that is not in it stays as it is. */
  removeFromChannel(channelId: string, memberIds: string[]): ChannelRecord;
  /** The IDs of the members in at least one room. */
  roomMembers(): string[];
  /** Take a member out of every room it is in. Its DMs stay as they are. */
  leaveRooms(memberId: string): void;
  /** Delete a room with everything said in it. */
  deleteRoom(channelId: string): void;
}

const directKey = (first: string, second: string): string => JSON.stringify([first, second].sort());

/**
 * A member joins a channel at the end of the log, so the events it is offered
 * are the ones that come after, never those from before it joined.
 */
function join(sql: Sql, channelId: string, memberId: string): void {
  sql.run(
    `INSERT OR IGNORE INTO memberships (channel_id, member_id, since_seq)
     VALUES (?, ?, (SELECT coalesce(max(seq), 0) FROM events))`,
    channelId,
    memberId,
  );
}

function leave(sql: Sql, channelId: string, memberId: string): boolean {
  sql.run(
    `UPDATE members SET left_seq = max(left_seq, (
       SELECT coalesce(max(e.seq), 0) FROM events e
        WHERE e.channel_id = ?
          AND e.seq > (SELECT since_seq FROM memberships WHERE channel_id = ? AND member_id = ?)))
     WHERE id = ?`,
    channelId,
    channelId,
    memberId,
    memberId,
  );
  return sql.run("DELETE FROM memberships WHERE channel_id = ? AND member_id = ?", channelId, memberId) > 0;
}

function group(rows: ChannelMemberRow[]): ChannelRecord[] {
  const channels = new Map<string, ChannelRecord>();
  for (const row of rows) {
    let channel = channels.get(row.channel_id);
    if (channel === undefined) {
      channel = { id: row.channel_id, kind: row.channel_kind, name: row.channel_name, members: [] };
      channels.set(row.channel_id, channel);
    }
    if (row.id !== null && row.kind !== null && row.name !== null) channel.members.push(toMember({ id: row.id, kind: row.kind, name: row.name }));
  }
  return [...channels.values()];
}

export function channelOperations(sql: Sql, report: ReportChange): ChannelOperations {
  const channel = (id: string): ChannelRecord | undefined => {
    const rows = sql.all(
      `${CHANNEL_WITH_MEMBERS} WHERE c.id = ? ORDER BY m.id`,
      id,
    ) as ChannelMemberRow[];
    return group(rows)[0];
  };
  const stored = (id: string): ChannelRecord => {
    const found = channel(id);
    if (found === undefined) throw new Error(`Channel ${id} was not found`);
    return found;
  };
  return {
    channel,
    channelsOf(memberId) {
      const rows = sql.all(
        `${CHANNEL_WITH_MEMBERS}
         WHERE c.id IN (SELECT channel_id FROM memberships WHERE member_id = ?)
         ORDER BY c.rowid, m.id`,
        memberId,
      ) as ChannelMemberRow[];
      return group(rows);
    },
    channelsWithout(memberId) {
      const rows = sql.all(
        `${CHANNEL_WITH_MEMBERS}
         WHERE c.id NOT IN (SELECT channel_id FROM memberships WHERE member_id = ?)
         ORDER BY c.rowid, m.id`,
        memberId,
      ) as ChannelMemberRow[];
      return group(rows);
    },
    directChannel(first, second) {
      const row = sql.one("SELECT id FROM channels WHERE direct_key = ?", directKey(first, second)) as
        | { id: string }
        | undefined;
      return row === undefined ? undefined : channel(row.id);
    },
    createDirectChannel(first, second) {
      const id = newId("ch");
      sql.run(
        "INSERT INTO channels (id, kind, name, direct_key) VALUES (?, 'dm', NULL, ?)",
        id,
        directKey(first.id, second.id),
      );
      for (const member of [first, second]) join(sql, id, member.id);
      report({ kind: "channel", channelId: id });
      return stored(id);
    },
    roomNamed(name) {
      const row = sql.one("SELECT id FROM channels WHERE room_key = ?", nameKey(name)) as { id: string } | undefined;
      return row === undefined ? undefined : channel(row.id);
    },
    createRoom(name, members, now) {
      const id = newId("ch");
      // No two rooms share a name in the form names are compared in.
      sql.run("INSERT INTO channels (id, kind, name, room_key) VALUES (?, 'room', ?, ?)", id, name, nameKey(name));
      for (const member of members) join(sql, id, member.id);
      insertThread(sql, { channelId: id, name: null, pinned: now, now });
      report({ kind: "channel", channelId: id });
      return stored(id);
    },
    addToChannel(channelId, members) {
      const before = stored(channelId);
      for (const member of members) join(sql, channelId, member.id);
      const after = stored(channelId);
      if (after.members.length !== before.members.length) report({ kind: "channel", channelId });
      return after;
    },
    removeFromChannel(channelId, memberIds) {
      let left = false;
      for (const memberId of memberIds) left = leave(sql, channelId, memberId) || left;
      if (left) report({ kind: "channel", channelId });
      return stored(channelId);
    },
    roomMembers() {
      const rows = sql.all(
        `SELECT DISTINCT s.member_id FROM memberships s
         JOIN channels c ON c.id = s.channel_id
         WHERE c.kind = 'room'`,
      ) as { member_id: string }[];
      return rows.map((row) => row.member_id);
    },
    leaveRooms(memberId) {
      const rooms = sql.all(
        `SELECT s.channel_id FROM memberships s
         JOIN channels c ON c.id = s.channel_id
         WHERE s.member_id = ? AND c.kind = 'room'`,
        memberId,
      ) as { channel_id: string }[];
      for (const { channel_id: channelId } of rooms) {
        leave(sql, channelId, memberId);
        report({ kind: "channel", channelId });
      }
    },
    deleteRoom(channelId) {
      const members = sql.all("SELECT member_id FROM memberships WHERE channel_id = ?", channelId) as { member_id: string }[];
      for (const { member_id: memberId } of members) leave(sql, channelId, memberId);
      const messages = "SELECT seq FROM messages WHERE channel_id = ?";
      const threads = "SELECT id FROM threads WHERE channel_id = ?";
      sql.run(`DELETE FROM attachment_pieces WHERE attachment_id IN (SELECT id FROM attachments WHERE message_seq IN (${messages}))`, channelId);
      sql.run(`DELETE FROM attachments WHERE message_seq IN (${messages})`, channelId);
      sql.run(`DELETE FROM reactions WHERE message_seq IN (${messages})`, channelId);
      sql.run("DELETE FROM receipts WHERE event_seq IN (SELECT seq FROM events WHERE channel_id = ?)", channelId);
      sql.run("DELETE FROM requests WHERE message_seq IN (SELECT seq FROM events WHERE channel_id = ?)", channelId);
      sql.run(`DELETE FROM read_marks WHERE thread_id IN (${threads})`, channelId);
      sql.run(`DELETE FROM mutes WHERE thread_id IN (${threads})`, channelId);
      sql.run("DELETE FROM events WHERE channel_id = ? AND kind = 'receipted'", channelId);
      sql.run("DELETE FROM wake_lines WHERE channel_id = ?", channelId);
      sql.run("DELETE FROM messages WHERE channel_id = ?", channelId);
      sql.run("DELETE FROM events WHERE channel_id = ?", channelId);
      sql.run("DELETE FROM threads WHERE channel_id = ?", channelId);
      sql.run("DELETE FROM channels WHERE id = ?", channelId);
      report({ kind: "channel", channelId });
    },
  };
}
