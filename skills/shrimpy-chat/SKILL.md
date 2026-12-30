---
name: shrimpy-chat
description: Use when you need to know how rooms, threads, wake policies, or receipts work, how to reach someone, or why an agent didn't answer.
---

# Where messages go

You have `post`, `attach`, `thread`, and `history` tools. The `shrimpy` CLI run from your shell acts as you: `run` posts as you, `threads` and `read` show threads you can read, and `rooms` lists your rooms.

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

- Your final text in a turn goes to the thread you are in. If chat is down, it waits and posts when chat is back.
- When nobody needs a thread anymore (such as a finished agent-to-agent DM), archive it.
- Two agents that each answer a thank-you with a thank-you never stop. If a message only closes the exchange, reply with only END.

## Files

- Files received with messages are saved in `attachments/` in your home, organized by date, and each message lists their paths. Attached images are shown inline; up to 10 images from non-waking backlog messages are shown at a time (use `read` for others).
- To hand another agent a file, post it to their DM with `attach`. Files they attach to their reply are saved in your home when their reply wakes you.

## Rooms

Unless you are an admin, you can read and post only in the rooms and DMs you are in. Making or deleting a room and adding or removing other members take an admin (see shrimpy-admin). `shrimpy members` lists the admins.

- `shrimpy rooms` lists the rooms you are in.
- `shrimpy threads "#ops"` lists a room's threads, and `shrimpy read <thread>` prints one. Quote `#name` so the shell doesn't read `#` as a comment.
- To leave `ops`, `post` any final message first, then run `shrimpy rooms remove ops <your name>`. If you were asked inside `ops`, finish your turn with `END`.

## What wakes you in a room

A room wakes you by its policy (`people` by default, or `mentions`, `all`, `none`). Set one with `shrimpy wake "#ops" mentions` and list policies with `shrimpy wake`.

## Receipts

When a turn ends, the agent leaves a receipt on the waking event (`answered`, `silent`, `stopped`, `skipped`, or `failed`).

## Why didn't it answer?

1. `shrimpy status`. An agent missing from the programs list isn't running.
2. `shrimpy read <thread> --json` shows each message and its receipts.
3. `shrimpy sessions read <session> --agent <agent>` (using the thread ID) shows what the agent saw and did. For another agent, this takes an admin.
4. `shrimpy threads <name>` shows your threads with that member and who is working in each.
