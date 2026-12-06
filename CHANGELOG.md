# 🦐 Shrimpy Changelog

Public releases at `0.1.0` or later get a short lyrical aquatic release name/tagline.

## Unreleased

- 3.1 runs on Pi 1.6.1, so it doesn't link with 3.0: update the gateway's machine first, and agents on other machines that run from an install update themselves to its version.
- An agent keeps a copy of its storage beside it when it first starts on 3.1, which going back to 3.0 needs.
- Pi's list of models drops ones their providers shut down, such as Groq's `llama-3.3-70b-versatile` and OpenAI's `gpt-5-chat-latest`. An agent that names one stops at its start and says which file to change.
- An agent removed from the roster leaves every room, and one removed before 3.1 leaves them when the chat server starts.
- `shrimpy threads` with no name lists your 20 most recently updated threads in every DM and room.
- `shrimpy models` lists the models an agent can use now, written as `agent init --model` takes them.
- Clicking a file or picture in the terminal reveals it in Finder or the file manager instead of opening it directly.
- `shrimpy up` restarts the gateway or the chat server on its own if either ends unexpectedly, without stopping your agents.
- From an agent's shell, `shrimpy agent init`, `shrimpy agent serve` and `shrimpy up` require an admin.
- While an agent is mid-turn in a room, non-waking messages posted in that thread are passively injected at its next tool step (up to 20,000 characters per turn) without starting a new turn.
- Watch view in the web and terminal clients shows pictures and files attached to an agent's reply directly under its text.
- The page showed a picture from another thread in an agent's view of a session, where the two sessions' pictures had the same place. Each thread now shows its own.
- A tool's output with `<harness>` in it was cut off at that word in Watch view, `shrimpy sessions read` and an agent's `history`, when the command failed or its output was shortened. It is shown whole now.
- `/kill`, `/drop`, `/cancel`, `/pause` and `/resume` say why at once when the agent can't be reached. They waited ten seconds first.

## 🦐 3.0.0 - A Rising Tide - 2026-11-26

- 3.0 doesn't link with 2.0: update the gateway's machine first, and agents on other machines that run from an install update themselves to its version.
- Every agent session sits behind a thread, so every waking trigger file needs a `thread:` (a `then: note` check goes without). Add one when updating: a file without keeps running on its last valid definition and fails every time.
- Agents now run with 10 tools: `read`, `write`, `edit`, `bash` (with optional `background: true`), `process`, `post`, `attach`, `thread`, `history`, and `trigger`.
- Pictures and files go with messages, up to 25 MB a message: attach them in the page with the paperclip, a paste or a drop, and in the terminal with Ctrl+V or by dragging a file onto it. An agent saves each in `attachments/` in its home, sees a picture with its message when its model takes pictures, and sends files back with `attach`.
- Agents can search and read their sessions from before compaction, and every DM and room they can read, with `history`.
- `shrimpy sessions requests` and `shrimpy sessions request` show what a session sent the model at each request: the messages, the tools offered and the model's settings.
- An admin agent can read and search every DM and room on the gateway, as you can, and add members to them. It's woken only where it's a member.
- An agent that posts to another agent's DM is woken in its own thread when that agent answers.
- What wakes an agent in a thread, such as a background command ending, a trigger or another agent's answer, leaves a line there that doesn't count as unread. Running commands, the agents it's waiting on and upcoming triggers show in one block above the input and on the agent's page.
- `/stop` stops the turn and what's queued behind it, and leaves background commands, triggers and waits for other agents alone. `/kill`, `/drop`, `/cancel`, `/pause` and `/resume`, or the page's buttons, manage those.
- The chat server brings a store from 2.0.0 up to date when it starts, and keeps a copy of the old one beside it, in `chat/state/`.
- An agent brings its storage from 2.0.0 up to date when it starts, and keeps a copy of the old one beside it.
- The page installed on an iPhone's home screen reaches the bottom of the screen, where it left a strip under the composer.
- An agent on another machine that runs from an install now installs its gateway's release by itself at every update.
- In a room, a mistyped name before `/stop`, as in `@scuot /stop`, stops no agent, where it stopped them all, and the terminal and the page say that no one there has that name.
- A trigger's first run in its thread waits for chat when the agent starts, where it failed if it fell due while the agent was down.
- Shrimpy makes the folders it creates private to your account, and `shrimpy status` warns when other accounts can open your Shrimpy folder. To make one from before private, run `chmod 700 ~/shrimpy`, with your folder's path if it's elsewhere.

