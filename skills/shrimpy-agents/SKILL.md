---
name: shrimpy-agents
description: Use when the person asks for another agent, wants to change who an agent is or which model it uses, or asks what an agent is doing.
---

# Making and looking after agents

An agent is a folder. Make one when the person asks for one. If what they want is a way of doing a job, that is a skill (see shrimpy-skills), and any agent can have it: a job having a name doesn't make it someone.

## Make one

1. `shrimpy agent init <name>` makes its home in the person's Shrimpy folder, as `agents/<name>`, and prints where. Add `--model <provider/id>` to name its model, or leave it out and the agent starts with the one in the folder's `providers/default-model.json`. `shrimpy models` lists the models you can use, written that way, which a new agent can use too unless your home holds keys or model servers of its own. A name is letters, digits, dots, hyphens and underscores, and no one else on the roster can have it: people and agents share names. Running it again changes nothing that exists.
2. Check that it has a model, and a way to reach it. Its home is its own and inherits nothing from yours, but what it doesn't hold comes from `providers/` in the Shrimpy folder, which the person signs in with `shrimpy login` (see shrimpy-setup).
3. Say who it is in its `SOUL.md`. The starter works as it is, so edit it and keep what still fits.
4. While Shrimpy runs, the agent starts by itself a few seconds after step 1, and picks up your `SOUL.md` a few seconds after you write it. If Shrimpy isn't running, the person runs `shrimpy up`. It joins the roster the first time it runs, and `shrimpy status` then lists it.
5. Leave the first hello to the person. `shrimpy run` from your shell would be you talking, not them.

## Make one somewhere else

An agent can live on another machine, in a container or under another user of this one. The person has the gateway listen for it once, with `shrimpy up --listen <host:port>`. Then `shrimpy invite <name>`, run by the person or an admin agent on the gateway's machine, prints one line, `shrimpy join <link>`, to run where the agent will live. It works once, for fifteen minutes, and only for that name. There `shrimpy login` comes first if the folder has no model, and `shrimpy up` starts the agent and no gateway or chat server. Signing in is the person's step, since it needs them at a browser.

