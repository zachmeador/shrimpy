# 🦐 How Shrimpy Is Built

Architecture and codebase conventions for reading or changing the code. For setup and running checks, see [CONTRIBUTING.md](../CONTRIBUTING.md); for active bugs and gaps, see [open.md](open.md).

## Three programs

Shrimpy runs as three separate programs:

- **Agent (`src/agent/`):** One process per agent home. Owns the home's files, its Pi SQLite storage, and its private sessions (one per thread it participates in). Only the agent process opens its storage, behind a file lock taken before opening (opening SQLite writes to it).
- **Chat server (`src/chat/`):** Owns shared conversation state in its own SQLite database — channels, threads, messages, attachments, mentions, reactions, edits, receipts, read markers, and working status.
- **Gateway (`src/gateway/`):** Owns network identity and routing — the roster, invitations, and the Chord relay between programs. Also serves the web client bundle and hosts shared workspace context (`context/` in the Shrimpy folder) for all agents. Never hosts agents or conversations directly.

The terminal and web clients (`src/clients/`) and the CLI (`src/cli/`) talk to these three programs and own no durable state.

## Shared code and isolation

Programs never import each other because they can run on different machines, under different OS users, or on different releases within the same major version. They share only `src/contracts/` and `src/lib/`:

- **`src/contracts/`** defines Chord RPC contracts and message schemas using Shrimpy's own types (never Pi's), so Pi upgrades stay inside `src/agent/` without affecting clients or other programs. Callers hold live Chord objects through the gateway or directly on an agent's local socket.
- **`src/lib/`** holds domain-agnostic utilities (locking, retries, file helpers, migrations, link/TLS plumbing).

## Contract compatibility within a major version

