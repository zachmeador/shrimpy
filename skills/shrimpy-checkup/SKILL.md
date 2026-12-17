---
name: shrimpy-checkup
description: Use when the person asks you to check on or clean up agents' homes, or asks why an agent's requests have grown big or costly.
---

# Checking on agents' homes

Every request an agent makes carries Shrimpy's instructions, the workspace context, the agent's `SOUL.md`, every Markdown file under its `context/`, and the name and description of every skill it has. So 100,000 tokens of notes in an agent's `context/` are paid for on every request, in every conversation. A checkup finds what makes an agent's requests big, and files it can't use, and tells the person. How an agent arranges the rest of its home is its own choice, so leave that alone.

Checking your own home needs no admin. Checking another agent's does (see shrimpy-agents).

## Look

Go through the agents `shrimpy members` lists.

1. **What each request carries.** `shrimpy sessions list --agent <agent>` names its sessions. `shrimpy sessions request <session> --agent <agent>` shows that session's latest request, and under Sections gives the size of each part in characters, about four to a token. `shrimpy` is Shrimpy's own, and `workspace` is the workspace context, the same for every agent. `soul` and `context` are the agent's, and `skills` lists Shrimpy's skills and its own.
2. **Which notes.** For a home on this machine, `find -L <home>/context -iname '*.md' -exec wc -c {} + | sort -n` lists its notes by size, with the total last.
3. **What doesn't work.** `shrimpy agent context --agent <agent>` ends with the files the agent can't use and why, such as a skill with no description. It reads the home's files, so the home has to be on this machine.
4. **Triggers that wake for nothing.** `shrimpy triggers --agent <agent>` lists each trigger with its schedule, and `shrimpy triggers show <name> --agent <agent>` shows how its latest occurrences ended. An occurrence that wakes the agent costs as much as a message does.

For an agent on another machine, steps 1 and 4 work through the gateway. Ask that agent to run steps 2 and 3 itself and tell you what they print.

## What to raise

- An agent whose `soul`, `context` and `skills` together pass about 40,000 characters, around 10,000 tokens.
- A workspace context past the same size, since every agent carries it.
- Any file an agent can't use.
- A trigger that fires every few minutes or hours and mostly ends `silent`. A check (see shrimpy-triggers) would wake it only when there is news.

If nothing passes these, tell the person the homes are in order, with each agent's total, and stop.

## Who fixes it

Tell the person what you found: the agent, the file, its size and what it costs. Then post the same to the agent whose home it is (see shrimpy-chat), and let it decide what stays in `context/` and where the rest goes, since it knows what its notes are for.

Change, move or delete another agent's files only when the person asks you to. Never touch a home's `state/`. The workspace context is `context/` in the Shrimpy folder on the gateway's machine: edit it only when the person asks.

## On a schedule

If the person wants a checkup regularly, such as weekly, make yourself a trigger for it (see shrimpy-triggers) whose prompt says to follow the shrimpy-checkup skill and to write only END when nothing needs raising.
