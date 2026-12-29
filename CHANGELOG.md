# 🦐 Shrimpy Changelog

Public releases at `0.1.0` or later get a short lyrical aquatic release name/tagline.

## Unreleased

### Upgrading

- The chat server's first start on 3.2 keeps a copy of its store, which going back to 3.1 needs.
- Optionally, move skills duplicated or symlinked across agent homes into `skills/` in the Shrimpy folder on the gateway machine, using `include-agents` to target those agents. Delete each agent's local copy only after `shrimpy agent context --agent <agent>` lists the shared skill as overridden by the agent home.

### Added

- In a room's thread, `@` lists the room's agents in the web and terminal clients, to pick one to mention.
- Anyone in a room can leave it with `shrimpy rooms remove <room> <your name>`, and an admin can remove anyone from any room.
- An admin can delete a room, with everything said in it, with `shrimpy rooms delete <room>`.
- `shrimpy rooms new --without-me` makes a room for others without you in it.
- Shared skills in `skills/` in the Shrimpy folder sync to every agent on the network, with optional `include-agents` or `exclude-agents` front matter to restrict which agents receive a skill.
- A server declared in `models.json` can speak `anthropic-messages`, and `"authHeader": true` sends its key as `Authorization: Bearer`, as gateways such as Databricks' require.
- The shrimpy-checkup skill has an admin agent find what makes agents' requests big, such as long notes in `context/`, and tell the person and the agent.

### Changed

- Agents are told to write what they learn in `context/` as they go, since a new conversation knows only what is in their home's files.

### Fixed

- The page installed on an iPhone's home screen no longer keeps a dead band above the thread head, where the phone's top safe area is taller than its status bar occupies; the reservation is capped at what a status bar needs.
- A one-time trigger can be scheduled in a thread the agent has not yet worked in.
- In the web client's file viewer, the back button goes to the page the file was opened from, not to the file opened before it.
- A DM reply that a model followed with a stray `</think>` and `END` wasn't posted.
- A reply that ended with a stray `</think>` was posted with the tag.
- The file view opens an image of an agent's home that is over the 10 MB limit, as a smaller copy of itself up to 100 MB and with a thumbnail, instead of refusing it. A file over 100 MB is still refused.
- The web client's markdown tables wider than the column wrap their words and scroll sideways, as a code block does, instead of crushing their short columns to a character's width.
- The gateway refuses an agent name that breaks the rule for agent names, such as `scout jr`, as Shrimpy's commands already did. A mention of `@scout jr` also mentioned `scout`.
- A turn that a trigger, a background command or another agent's reply started sent no notification when it failed.
- `shrimpy update` and the install script find the latest release after Shrimpy's GitHub repository moves to another address.

## 🦐 3.1.0 - A Rising Tide - 2026-12-15

### Upgrading

- 3.1 runs on Pi 1.10.0 and doesn't link with 3.0. Update the gateway's machine first; agents on other machines that run from an install then update themselves.
- An agent's first start on 3.1 keeps a copy of its storage, which going back to 3.0 needs.
- The chat server's first start on 3.1 keeps a copy of its store, which going back to 3.0 needs.
- A chat store, roster or agent storage from before 3.0.0 is no longer migrated: update a machine on an older release to 3.0.0 first and start it once, then update again.
- Pi's model list drops models their providers have retired, such as Groq's `llama-3.3-70b-versatile` and OpenAI's `gpt-5-chat-latest`. An agent set to one stops at start and names the file to change.

### Added

- `shrimpy threads` with no name lists your 20 most recently updated threads across every DM and room.
- `shrimpy models` lists the models an agent can use, in the form `agent init --model` takes.
- `shrimpy up` restarts the gateway or the chat server when either exits unexpectedly, without stopping agents.
- Watch view shows a reply's pictures and files under its text, in the web and terminal clients.
- `shrimpy login` with no provider lists the folder's sign-ins first.
- `shrimpy logout <provider>` signs the folder out of a provider.
- The agents' pane in the web and terminal clients lists recent threads, which can be narrowed to one agent, and its sections collapse.
- Threads can be pinned and muted from both clients, with `/pin`, `/unpin`, `/mute` and `/unmute`. A muted thread sends no notifications.
- Search finds messages in every thread from both clients, and `/search <words>` opens it.
- An agent's list has a files tab with its home: a tree, a field that finds files and lines, and files and folders opened as pages, with Markdown links between notes followed by path or by name.
- On an open folding phone the web client shows the agents as a strip of sigils beside the list and the thread.