Programs within one major version can link as long as they run the same Pi package versions. (Chord's wire format has changed without bumping its protocol version, so programs reject peers with mismatched Pi packages; any Pi upgrade currently updates all machines together.) Outside Pi bumps, remote agents may run an older minor/patch release than the gateway, so contracts must stay backward-compatible within a major version. `src/contracts/released.json` snapshots every shipped contract declaration, and `src/cli/contracts.test.ts` tests live servers against every released version.

- **Non-Chord wire formats (hello handshake, web endpoints, push payloads):** Ignore unknown fields, so new fields added within a major must be optional. If a hello requests an unsupported capability (such as a newly added caller kind), reject it with both versions and which side needs updating.
- **Refusal reasons:** `Reason` is an open string type. Callers switch on known codes and fall back to displaying the refusal message for unknown ones, so adding a new reason doesn't break contracts.
- **Closed vs. open enums:** Only open an enum where older readers have a safe fallback. Refusal reasons have human-readable fallback text; `Member.kind` doesn't (clients must know how to render and address each kind), so adding a third member kind requires a major version.
- **Evolving Chord contracts:** Bump the contract version using Chord's `evolve` from the previous shipped declaration (kept in `contracts.test.ts`). Adding a state field or method needs no transform, only an `accepts` entry per older version next to the provider's `serve` (missing entries show up as timeouts in `contracts.test.ts`). Changing an existing member requires explicit mappings directly from the current version to each older version (if changed twice in one major, combine both changes in each mapping). Shared shapes (like refusals) should map through a shared helper.
- **Fixed across a major:** Contract `params` and `variants` cannot change within a major — changing either breaks binding for older callers.
- **Upgrade order:** Update the gateway's machine first (chat and the web bundle update with it), so gateway/chat callers are always the same age or older and covered by mappings. `Agent` and `Session` are served by agents, which may temporarily lag behind clients; a newer client waits on `contract_mismatch` until the agent auto-updates to match the gateway.
- **Major releases:** Drop previous major declarations, and keep incrementing contract versions for any changed shape so each version number uniquely identifies one shape.

## Glossary

| Term | Meaning |
|---|---|
| **Agent** | Persistent identity backed by a home directory. (Pi uses "agent" for a single conversation's runtime config.) |
| **Channel** | A DM or a room where people and agents talk. |
| **Thread** | A conversation inside a channel. Threads can be pinned; new rooms start with one pinned thread. |
| **Session** | An agent's private Pi conversation backing a thread. |
| **Receipt** | Outcome recorded by an agent for a chat event: `answered`, `silent`, `stopped`, `skipped`, or `failed`. |
| **Member** | A person or an agent on the network, with a permanent ID and a mutable name. Each network has one person (its owner). |
| **Roster** | The gateway's list of members, their auth credentials ("ways in"), and live reachability. |
| **Way in** | How a caller authenticates to the gateway: an agent token, a device token, or the gateway's local Unix socket (the owner). |
| **Device** | Another machine's Shrimpy folder or a browser authenticated to the gateway with its own token. |
| **Relay** | The gateway component that routes Chord requests between programs over their persistent links, stamping each request with the authenticated caller. |
| **Trigger** | A non-message wake source for an agent: a schedule, interval, one-shot timer, or check script whose output changed. |
| **Breadcrumb** | A small file in `breadcrumbs/` holding changing state; injected into an agent's next input once whenever it changes for that session. |

## Module layout and import rules

Enforced by `lint/boundaries.js` during `npm run check`.

| Area | Allowed imports |
|---|---|
| `src/lib/` | Nothing else in `src/` |
| `src/contracts/` | `lib/`. Within `contracts/`: `gateway/` imports no other contract; `chat/` and `agent/` import `gateway/`; `agent/` imports `roomLabel` and `isThreadId` from `chat/` |
| `src/agent/`, `src/chat/`, `src/gateway/` | Own code, `contracts/`, and `lib/` |
| `src/clients/{look,network,state,view}/` | `contracts/`, `lib/`, and earlier directories in that exact order (`look` → `network` → `state` → `view`). Never a client or `pi-tui` |
| `src/clients/console/`, `src/clients/web/` | Own code, `contracts/`, `lib/`, and the four shared client modules. Never each other |
| `src/cli/` | `contracts/` and `lib/`, plus allowlisted program entry points in `CLI_STARTS` (to start programs, preview a home, sign in, or bundle the web client) |

Additional boundaries enforced by the linter:

- **Module entry points:** Every module exposes `index.ts` (opening with a short doc comment stating what it owns and must not know). External callers import only `index.ts` (or `node.ts` / `durable.ts` where applicable), never internal files. Grouping directories (`src/`, `contracts/`, `lib/`, `clients/`) have no `index.ts`.
- **Browser vs. Node split:** Node-only code lives in `*.node.ts` behind a `node.ts` entry point so browser-safe code (`clients/web/`, `contracts/*/index.ts`, `lib/*/index.ts`, and shared `clients/*/index.ts`) can't pull in Node built-ins.
- **Pi runtime isolation:** Only `src/agent/` imports `@earendil-works/pi-durable` and `@earendil-works/pi-ai`. Inside `agent/`, only `*.durable.ts` files and `durable.ts` entry points may import `pi-durable`, and plain files cannot import `*.durable.ts` files in their module. `agent/sessions/` translates Pi records into client session views; `agent/requests/` captures and reconstructs per-request inspection views. Readings of Pi's entries and messages that more than one module needs go in `agent/transcript/`, so a change in Pi is taken up once.
- **Chord containment:** Direct `@earendil-works/chord` imports are restricted to `contracts/`, top-level program files, `lib/link/`, `lib/follow/`, and the specific host/serving/network modules listed in `CHORD_MODULES` (plus `/context`, `/json`, `/delta` wherever `pi-durable` is allowed).
- **TUI containment:** Only `src/clients/console/draw/` imports `@earendil-works/pi-tui`, and only from the package root (no deep imports).
- **Shared client logic:** Client-specific keybinding/gesture wording lives in each client; all shared state, formatting, and copy lives in `clients/state/` and `clients/view/`.
- **One-way tiers inside `src/agent/`:** Modules may only import from earlier tiers:
  1. `inputs`, `home`, `access`
  2. `links`, `host`, `records`, `transcript`
  3. `turns`
  4. `watches`
  5. `processes`, `triggers`, `chat`
  6. `sessions`, `chat-tools`, `context`
  7. `history`, `requests`

  Shared helpers needed by two modules in the same tier move to an earlier tier; new modules must be added to `AGENT_TIERS` in `lint/boundaries.js`. A new input source gets its own module and calls `openSession` (`records/`) and `takeUp` (`turns/`) inside its commit.
- **Keep `lib/` pure plumbing:** Any `lib/` module should be trivially inlinable into its callers without leaking domain concepts.
- **Tests:** Co-located as `*.test.ts`. Test helpers live in `testing/` directories that non-test code cannot import.
- **Durable storage stability:** Since 1.0.0, changing task/document/extension/tool names or versions, stored input shapes, or request ID formats within a major requires a migration and an `AGENT_STORAGE` version bump so existing homes don't lose sessions.

## Prompts, UI copy, and error messages

User-facing text and model prompts are centralized so copy changes stay out of business logic:

| Copy / prompt | Location |
|---|---|
| Base system prompt for all agents | `src/agent/context/base.ts` |
| Formatting incoming events/inputs for the model | `src/agent/inputs/prompt.ts` |
| Agent tool descriptions and responses | `words.ts` in each tool module: `src/agent/chat-tools/`, `processes/`, `triggers/`, `history/` |
| `/model` thread responses | `src/agent/chat/model-command.ts` |
| Shipped agent skills | `skills/<name>/SKILL.md` |
| Client-specific keybinding and gesture copy | `src/clients/console/draw/words.ts`, `src/clients/web/words.ts` |
| Shared client copy | `src/clients/view/words.ts` |
| Turn failure messages | `src/contracts/agent/failures.ts` |
| Session, trigger, and model formatting | `src/contracts/agent/words.ts` |
| Receipt, thread, room, and member formatting/errors | `src/contracts/chat/words.ts` |
| Slash command descriptions | `src/contracts/chat/commands.ts` |
| Disconnected/unlinked startup hints | `src/contracts/gateway/words.ts` |
| CLI command usage and help | `src/cli/commands/*.ts` |

Shared program/CLI messages (such as unknown-token recovery hints in `src/contracts/agent/membership.ts`) live alongside their contracts. `shrimpy agent context` prints the full assembled prompt an agent receives, and `src/cli/instructions.test.ts` verifies that every `shrimpy` CLI command referenced in prompts and shipped skills matches the real CLI.

## Terminal keybinding rules

1. **Consistent meaning:** A key does the same thing on every screen.
2. **Spatial navigation:** `→` / `Enter` drills in (agents & rooms → channel/agent list → thread); `←` / `Esc` goes back. Inside a thread, `←` moves through typed text and navigates back at column 0. `Esc` always goes back without side effects (never stops an agent — use `/stop`).
3. **Pi defaults:** Reuse Pi's keybindings wherever Pi's editor already defines one.
4. **Discoverable:** Contextual keys appear next to their controls, navigation keys appear in the footer, and `Ctrl+G` lists all shortcuts.

Leading `/` in a thread is always a slash command, never replaced by a single-key shortcut. See [terminal-mockup.html](terminal-mockup.html) for the full key layout.

## Verification

Run `npm run check` to execute typechecking, ESLint (including `lint/boundaries.js`), and all tests. See [AGENTS.md](../AGENTS.md) for testing guidelines.
