---
name: shrimpy-skills
description: Use when asked to write, edit, share, or fix a skill, or when an agent didn't pick a skill up.
---

# Making a skill

A skill is a folder with a `SKILL.md`: instructions for one kind of job, read when that job comes up. Write one when the person keeps explaining the same job, or when a way of working should go with an agent. A skill teaches. It allows nothing the agent couldn't already do.

## Make one

1. Make `skills/<name>/SKILL.md` in the home of the agent that should have it. The folder's name is the skill's name unless the front matter says another.
2. Start the file with front matter between `---` lines. `description` is required and `name` is optional:

   ```text
   ---
   name: garden-notes
   description: Use when the person asks what to plant, water or prune, or what happened in the garden last week.
   ---
   ```

3. Under it, write the steps. Lead with what to do and put the common case first. Say when doing nothing is right. Keep it short enough to read in the middle of a task, about 80 lines. Check each shrimpy command in it with `--help`, as in `shrimpy agent init --help`.
4. A running agent picks up a new or changed skill within a few seconds. `shrimpy agent context` lists it as the agent will get it.

## Shared skills

Among agents, only an admin changes shared skills, and only when asked (see shrimpy-admin). To share a skill across multiple agents, place its folder in `skills/` in the Shrimpy folder on the gateway machine using the same format as in an agent home. The gateway syncs shared skills to every agent on the network within a few seconds of any change, except Claude Code and `agy`, which don't use Shrimpy's skills. Two optional front matter keys restrict which agents receive a skill, each as a comma-separated list of agent names on one line:

```text
---
description: Use when the user asks about the garden.
exclude-agents: SCREAMO, nervous-bob
---
```

`include-agents` limits the skill to the listed agents; `exclude-agents` delivers it to every agent except those listed. If a skill specifies both keys, the gateway skips it. When the gateway skips a skill or finds an agent name not on the roster, it logs a warning (see shrimpy-setup for where gateway logs appear).

**To replace copies of a skill in several homes, or links to it,** compare them first, and ask the person which to keep if they differ. Copy that one into the shared `skills/` folder, with the agents that had it in `include-agents`. Once `shrimpy agent context --agent <agent>` lists the shared skill as overridden by the agent home, delete that agent's own copy or link. Until then it keeps using its own. This only works for homes on this machine, so message the other agents: ask each for its copy, and later to run the check and delete the copy itself.

The entire skill folder is synced regardless of file type or size, and executable permissions are preserved. Each agent caches its shared skills in `state/shared-skills/`, and `<skills>` points there. Always edit shared skills in the gateway's Shrimpy folder rather than in `state/shared-skills/`, because the agent overwrites its cache on every sync.

## The description decides

Every request carries every skill's name and description, and the agent picks from that list in the middle of something else. It reads the rest of the skill only after it has picked.

- Say when to use it, in the words the person would use. "Use when the person asks what to plant, water or prune" gets picked. "Garden knowledge" doesn't.
- Name the situation, not the contents. What is inside is for after the choice.
- One sentence. Anything longer is paid for on every request.
- If two skills could both fit, each says what sets it apart.

## Where an agent sees it

Under `<skills>`, each entry lists a skill's name, description, and `SKILL.md` path. An agent receives skills from three sources, in precedence order: agent home skills override shared skills, which override built-in skills. Editing a skill in an agent's home therefore overrides it for that agent alone, and `shrimpy agent context` lists any shared skills overridden by the agent home.

Other files in a skill's folder are not shown. The `SKILL.md` can name them by path for the agent to read when it needs them. A folder with no `SKILL.md` is not a skill, and neither is a hidden one.

`shrimpy agent context` shows the `<skills>` section as the agent will get it. A skill with no front matter or no description is left out, and the same output names it and says why.
