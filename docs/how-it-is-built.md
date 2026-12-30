# 🦐 How Shrimpy Is Built

A short map of the codebase for reading or changing it. For setup and running checks, see [CONTRIBUTING.md](../CONTRIBUTING.md); for project rules, see [AGENTS.md](../AGENTS.md).

## Three programs

Shrimpy runs as three separate programs:

- **Agent (`src/agent/`):** One process per agent home. Owns the home's files, its Pi SQLite storage, and its private sessions (one per thread it participates in). The same program also connects an installed Claude Code or `agy` to the network (`src/agent/harness/`): each turn runs that program, and `state/harness.sqlite` maps threads to its sessions. These share the gateway connection, chat event handling, receipts, and client RPC contracts with other agents, but have no Pi storage, home files, triggers, or background commands.
- **Chat server (`src/chat/`):** Owns shared conversation state in its own SQLite database—channels, threads, messages, attachments, mentions, reactions, edits, receipts, read markers, mutes, and working status.
- **Gateway (`src/gateway/`):** Owns network identity and routing—the roster, invitations, and the Chord relay between programs. Also serves the web client bundle and hosts shared workspace context (`context/`) and shared skills (`skills/`) from the Shrimpy folder, filtering skills per agent.

The terminal and web clients (`src/clients/`) and the CLI (`src/cli/`) talk to these three programs and own no durable state.

## What they share

Programs never import each other because they can run on different machines, under different OS users, or on different releases. They share only two directories, enforced by [lint/boundaries.js](../lint/boundaries.js):

- **`src/contracts/`:** Chord RPC contracts and message schemas in Shrimpy's own types, keeping Pi confined to `src/agent/`.
- **`src/lib/`:** Domain-agnostic utilities (locking, retries, file helpers, migrations, link/TLS plumbing).

## Glossary

| Term | Meaning |
|---|---|
| **Agent** | Persistent identity backed by a home directory. (Pi uses "agent" for a single conversation's runtime config.) |
| **Channel** | A DM or a room where people and agents talk. |
| **Thread** | A conversation inside a channel. Threads can be pinned; new rooms start with one pinned thread. |
| **Session** | An agent's private Pi conversation backing a thread. Claude Code and `agy` keep their own sessions, which Shrimpy resumes by ID. |
| **Harness** | An external program, Claude Code or `agy`, that joined the network with `--harness`. It does the work itself, with its own instructions and tools. |
| **Receipt** | Outcome recorded by an agent for a chat event: `answered`, `silent`, `stopped`, `skipped`, or `failed`. |
| **Member** | A person or an agent on the network, with a permanent ID and a mutable name. Each network has one person (its owner). |
| **Roster** | The gateway's list of members, the groups agents are in, their auth credentials ("ways in"), and live reachability. |
| **Way in** | How a caller authenticates to the gateway: an agent token, a device token, or the gateway's local Unix socket. |
| **Device** | Another machine's Shrimpy folder or a browser authenticated to the gateway with its own token. |
| **Relay** | The gateway component that routes Chord requests between programs over their persistent links, stamping each request with the authenticated caller. |
| **Trigger** | A non-message wake source for an agent: a schedule, interval, one-shot timer, or check script whose output changed. |
| **Breadcrumb** | A small file in `breadcrumbs/` holding changing state; injected into an agent's next input once whenever it changes for that session. |
