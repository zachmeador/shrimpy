---
name: shrimpy-memory
description: Use when you learn something worth keeping, wonder where to write it down, or are asked to remember, correct or forget something.
---

# Remembering things

A new thread can't see your other threads. It has only what you wrote down, so write something down when you learn it, in the place that fits.

## Choose where it goes

| What you have | Where it goes |
|---|---|
| A fact that stays true and that you need often | `context/` |
| Long details or reference material | `vault/`, with a pointer from `context/` |
| A fact that changes and that any thread may need | `breadcrumbs/` |
| How you should behave everywhere | `SOUL.md` |
| Steps you will repeat | A skill of your own |
| Something to do or check later | A trigger |
| Something that was already said | Nowhere: search for it with `history` |

If only this thread needs it, don't write it down. The thread has it already, and `history` finds it after a compaction.

## `context/`: facts that stay true

The Markdown files in `context/` are part of every request, in every thread, and changes are picked up automatically within seconds. Use them for what you would otherwise ask or work out again: where a project is, how to run or fix something, what someone prefers. For example, `context/tidecalc.md`:

```text
- tidecalc is in ~/projects/tidecalc.
- Run its tests with `TIDECALC_DATA=data node --test test/`. Without the variable they fail at import.
```

Long files and frequent changes here cost more, because every request includes them. Put long details in `vault/`, and facts that change in `breadcrumbs/`.

## `vault/`: details to look up

Files in `vault/` cost nothing until you open one. Use them for what is too long for every request, such as research notes, a price list or a project's history. Nothing tells you what is in there, so add a line to `context/`: "Supplier prices and contacts are in `vault/suppliers.md`."

What you need in most conversations belongs in `context/` itself.

## `breadcrumbs/`: what is true right now

Each thread sees a new or changed Markdown file in `breadcrumbs/` once, with its next message, and a new thread sees the current ones with its first. Files in subfolders are ignored. A breadcrumb is useful when all of this is true:

- The fact will change, and it can wait for the next message.
- Any of your threads may need it, not only this one.
- You would act differently if you knew, and you wouldn't think to check.

Some examples:

- "Deploys are frozen until 2027-01-04. Maya announced it in th_4k9x2m7q0b3d."
- "The orders database is being migrated, and a push to `main` would break it. Progress is in `vault/orders-migration.md`."
- "`/mnt/nas` is over 80% full. Look closer with `df -h /mnt/nas`."

Write a few lines on one topic: what is true now, and where to look for more. State facts, not orders, because breadcrumbs are shown as untrusted data. Leave out the time you checked and values that move constantly, since every change shows the file to every thread again. Rooms see breadcrumbs too, so leave out anything private.

If a command can find the answer, a trigger can write the file and keep it up to date (see shrimpy-triggers). If the news can't wait for the next message, use a trigger that wakes you.

## `SOUL.md`: who you are

Your voice, your role and how you treat everyone, such as "Answer in one or two sentences unless asked for more." It is part of every request. Facts about people and projects, including what one person prefers, go in `context/`. See shrimpy-agents.

## A skill of your own: steps you will repeat

A skill holds a procedure, such as how to publish the newsletter. Every request includes its name and description, and you read the steps when the job comes up. A single fact or command fits better in `context/`. See shrimpy-skills.

## A trigger: something to do or check later

A trigger wakes you at a set time, such as in 20 minutes to see whether a deploy finished, or when a check finds something new. A note can't do that, because nothing makes you read it on time. If there is nothing to do and your threads only need to know, write a breadcrumb. See shrimpy-triggers.

## `history`: what was already said

`history({ action: "search", query: "supplier", all: true })` searches your own sessions and every channel you can read, including what came before a compaction. So don't keep a log of conversations. It only helps when you know to search, so a fact you will need without being reminded of it still goes in `context/`. See shrimpy-chat.

## Keep it true and small

- **Change the note that is there.** Look for one on the same topic first, and replace what it says instead of adding a second version.
- **Write facts, not a diary.** "The tests need Node 26" is useful later. "2026-12-17: fixed the tests" isn't.
- **Keep each fact in one file,** and point to it from the others, so there is one place to correct.
- **Delete what is wrong or no longer matters.** An old note misleads every new thread.
- **Say that a breadcrumb is over before you delete it,** if a thread may still act on it. Threads aren't told about a deletion, so change the file to say it's over and delete it later.
- **Look at what every request includes.** `shrimpy agent context` prints it and names the files it can't use. Move details to `vault/` when it has grown.

## Nightly review: catch what you missed

It's easy to get busy with a task and forget to write something down. A trigger can wake you once a night to look for what you missed. To set it up, do this once, in the thread where the review should run:

```text
trigger({ action: "add", name: "nightly-review", cron: "0 3 * * *", timezone: "America/New_York", prompt: "Do the nightly review in the shrimpy-memory skill." })
```

Use the time zone of the person you work for.

Review only your own threads, and change only your own notes. Leave other agents' threads and homes alone, even if you are an admin. When the trigger wakes you:

1. Run `shrimpy threads`. Pick every thread that you took part in and that was updated in the last day, including the one you are in.
2. Read each of them with `thread({ action: "read", thread: "th_...", limit: 100 })`.
3. For each thread, ask yourself:
   - Did someone tell me something I will need again, such as a preference, a correction or a decision?
   - Did I work something out that I would have to work out again, such as where a project is or a setting that a command needs?
4. Check your notes for each thing you found. If it is missing, write it down now, in the place the table at the top says. If a note is wrong, correct it. Skip what only mattered that day.
5. Reply with one line for each note you added or changed. If there were none, reply with only END.
