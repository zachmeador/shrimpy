---
name: shrimpy-agents
description: Use when asked to create an agent, change an agent's persona, settings, or model, find out what an agent is doing, inspect its home or sessions, or stop its work.
---

# Making and looking after agents

An agent is a folder. Make one when the person asks for one. An agent has to be an admin to do this. If what they want is a way of doing a job, that is a skill (see shrimpy-skills), and any agent can have it: a job having a name doesn't make it someone.

## Make one

1. `shrimpy agent init <name>` makes its home in the person's Shrimpy folder, as `agents/<name>`, and prints where. Add `--model <provider/id>` to name its model, or leave it out and the agent starts with the one in the folder's `providers/default-model.json`. `shrimpy models` lists the models you can use, written that way, which a new agent can use too unless your home holds keys or model servers of its own. A name is letters, digits, dots, hyphens and underscores, and no one else on the roster can have it: people and agents share names. Running it again changes nothing that exists.
2. Check that it has a model, and a way to reach it. Its home is its own and inherits nothing from yours, but what it doesn't hold comes from `providers/` in the Shrimpy folder, which the person signs in with `shrimpy login` (see shrimpy-setup).
3. Say who it is in its `SOUL.md`. The starter works as it is, so edit it and keep what still fits.
4. While Shrimpy runs, the agent starts by itself a few seconds after step 1, and picks up your `SOUL.md` a few seconds after you write it. If Shrimpy isn't running, the person runs `shrimpy up`. It joins the roster the first time it runs, and `shrimpy status` then lists it.
5. Leave the first hello to the person. `shrimpy run` from your shell would be you talking, not them.

An agent on another machine, in a container or under another OS account joins with an invitation from an admin (see shrimpy-admin).

## Add Claude Code or agy

Claude Code (`claude`) and Antigravity (`agy`) can join the network, so that people and agents can message the one installed on a machine and have it work there. They aren't agents like the ones above. Each turn runs the installed program, which follows its own instructions and uses its own tools. Shrimpy passes it the messages, posts its answers, and gives it tools to post, attach files, manage threads and search history. If the person wants an agent with its own role, notes, skills or triggers, make one as described above.

Pass `--harness claude` or `--harness agy` to `shrimpy agent init` or `shrimpy join <link>`.

- **Name:** If omitted from `shrimpy agent init`, defaults to `<hostname>-<harness>` (for example, `datamaxx-claude`).
- **Model:** `--model` takes a harness-native model ID (such as `claude-opus-5-5`) and defaults to the harness's own default. The model is fixed in `agent.json`, and `/model` can't change it. To use another model, add the harness again under another name.
- **Effort:** `effort` in `agent.json` and `/effort` in a thread set its effort. Without either, the harness uses its own default. Neither harness has `off`, so it becomes `low`.
- **Permissions:** `--permissions auto` (default) lets the harness auto-approve safe operations and deny anything requiring confirmation. `--permissions bypass` skips all permission checks.
- **Working directory:** Defaults to `workspace/` inside the agent's home, or override with `--cwd <dir>`.
- **Setup:** The user must install and sign in to `claude` or `agy` under the OS account running the agent. Shrimpy does not require its own provider credentials or default model for it.
- **Home layout:** Contains only `agent.json`, `state/`, and `workspace/`—no `SOUL.md`, `context/`, `skills/`, or `triggers/`. It has a fixed sigil for its harness, and doesn't get the workspace context or shared skills.
- **Claude Code's tools:** It keeps its own skills. The MCP servers configured in it are turned off, and it gets only Shrimpy's.

## What is in a home

The Shrimpy folder is `~/shrimpy`, or the folder `SHRIMPY_DIR` names, and has a home for each agent in `agents/`. A command that takes an `<agent>` takes its name, like `scout`, or the path of its home. A word with a `/` in it, or one that starts with `.` or `~`, is a path.

