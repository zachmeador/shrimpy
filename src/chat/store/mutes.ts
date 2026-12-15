import type { ReportChange } from "./changes.ts";
import type { Sql } from "./sql.ts";
import type { ThreadRecord } from "./threads.ts";

export interface MuteOperations {
  muteThread(memberId: string, thread: ThreadRecord, muted: boolean): void;
  mutedIn(memberId: string, threadId: string): boolean;
  mutedInChannel(memberId: string, channelId: string): string[];
}

export function muteOperations(sql: Sql, report: ReportChange): MuteOperations {
  return {
    muteThread(memberId, thread, muted) {
      const changed = muted
        ? sql.run("INSERT OR IGNORE INTO mutes (member_id, thread_id) VALUES (?, ?)", memberId, thread.id)
        : sql.run("DELETE FROM mutes WHERE member_id = ? AND thread_id = ?", memberId, thread.id);
      if (changed > 0) report({ kind: "personal", memberId, channelId: thread.channelId, threadId: thread.id });
    },
    mutedIn(memberId, threadId) {
      return sql.one("SELECT 1 FROM mutes WHERE member_id = ? AND thread_id = ?", memberId, threadId) !== undefined;
    },
    mutedInChannel(memberId, channelId) {
      const rows = sql.all(
        `SELECT m.thread_id FROM mutes m
           JOIN threads t ON t.id = m.thread_id
          WHERE m.member_id = ? AND t.channel_id = ?
          ORDER BY m.thread_id`,
        memberId,
        channelId,
      ) as { thread_id: string }[];
      return rows.map((row) => row.thread_id);
    },
  };
}
