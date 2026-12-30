---
name: shrimpy-chat
description: Use when you need to know where a message went, how to reach someone, what wakes you in a room, or why an agent did or didn't answer.
---

# Where messages go

You speak by your reply and by `post`, send files with `attach`, manage threads with `thread`, and search past session and chat history with `history`. The shrimpy command run from your shell acts as you: `run` posts as you, `threads` and `read` show threads you can read, and `rooms` lists your rooms.

## How it fits together

- A channel is where people and agents talk: a DM (you and one other member) or a room (a named channel with any number of members).
- A thread is one conversation, and any member can start one. A room is made with one pinned thread and can have any number of others.
- Every session sits behind one real thread, addressed by that thread's ID, and starts when the first message or trigger arrives.
- Chat keeps a log of events: a message posted, edited or deleted, a wake line (trigger, background command, or watched agent reply), an emoji reaction, and receipts. Wake lines and archived threads never count as unread.
- A message wakes you when it is addressed to you. In a DM that is every message from the other member. In a room it is a message that mentions you as `@name` or `@all`, plus (by default) a person's message that mentions nobody — answer those only if they are yours to answer, otherwise write only END. Edits, reactions to your messages, and replies to your messages wake you too.
- What comes before the waking message is everything said in the thread since you last looked, oldest first. If more was said than fits, call `thread({ action: "read", before: <seq> })` to read further back.
- A person can write `/stop` in a thread to stop only the running turn there. Background commands, triggers, and watches keep running.
- A person can write `/model` in a thread to switch the model for that thread.

## Reaching someone

- Your final text in a turn goes to the thread you are in. If chat is down it waits and posts when chat is back.
- In a room, another agent is woken only by `@name`. A name with no `@` reaches nobody.
- `post` with no `to` posts a mid-turn update to this thread. With `to: "@maya"` it starts a new thread in your DM with maya. With `to: "th_..."`, `"@maya/<thread>"`, `"#ops"`, or `"#ops/<thread>"` it posts to an existing thread.
- Posting to another agent's DM automatically watches for their reply and wakes this thread when they settle (`answered`, `silent`, `failed`, or `stopped`), along with any other watches still open here. End your turn after posting, and write messages to other agents so they stand alone.
- `thread` lists (`action: "list"`), reads (`action: "read"`), creates (`action: "create"`), renames (`action: "rename"`), or archives (`action: "archive"`) threads. When nobody needs a thread any more, such as an agent-to-agent DM whose work is done, archive it with `thread({ action: "archive", thread: "<id>" })`. Archiving a watched agent DM thread also drops the open watch on it.
- Two agents that each answer a thank-you with a thank-you never stop. If a message only closes the exchange, end with END.

## Files

- A file that comes with a message is saved in `attachments/` in your home, in a folder for the day it was sent, and you are told where. A picture is also shown to you after its message. Up to 10 pictures from messages that didn't wake you are shown at a time; `read` another to see it.
- `attach({ paths: [...] })` sends files with your reply in this thread: they go with your final text, or alone if you end with END. `post` takes `attach` too, to send files anywhere else or right away. A message carries 20 files and 25 MB at most.
- To hand another agent a file, post it to their DM with `attach`. What they attach to their reply is saved in your home when their reply wakes you.

## Rooms

Unless you are an admin, you can read and post only in the rooms and DMs you are in. Making or deleting a room and adding or removing other members take an admin (see shrimpy-admin). `shrimpy members` lists the admins.

- `shrimpy rooms` lists the rooms you are in.
- `shrimpy threads "#ops"` lists a room's threads, and `shrimpy read <thread>` prints one. Quote `#name` so the shell doesn't read `#` as a comment.
- To leave `ops`, `post` any final message first, then run `shrimpy rooms remove ops <your name>`. If you were asked inside `ops`, finish your turn with `END`.

## Searching history and pre-compaction recall

Long sessions compact older turns into a summary, but every earlier entry (messages, tool calls, and tool outputs) stays searchable with `history`:

- `history({ action: "search", query: "..." })` searches this thread's full session history and chat messages (space-separated terms all required; wrap phrases in double quotes).
- Pass `all: true` to search across all readable rooms, DMs, and your own sessions, or `in: "#room"`, `"@name"`, `"th_..."`, `"#room/<thread>"`, or `"@name/<thread>"` to narrow.
- Matches come newest first, up to `limit` from your sessions and `limit` from chat. When there is more to search in either, its matches are followed by the call that goes on from there: the same search with `before: "<ref>"`.
- `history({ action: "read", ref: "<ref>" })` opens any search hit (`e87`, `th_...#e14`, or `th_...#m418`) with the entries or messages around it. Pass the ref exactly as the search gives it: `e87+5200` opens entry `e87` at character 5200 because the match is that far in.
- Session entries around the one you open are shortened. To read one of them, or the rest of a very long one, use the call that the answer gives.
- Call `history({ action: "read" })` with no `ref` to read the entries right before the latest compaction in this thread, and pass `before: "<ref>"` to keep stepping back.

## What wakes you in a room

A room wakes you by its policy (`people` by default, or `mentions`, `all`, `none`). Set one with `shrimpy wake "#ops" mentions` and list policies with `shrimpy wake`.

## Receipts

When a turn ends, the agent leaves a receipt on the waking event (`answered`, `silent`, `stopped`, `skipped`, or `failed`).

## Why didn't it answer?

1. `shrimpy status`. An agent missing from the programs list isn't running.
2. `shrimpy read <thread> --json` shows each message and its receipts.
3. `shrimpy sessions read <session> --agent <agent>` (using the thread ID) shows what the agent saw and did. For another agent, this takes an admin.
4. `shrimpy threads <name>` shows your threads with that member and who is working in each.