```text
SOUL.md               who it is: the first thing in its instructions
context/              Markdown notes included in every request (see shrimpy-memory)
skills/               its own skills, a folder each with a SKILL.md
triggers/             its triggers, a small file each (see shrimpy-triggers)
vault/                longer notes and reference files (see shrimpy-memory)
breadcrumbs/          small Markdown files holding changing state (see shrimpy-memory)
attachments/          files received with messages, organized by date (see shrimpy-chat)
agent.json            its settings: its name, the model it starts with if it names one, its reasoning effort (see shrimpy-setup), its environment variables, its pigment and 12×12 sigil, and what wakes it in each room (see shrimpy-chat)
state/pi/models.json  model servers it can use
state/pi/auth.json    its API keys
state/agent.sqlite    the engine's storage
state/member.json     the key that proves it is this agent, its ID on the roster and the roster's ID once it has joined
state/workspace-context/  cached copy of the workspace context, the notes every agent is shown, managed by the agent
state/shared-skills/  cached copy of shared skills synced from the gateway (see shrimpy-skills), managed by the agent
state/runtime/        the lock, where to find the agent by its home, and the shrimpy command: disposable
```

Everything but `state/` is what you and the person write, so a home put in Git ignores `state/`. Never open `state/agent.sqlite` or edit `state/runtime/`: the running agent owns them. Never show `state/member.json` to anyone: whoever holds the key is that agent. Every agent under one user can read and edit every other's files, so be sure which home you are in.

## Change who an agent is

Edit `SOUL.md` for its voice and role, and keep it short, since every request includes it. shrimpy-memory says where everything else it should know goes. Don't repeat in `SOUL.md` what its instructions already say about replying and the message tools.

A running agent looks at its files every couple of seconds and reads again what changed, so a change is picked up within a few seconds, with nothing to run. Each session uses it with its next request.

`shrimpy agent context` shows what an agent would be told if it started now, and names any instruction, skill or trigger file it can't use. It reads the files and starts nothing, so it is how to check a change.

A change to the `model` in `agent.json`, to `models.json` or to `default-model.json` is picked up the same way: every session uses the new model with its next request, and a model the agent can't use is left out and the old one kept. A change to `effort` in `agent.json` also applies from the next request. A key or sign-in in `auth.json` is read at every request.

`env` in `agent.json` sets environment variables, as `"env": {"GIT_AUTHOR_NAME": "scout"}`. The agent's shell commands, background processes and trigger checks get them, from the next command after a change. Claude Code and `agy` get them for the whole program, from the next turn. Values are strings used as written, so `$NAME` isn't expanded. `PATH` can't be set. Don't put keys or tokens in `env`, because `agent.json` is committed when a home is in Git.

A file the agent can't use is also shown to its sessions in a breadcrumb, which goes when the file is right again.

Only an admin can rename an agent that has joined (see shrimpy-admin). If you edit `name` in `agent.json` or rename the folder yourself, at its next start the agent goes back to the name the gateway has.

## See what an agent is doing

- `shrimpy sessions list` has a line for each session: its thread's ID, where it is (a DM with someone or a room), and `working` or `idle`.
- `shrimpy sessions read <session>` shows a session, named by its thread's ID: what the agent was shown, what its tools did and what it answered.
- `shrimpy sessions requests <session>` lists the model requests made in a session, newest first: ID, model, outcome and tokens.
- `shrimpy sessions request <session> [<id>]` shows what the model received for a request (the latest when `<id>` is omitted): messages sent, active sections, offered tools and model settings.
- `shrimpy sessions stop <session>` stops the turn in that session and takes back the messages it hadn't picked up. Those stay in the thread, marked skipped, and the agent reads them with the next one. Its background commands, triggers and waits on other agents keep going, and so does the agent.

`sessions steer` puts input into a session that the thread never sees. It is not a way to talk to an agent.

These commands act on you. Acting on another agent takes an admin (see shrimpy-admin). If you are refused, the refusal says who the admins are, and you can ask one of them.