`shrimpy invite <name>` also works for an agent that is on the roster already. Running its `shrimpy join <link>` line in the agent's folder replaces its token on the same roster entry, drops any old link, and updates the gateway's key. That covers a leaked token, a gateway whose key changed and moving a home to another machine.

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
context/              Markdown notes shown in every conversation
skills/               its own skills, a folder each with a SKILL.md
triggers/             its triggers, a small file each (see shrimpy-triggers)
vault/                longer notes it reads when it needs them
breadcrumbs/          small Markdown files holding changing state (see shrimpy-triggers)
agent.json            its settings: its name, the model it starts with if it names one, its reasoning effort (see shrimpy-setup), its environment variables, its pigment and sigil, and what wakes it in each room (see shrimpy-chat)
state/pi/models.json  model servers it can use
state/pi/auth.json    its API keys
state/agent.sqlite    the engine's storage
state/member.json     the key that proves it is this agent, its ID on the roster and the roster's ID once it has joined
state/workspace-context/  its copy of the notes every agent is shown (see shrimpy-setup), which it keeps itself
state/shared-skills/  cached copy of shared skills synced from the gateway (see shrimpy-skills), managed by the agent
state/runtime/        the lock, where to find the agent by its home, and the shrimpy command: disposable
```

Everything but `state/` is what you and the person write, so a home put in Git ignores `state/`. Never open `state/agent.sqlite` or edit `state/runtime/`: the running agent owns them. Never show `state/member.json` to anyone: whoever holds the key is that agent. Every agent under one user can read and edit every other's files, so be sure which home you are in.

## Change who an agent is

Edit `SOUL.md` for its voice and role, and `context/` for what it should always have in mind. Both are shown on every request, so keep them short and put the long material in `vault/`. What every agent should have in mind goes in the workspace context instead, as shrimpy-setup says. Don't repeat in `SOUL.md` what its instructions already say about replying and the message tools.

A running agent looks at its files every couple of seconds and reads again what changed, so a change is picked up within a few seconds, with nothing to run. Each session uses it with its next request.

`shrimpy agent context` shows what an agent would be told if it started now, and names any instruction, skill or trigger file it can't use. It reads the files and starts nothing, so it is how to check a change. It acts on you; add `--agent <agent>` for another agent.

A change to the `model` in `agent.json`, to `models.json` or to `default-model.json` is picked up the same way: every session uses the new model with its next request, and a model the agent can't use is left out and the old one kept. A change to `effort` in `agent.json` also applies from the next request. A key or sign-in in `auth.json` is read at every request.

`env` in `agent.json` sets environment variables, as `"env": {"GIT_AUTHOR_NAME": "scout"}`. The agent's shell commands, background processes and trigger checks get them, from the next command after a change. Claude Code and `agy` get them for the whole program, from the next turn. Values are strings used as written, so `$NAME` isn't expanded. `PATH` can't be set. Don't put keys or tokens in `env`, because `agent.json` is committed when a home is in Git.

A file the agent can't use is also shown to its sessions in a breadcrumb, which goes when the file is right again.

## Rename an agent

An admin renames an agent with `shrimpy members rename <from> <to>`. It keeps its ID on the roster, its rooms, its DMs and their history. Its home in `agents/` is renamed to match:

- **Running:** it finishes its running turns first, then renames its folder and restarts from there. Background commands keep running, but one that uses the old absolute path or runs `shrimpy` will fail.
- **Stopped on this machine:** the command renames the folder at once.
- **Stopped on another machine:** the folder is renamed when the agent next starts.

A home outside `agents/` keeps its folder. Update anything that names the old folder or mentions the agent by its old name, such as scripts, notes and other agents' triggers. Editing `name` in `agent.json` or renaming the folder yourself doesn't rename an agent that has joined: at its next start it goes back to the name the gateway has.

## See what an agent is doing

- `shrimpy sessions list` has a line for each session: its thread's ID, where it is (a DM with someone or a room), and `working` or `idle`.
- `shrimpy sessions read <session>` shows a session, named by its thread's ID: what the agent was shown, what its tools did and what it answered.
- `shrimpy sessions requests <session>` lists the model requests made in a session, newest first: ID, model, outcome and tokens.
- `shrimpy sessions request <session> [<id>]` shows what the model received for a request (the latest when `<id>` is omitted): messages sent, active sections, offered tools and model settings.
- `shrimpy sessions stop <session>` stops the turn in that session and takes back the messages it hadn't picked up. Those stay in the thread, marked skipped, and the agent reads them with the next one. Its background commands, triggers and waits on other agents keep going, and so does the agent.

`sessions steer` puts input into a session that the thread never sees. It is not a way to talk to an agent.

These act on you too, and take `--agent <agent>` for another agent: its name on the roster, which reaches it through the gateway wherever it lives, or the path of its home on this machine. `shrimpy triggers on` and `off` by an agent's name ask that agent to change its own file, wherever it lives. `shrimpy triggers add` and `remove`, `shrimpy wake` and `shrimpy agent context` read or change the files of a home, so they work only on an agent whose home is on this machine. An agent can change its own, so ask one that lives elsewhere. Your own sessions and triggers are yours to look at and stop; another agent's take an admin: every person is one, the first agent a setup has starts as one, and any other agent is one once it has been promoted. If you are refused, the refusal says who the admins are, and you can ask one of them. `shrimpy members` lists them, and an admin can run `shrimpy members promote <name>` to make an agent one.

An admin removes an agent with `shrimpy members remove <name>`, which ends its ways in, frees its name and takes it out of every room. Its DMs stay, with what was said in them. A home in the Shrimpy folder's `agents/` moves, with every file, to `removed/`, so a running `shrimpy up` stops the agent. A home that lives elsewhere stays there, and its agent stops once the gateway turns it away as removed, notes it in its `state/member.json`, and doesn't start again until a new invitation lets it in as a new member. An agent can't remove itself. Delete files only when the person asks you to.
