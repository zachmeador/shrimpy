# 🦐 Open

Active gaps, bugs, and open UX work. Remove an item when it's fixed or dropped, and add new gaps in the change that finds them. Decisions waiting on the owner go under `## Waiting on the owner`. Earlier low-priority items are preserved in git at `c041ebda`.

## Waiting on the owner

- **Lists served twice:** `Agent` and `Session` both serve an agent's running commands, watches, and one-time triggers, so clients hold both and merge them. `SessionSummary` also carries its ID twice, and whether a session is working is said three ways (`busy`, `activity`, `working`). Dropping a repeat needs a new contract version with a mapping for each older one.
- **Request records only grow:** Every model request is recorded for `Session.requests`, and nothing removes a record. After a compaction each record also stores the summary again, because the reminder added to it counts as a change. How many to keep changes what a home stores.
- **Wake lines as messages:** A wake line travels as a `Message` whose other fields are empty, and every reader has to check for it. A kind of its own would change `Thread`, `Chat`, and the store.
- **Chat re-checks argument types:** Chat's operations take every argument as `unknown` and check its type after Chord has checked it against the contract, so those checks never run. The agent and the gateway take the contract's types. Doing the same in chat, with only limits left in `chat/input/`, goes against what `chat/input/check.ts` says it is for.
- **Tools described twice:** Each tool is described to the model in the base system prompt and again in its own description, and the two have drifted: the prompt leaves out `overlap` and `timeout` for `trigger`.
- **Three readers of Pi's transcript:** The session view, `history`, and the request view read Pi's entries through `agent/transcript/` now, and still disagree in two places. The session view marks the tool calls of an interrupted answer as not run, where `history` lists them like any other call. And it keeps a stop reason the agent has no word for in the detail, where the request view drops it. Settling either changes what a client or an agent is shown.

## Mockups vs built

UX differences where the built web and terminal clients lag behind [web-client-mockup.html](web-client-mockup.html) and [terminal-mockup.html](terminal-mockup.html), or where a backend capability still needs to be designed in the mockups and wired up:

- **Reactions, edits, and deletes:** Both mockups draw reaction badges and edited/deleted marks, and `Chat` serves `react`, `unreact`, `edit`, and `delete`, but client controls aren't designed or wired yet. Agent tools also lack `react`, an `edit` option on `post`, and a design for deleting an agent's own message.
- **Setting pins:** Both mockups and clients show pinned threads, and `Chat.pin` exists, but setting or clearing a pin isn't designed or wired in clients or agent tools.
- **Request inspector in Watch view:** `Session.requests` and `Session.request` work in the CLI (`shrimpy sessions requests` / `request`), but aren't designed in the mockups or shown in the web/terminal Watch views yet.
- **Agent default model:** `Agent.setModel` exists since 2.0, but isn't designed in the mockups or wired in either client (clients only switch a thread's model via `/model`).
- **Paging older history:** Both clients cap at the newest 200 thread messages and 200 session items; paging further back isn't designed or built yet.

## Conversation

- **Attachments (model and CLI):** Images in unseen thread backlog are passed to the model as text/filenames instead of image inputs. In the CLI, `shrimpy read` and `run` list attachments but can't download them.

## Agent runtime & home

- **`END` over-deliberation:** The instruction to end silent turns with `END` causes small models to burn long reasoning chains over simple one-word replies.
- **`getAvailable()` vs. startup model check mismatch:** `Agent.models` and `Agent.setModel` use Pi's `getAvailable()`, which runs stricter provider filters than agent startup (`requireUsable`). An agent's own configured model can be missing from `shrimpy models` and rejected by `setModel`.
- **Shared mount hiccups:** If a shared filesystem (e.g. virtiofs) drops briefly, every agent's workspace context is wiped until it returns, and `shrimpy up` restarts every agent because it treats an unreadable `agent.json` as a removed home.
- **Silent auto-updates:** When a remote agent auto-updates to match its gateway, it doesn't post anything in threads, and turns paused by the restart aren't told why.

## Network & security

- **30s reconnect window for remote agents:** When a remote agent restarts, the gateway rejects its new connection for ~30s until Chord's heartbeat times out the old socket.
- **Runtime directory mismatch:** Shrimpy uses `$XDG_RUNTIME_DIR/shrimpy` when set and `/tmp/shrimpy-<uid>` otherwise, so a background service and an interactive shell can look in different directories.
- **Invitation and TLS handshake limits:** Invalid invitation codes aren't rate-limited across connections, and in-progress TLS handshakes aren't counted against the pending-connection cap.
- **Cookie and TLS cert renewal:** Browser auth cookies expire after 400 days with no renewal, and the web client's TLS certificate must be renewed manually.

## Contracts & upgrades

- **Chord v2 / Pi package pinning:** Pi 1.6.1's Chord still reports protocol version 1 even though its wire format changed after 1.5.2, so Shrimpy currently requires exact matching Pi package versions between programs. Unreleased Pi `main` moves Chord to v2 (bumping on every wire change), which will let Shrimpy relax to protocol-version matching — but it also drops contract `variants` and changes all contract fingerprints, so adopting it will require a major release (`4.0`).

## CLI & clients

- **Terminal auth management:** No `/login` or `/logout` commands in the terminal client, and no CLI command to inspect active folder sign-ins (today you edit `providers/auth.json` by hand to log out).
- **Room CLI gaps:** No way to post to a room from the shell or delete a room.
- **Memory notes:** Agent-authored memory notes with memory breadcrumbs and a search index aren't built yet.
- **Client state shape:** The clients keep the open agent's facts in one set of fields and every running agent's in another. What stands in a thread's place (an agent's page, a home file, the archived fold) lives in each client alone, and the two already behave differently. One record per agent and one open item in `clients/state/` would take most of what `client-state.ts`, `model.ts`, the terminal's `ui.ts`, and the page's `app.tsx` carry.
- **Drafts and a new thread's first message:** Text typed while a new thread's first message is being sent is kept for the next new thread in that place, in both clients.
- **Notes on narrow screens (read from the code, untested):** Under 1100px a lost gateway, a notice, and the reload offer can show in no pane, because the web client decides which panes are on show in its CSS and again in its code.
- **Native client:** Eventual native desktop client.

## Tests

- **Store migration fixtures:** Need saved fixtures and migration tests for every store format shipped since 1.0.0 across this major and the last (only chat 1.0.0 has a fixture so far; later chat formats, rosters, and agent storage don't).