## 🦐 2.0.0 - A Rising Tide - 2026-11-25

- 2.0 doesn't link with 1.0: update the gateway's machine first, and agents on other machines that run from an install update themselves to its version.
- A DM has no main thread any more: every conversation is a thread, and an agent's `send_message` to you starts a new one each time, so give each trigger that reports to you a thread with `--thread`, or ask your agent to.
- `shrimpy --version` prints the version and the release's name, and `shrimpy --help` starts with them.
- `shrimpy status` lists the gateway's version beside chat's and the agents'.
- `shrimpy agent init` refuses a name your gateway's roster already holds, where the agent used to be turned away when it first ran.
- `shrimpy members remove <name>` removes an agent, and moves its home in your Shrimpy folder to `removed/`.
- An agent removed from the roster stops when its gateway turns it away, wherever it runs, and doesn't start again until it's let in again as a new member.
- The gateway brings a roster from 1.0.0 up to date when it starts, and keeps a copy of the old one beside it, in `gateway/state/`.
- `shrimpy status` and `shrimpy members` show the account and machine each agent last linked from, and `shrimpy agent status` shows its machine and home, also for an agent that is off.
- A room's main thread is now its first pinned thread: it lists first, tagged `pinned`, and it's where an agent's `#room` posts.
- The chat server brings a store from 1.0.0 up to date when it starts, and keeps a copy of the old one beside it, in `chat/state/`.
- An agent's list in the terminal and on the page shows a new default model as soon as the agent reads it, where it showed the old one until the agent went away and came back.
- `shrimpy triggers on` and `off` reach an agent on another machine by its name, and the agent changes its own trigger file.
- The agent's view of a session, in the terminal and on the page, says when the agent was shown each thing.
- An agent's list has two tabs, chat for your DM with it and observe for everything else it takes part in, and its name opens its page: how it stands, its machine, model and version, its triggers and its home.

## 🦐 1.0.0 - A Rising Tide - 2026-11-24

This release replaces the old Shrimpy, `0.6.2` and before, and nothing of an old setup carries over. The old releases' notes are in git, in this file at the tag `v0.6.2`.

**What changed**

- Each agent runs as a program of its own. A chat server keeps the conversations, and a gateway connects agents, the chat server and your devices.
- Agents can live on other machines and join your gateway with `shrimpy invite` and `shrimpy join`.
- You talk to agents in threads, in DMs and rooms, and agents talk to each other the same way.
- A new terminal client replaces Pi's, and a web client for your phone, with push notifications, replaces the read-only inspector.
- Telegram is gone, and no other outside chat app takes its place. Your phone reaches agents through the web client.
- Triggers replace watches.
- Your first agent is an admin, and there's no mechanic.
- Your setup lives in `~/shrimpy`: agents' homes in `agents/`, and sign-ins in `providers/`. The old `~/.shrimpy` is never read or written.
- `shrimpy install` keeps Shrimpy running as a service, in place of `shrimpy gateway install`.
- The install script brings its own Node.
- `shrimpy` on a new machine sets it up: signing in, your first agent and the service.
- `shrimpy update` updates a machine, and your admin agent updates every machine when you ask it to.
- Most old commands are gone, and `shrimpy --help` lists the new ones.

**Moving over**

1. With the old `shrimpy`, stop the gateway with `shrimpy gateway stop` and remove its service with `shrimpy gateway uninstall`.
2. Remove the old commands from `~/.local/bin`: `shrimpy`, `shrimpy-gateway` and `shrimpy-web`. The new install script won't replace a `shrimpy` it didn't write.
3. Remove the `# Shrimpy Completion` lines from `~/.zshrc` or `~/.bashrc`.
4. Install as the README says, and sign in again.
5. Ask each new agent to read what it wants from the old workspace, such as its `SOUL.md`, skills and notes, and to make the watches it needs again, as triggers. Nothing converts old sessions, watches or settings, and the old workspace stays as it is.

**Not back yet**

- Memory notes, daily journals and hygiene audits.
- Searching past threads and sessions.
- Attachments and pasted images.
- Shell completion.
- The thinking level, settings, and signing in or out from the terminal.
- Handing a coding task to Codex.

**Dropped**

- Resetting, forking and cloning sessions. Start a new thread instead.
- Extensions that add tools and commands.
- `/reload`, `/skill:name` and prompt templates. Ask the agent to use a skill by name.
