# 🦐 Shrimpy Changelog

Public releases at `0.1.0` or later get a short lyrical aquatic release name/tagline.

Unreleased changes are in `changelog/`, one file per change.

## 🦐 3.2.1 - A Rising Tide - 2026-12-30

### Changed

- Shrimpy has moved to [shrimpy-corp/shrimpy](https://github.com/shrimpy-corp/shrimpy) on GitHub. Update every machine to 3.2.1, because older versions can't find later releases.
- If you run Shrimpy from a git checkout, clone the new repository. `git pull` can't switch an old checkout to it.

### Fixed

- With more than 12 agents in groups, the agents pane lists each agent once, inside its group. Some used to be listed twice.

## 🦐 3.2.0 - A Rising Tide - 2026-12-30

### Upgrading

- 3.2 runs on Pi 1.12.0 and doesn't link with 3.1. Update the gateway's machine first. Agents on other machines that run from an install as a service then update themselves, and the terminal client on another machine offers to update when you open it.
- An agent on another machine that you started by hand with `shrimpy up` installs 3.2 but keeps running 3.1, and can't be messaged, until you stop `shrimpy up` there and start it again.
- Before you update, make sure that the gateway, the chat server and every agent you want to keep have run on 3.1.0, including agents you rarely start. 3.2 can't read data that an older release left, so an agent that last ran on 3.0 won't start. A machine on 3.0 updates to 3.1.0 first, and one on 2.0 to 3.0.0 before that.
- Pi's model list drops 78 models. An agent set to one stops when it starts, and names the file to change. OpenAI and Azure lose `gpt-5`, `gpt-5-mini`, `gpt-5-nano`, `gpt-5-pro`, `o3` and `o3-pro`. Z.ai loses `glm-4.7`, `glm-5-turbo`, `glm-5.2`, `glm-5.2-highspeed` and `glm-5.3-highspeed`. The rest are on Amazon Bedrock, Cloudflare AI Gateway, GitHub Copilot, Hugging Face, Meta, NVIDIA, OpenCode, OpenRouter, Together and Vercel AI Gateway.
- If several agents have copies of a skill, or links to it, move it to `skills/` in the Shrimpy folder on the gateway's machine, so that there is one to keep up to date. The `shrimpy-skills` skill has the steps. Until then, each agent keeps using its own copy.
- On Linux, if your service runs from a git checkout, run `shrimpy install` again to get the out-of-memory fix below. `shrimpy update` does this for you.
- If you might go back to 3.1, keep the backups that the first start on 3.2 makes of the gateway's, the chat server's and each agent's data.

### Added

- `shrimpy agent init --harness <claude|agy>` adds Claude Code or Antigravity's `agy` to the network, so you and your agents can message the one installed on a machine and have it work there. It follows its own instructions, and has no `SOUL.md`, `context/`, Shrimpy skills or triggers.
- `"effort"` in `agent.json` sets how much an agent's model reasons before it answers: `off`, `low`, `medium`, `high`, `xhigh` or `max`. `/effort <level>` sets it for one thread, and `/effort default` goes back to the agent's.
- Skills in `skills/` in the Shrimpy folder on the gateway's machine now go to every agent on the network except Claude Code and `agy`. `include-agents` or `exclude-agents` in a skill's front matter limits which agents get it.
- Admins can rename an agent with `shrimpy members rename <from> <to>`. It keeps its rooms, DMs and history, and its folder in `agents/` gets the new name.
- Admins can put agents in a group with `shrimpy members group <group> <agent>...`.
- You can leave a room with `shrimpy rooms remove <room> <your name>`. Admins can also remove other members, delete a room and its history with `shrimpy rooms delete <room>`, and create a room without joining it with `shrimpy rooms new <name> <member>... --without-me`.
- `"env"` in `agent.json` sets environment variables for an agent's shell commands, background commands and trigger checks, or for Claude Code or `agy`.
- Typing `@` in a room's thread lists its agents to choose from, in the web and terminal clients.
- Search in the web and terminal clients also finds agents by name.
- The new `shrimpy-memory` skill tells agents where to keep what they learn and how to keep it up to date. The new `shrimpy-admin` skill tells admin agents how to manage agents, rooms, and shared context and skills, and how to check other agents' homes for problems.
- An agent can review its threads every night and save the facts it forgot to write down. This is off until you ask the agent to set it up.
- Custom servers in `models.json` can use the `anthropic-messages` API. `"authHeader": true` sends the API key as `Authorization: Bearer`, which gateways such as Databricks need.
- Pi's model list has new models, such as Claude Opus 5.6 and Claude Sonnet 5.6.

### Changed

- Agents now reason at `medium` effort by default, except Claude Code and `agy`. In 3.1, reasoning was off, except on models that can't turn it off, which used a default of their own, such as `high` on Claude Opus 5.5. Where it was off, answers now take longer and use more output tokens. To turn it off again, set `"effort": "off"` in `agent.json`.
- With more than 12 agents, the web and terminal clients list the 8 you last wrote to in a DM. Under them, a line for each group opens its agents, or an `all` line opens every agent if none is in a group.
- An agent's `history` search lists matches newest first, whichever thread they are in, and can go back to older ones. It used to miss recent matches in long-lived threads.
- Agents are told to save facts they will need again while they work, since a new thread doesn't know what was said in the others.
- Breadcrumbs are truncated at 4,000 characters instead of 1,000, and a message carries up to 16,000 characters of them instead of 10 files.
- In an agent's files, `context/` opens as one page in the web and terminal clients. It shows every file the agent reads from there, in the agent's order, then what the agent skips and why.
- In the web client's file tree, clicking a folder's arrow or name expands it, and the arrow at the end of its row opens its page.
- On a phone or a tablet, Return adds a line to a message in the web client, and the send button sends it. With a keyboard attached, Ctrl+Enter or Cmd+Enter sends it too.
- On a phone, the web client lists agents and rooms in two columns. On a tablet, or a folding phone turned sideways, they fill the screen until you open one. The terminal client does the same from 96 to 127 columns.
- Several inputs queued for an agent take one row, such as "16 queued". It opens to list them in the web client, and Ctrl+O lists the first four in the terminal client.
- The lighthouse's lamp is always lit, and goes dark only without a connection to the gateway.
- The terminal client's header no longer shows Shrimpy's version and release name. `shrimpy --version` prints them.

### Fixed

- On Linux, an agent's shell command that runs out of memory no longer stops the whole Shrimpy service. Only the command is killed, and the agent sees that it was.
- When a model reaches its max output tokens before it starts a reply, or in a tool call, the message now shows as failed, with the reason. It used to look as if the agent had chosen not to reply, or had finished. A reply that is cut off partway is still posted and counts as answered, and is now marked as truncated.
- Compaction summaries are no longer cut off at about 13,000 tokens, which could make every later turn in a thread fail.
- You now get a push notification when a turn fails that was started by a trigger, a background command or another agent's reply.
- The web client no longer signs out a browser that is still in use. It used to after 400 days, or 180 in Brave.
- One-time triggers can be scheduled in threads the agent hasn't worked in yet.
- A stray `</think>` from a model no longer shows at the end of a reply, or keeps a DM reply from being posted when `END` follows it.
- Agents can read, write and edit files whose path starts with `@` or has Unicode spaces, such as the full-width space.
- When an agent opens a `history` match in a long entry, the words it searched for are no longer cut off.
- Search in the web and terminal clients says "Newest 50 messages" when there may be more than it shows. It used to give 50 as the number of matches.
- A message queued for an agent shows its own words. It used to start with what the agent is told about the thread.
- Wide Markdown tables in the web client wrap their text and scroll sideways instead of squeezing narrow columns.
- The web client's file viewer shows images of up to 100 MB, except AVIF. It used to refuse any over 10 MB.
- In the web client's file viewer, the back button goes to the page the file was opened from, not to the file opened before it.
- In the web client, the browser's Back no longer skips a page that you left while an agent was answering.
- In the terminal client, going back from a message opened from search selects that result again, not the first one.
- iPhones and iPads no longer zoom in on the web client when you tap an input in landscape or on a tablet.
- The web client on an iPhone's home screen no longer has an empty band above a thread's header.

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
