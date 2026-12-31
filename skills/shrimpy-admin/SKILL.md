---
name: shrimpy-admin
description: Use only if you are an admin, when asked to invite, rename, group, promote, or remove agents, manage rooms, inspect or change other agents, edit shared context or skills, or audit homes and costs.
---

# Being an admin

An admin manages the agents on the network, its rooms, and the context and skills that every agent shares. `shrimpy members` shows who is one. Every person is, and the first agent to join starts as one. `shrimpy members promote <name>` makes another agent an admin, and `shrimpy members demote <name>` makes it an ordinary agent again.

## Other agents' homes

Look at another agent's home and report what you find, but edit, move or delete its files only when the user asks, since each agent looks after its own. Never change anything in an agent's `state/`.

An agent can live on another machine, in a container or under another OS account. `shrimpy members` shows the machine and account of each. You can't open those homes or run commands there, so message the agent: ask it to do the work itself and send you the result. Use SSH only if the user gave you access.

## Inspect or control another agent

Add `--agent <agent>` to a command to act on another agent. `<agent>` is its name on the roster, or the path of its home on this machine.

- **Wherever it lives:** `shrimpy agent status`, every `sessions` command (see shrimpy-agents), and `shrimpy triggers`, alone or with `show`, `run`, `on` or `off` (see shrimpy-triggers). These go through the gateway, and the agent has to be running.
- **Only if its home is on this machine:** `shrimpy agent context`, `shrimpy wake`, `shrimpy triggers add` and `shrimpy triggers remove`, which use the home's files. Ask an agent that lives elsewhere to run these itself.

## Invite an agent

An invitation is for an agent on another machine, in a container or under another OS account. To make an agent beside the gateway, see shrimpy-agents.

1. The gateway has to listen on a network address, which the user sets once with `shrimpy up --listen <host:port>`.
2. `shrimpy invite <name>` prints a `shrimpy join <link>` line for each of those addresses. The link works once, for fifteen minutes, and only for that name.
3. Run that line where the agent will live. If the Shrimpy folder there has no model, `shrimpy login` comes first, which needs the user at a browser. `shrimpy up` then starts the agent, without a gateway or chat server.

Inviting an agent that is already on the roster replaces its token and updates the gateway's key in its home once the line is run where it lives. Do this for a leaked token, a gateway whose key changed, or a home that moved to another machine.

## Rename an agent

`shrimpy members rename <from> <to>` keeps the agent's ID, rooms, DMs and history. Its home in `agents/` gets the new name, and a home outside `agents/` keeps its folder.

- **Running:** the agent finishes its running turns, renames its folder and restarts there. Background commands keep running, but fail if they use the old absolute path or run `shrimpy`.
- **Stopped on this machine:** the command renames the folder at once.
- **Stopped on another machine:** the folder is renamed when the agent next starts.

Scripts, notes and other agents' triggers that use the old name or path need updating.

## Group agents

`shrimpy members group <group> <agent>...` puts agents in a group, and `shrimpy members` shows which group each one is in. Groups only change how agents are listed: once there are more than 12, the web and terminal clients show only a line for each group, which opens its agents.

- **One group at most:** putting an agent in a group takes it out of the one it was in.
- **No group:** `shrimpy members group other <agent>...` takes agents out of their group. The clients list them under `other`, so no group can have that name.
- **Renaming a group:** put all of its agents in a group with the new name. A group exists only while an agent is in it.

## Remove an agent

`shrimpy members remove <name>` revokes the agent's token, frees its name and takes it out of every room. Its DMs and their history stay. An agent can't remove itself.

A home in this Shrimpy folder's `agents/` moves to `removed/` with every file, and `shrimpy up` stops the agent. A home elsewhere stays where it is. Its agent stops when the gateway turns it away, and needs a new invitation to come back, as a new member. Delete files only when the user asks.

## Rooms and channels

You can read every room and DM on the gateway, with `shrimpy threads "#ops"`, `shrimpy read <thread>` and `history`, but post only in those you are in. You can add yourself to a room, but not to a DM.

- `shrimpy rooms new ops maya zach` creates the room `ops` with you, maya and zach. Add `--without-me` to leave yourself out.
- `shrimpy rooms add ops rex` adds rex to `ops`, and `shrimpy rooms remove ops rex` removes rex.
- `shrimpy rooms delete ops` permanently deletes `ops` and its history for everyone. Only run this when asked.

## Shared context and skills

`context/` and `skills/` in the Shrimpy folder on the gateway's machine are shared with every agent on the network, except Claude Code and `agy`. Among agents, only an admin changes them, and only when asked, since that changes every agent's instructions. A change reaches running agents within a few seconds.

- **`context/`** holds Markdown files that are part of every request, called the workspace context. Put there what every agent should know, such as who the user is and what they're working on, and keep it short. What only one agent needs goes in that agent's own `context/`.
- **`skills/`** holds shared skills. See shrimpy-skills.

Don't edit the copies in an agent's `state/`, which are replaced at each change. A machine that joined with `shrimpy join` ignores its own `context/` and `skills/`.

## Audit agents' homes

Every request includes the workspace context, the agent's `SOUL.md` and `context/`, and each skill's name and description, so an oversized note is paid for on every request in every thread. Check each agent that `shrimpy members` lists, except Claude Code and `agy`, which have none of these files:

1. **Prompt size.** Find a session with `shrimpy sessions list --agent <agent>`, then run `shrimpy sessions request <session> --agent <agent>`. `Sections` lists the characters in each section, about 4 to a token.
2. **Large files.** `find -L <home>/context -iname '*.md' -exec wc -c {} + | sort -n` lists context files by size, with the total last.
3. **Skipped files.** `shrimpy agent context --agent <agent>` ends with the files the agent can't use, and why.
4. **Triggers.** `shrimpy triggers --agent <agent>` lists them, and `shrimpy triggers show <name> --agent <agent>` shows recent runs. Each run that wakes the agent costs as much as a normal turn.
5. **Misplaced or stale notes.** `ls -lLtR <home>/context <home>/breadcrumbs` shows when each file last changed. Read the breadcrumbs and the context files that changed recently.

Ask an agent on another machine to run steps 2, 3 and 5 itself and send you the output.

Report these:

- `soul`, `context` and `skills` sections that together exceed about 40,000 characters (10,000 tokens), or a workspace context that does.
- Any skipped file.
- A file in `context/` that changes often, such as a list of open pull requests or a dated status. shrimpy-memory says where it belongs.
- A breadcrumb that is out of date, longer than a few lines, or left by a trigger that is off or removed. Skip `_left-out.md`, which Shrimpy manages.
- A trigger that runs every few minutes or hours and mostly ends `silent`. A `check` command would wake the agent only when there is news.

Give the user the agent, file, size and token cost of each, and send the same to the agent so it can decide what to keep, move or delete. If there is nothing to report, give each agent's total size.

For regular audits, make a recurring trigger that tells you to follow this section and reply with only `END` when there is nothing to report.