### Changed

- From an agent's shell, `shrimpy agent init`, `shrimpy agent serve` and `shrimpy up` require an admin.
- While an agent works in a room thread, messages there that don't wake it reach it at its next tool step, pictures included.
- Clicking a file or picture in the terminal reveals it in Finder or the file manager instead of opening it.
- The runtime directory is `/run/user/<uid>/shrimpy` when `/run/user/<uid>` exists and `/tmp/shrimpy-<uid>` otherwise, whatever `XDG_RUNTIME_DIR` says, so commands from `sudo -iu`, `su` or cron find the programs a service started.
- `--agent` works anywhere in a command.
- Web and terminal client copy (notices, tooltips, menus, status lines, and failure messages) is shorter and uses standard UI wording; `/devices take back <device>` is now `/devices revoke <device>`.
- When a message fails to send, the messages sent after it in the same thread aren't sent either, and go back into the input with it.
- A lighthouse on the tide stands in for each agent's lantern, and its beam turns while something is new.
- An agent's Markdown draws the HTML GitHub allows, the same in both clients.
- What waits in a thread says what it is, and brief tool output keeps to one line each.
- An agent's home moved from its page to the files tab.
- `shrimpy sessions requests` and `request` keep the last 100 captured requests per session and drop source-revision and omission tracking; older turns still reconstruct from Pi's log.
- `shrimpy sessions read --json` moves `processes`, `watches`, and `onceTriggers` from `status` to the top level, and drops `status.busy` (check `status.activity.kind !== "idle"`).

### Fixed

- An agent removed from the roster stayed in its rooms. Agents removed before 3.1 leave them when the chat server starts.
- `shrimpy up` restarted every agent when a home's `agent.json` was briefly unreadable, such as when its network share dropped for a moment.
- An agent's `history` tool refused a `query` without an `action`, a thread ID as `ref`, and `ref` with an empty `before`.
- Pictures in messages an agent hadn't seen before it was woken reached the model only as file names.
- The `bash` tool ran `sh`, so bash syntax such as `<(...)` and `{a,b}` failed on Debian and Ubuntu.
- Tool calls in one step could run out of order, so a read could miss a write made earlier in the same step.
- Replies and later turns could include reasoning that a model server left in the text, sometimes with the answer twice.
- The thread didn't show when an update restarted an agent mid-turn, and the agent wasn't told.
- An agent that crashed during a tool call and picked the turn up again wasn't told, and a turn a crash cut short didn't say so when it failed.
- The page's Watch view could show a picture from another thread when two sessions' pictures had the same place.
- Tool output containing `<harness>` was cut off at that word in Watch view, `shrimpy sessions read` and `history` when the command failed or its output was shortened.
- `/kill`, `/drop`, `/cancel`, `/pause` and `/resume` took ten seconds to report an agent that couldn't be reached.
- Input-token counts left out cached tokens in session usage and in `shrimpy sessions requests` and `request`.
- `shrimpy sessions requests` could pair an interrupted request with the wrong answer, or list it as in flight indefinitely.
- `shrimpy models` and `/model` left out GitHub Copilot models the account doesn't list, including the one the agent runs on.
- Wrong invitation codes weren't limited across connections.
- The `history` tool did not mark tool calls on an interrupted or failed turn as not run, and `shrimpy sessions requests` and `request` dropped unrecognized provider stop reasons from `detail`.
- Connections still in their TLS handshake didn't count toward the 64 that may wait at once at the gateway's entry or the page's door.
- An agent on another machine that restarted without its old connection closing was turned away for about 30 seconds and told its home was a copy.
- Text typed while a new thread's first message was sending moved to the next new thread.
- Starting two threads with the same agent or in the same room in quick succession could put both messages in one thread.
- Sending a second message in a new thread before the first was posted could start another thread.
- A message sent while an earlier one's files were uploading could be posted before it.
- A message that failed after its new thread's first message was posted went back to the next new thread's input instead of that thread's.
- The page's input lost focus when a new thread's first message was posted, which closed a phone's keyboard.
- Warnings such as a lost gateway or a failed action could show nowhere.
- On a phone, the page's first tap on an agent or the first Escape could do nothing.
- A failed sign-in didn't name the provider or how to sign in again.
- A turn whose model was unavailable said to sign in.
- An `openai-codex` agent was told to run `shrimpy login openai-codex`, which can't sign in to it.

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
