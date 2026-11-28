# 🦐 Open

The important open questions and issues, grouped by piece, with what waits on the owner first. A line leaves when it's done or dropped, and an important gap goes in with the change that finds it. What is decided and built is in the code and its commit messages. The smaller items this list used to hold are in git, in this file at `c041ebda`.

## Next

Daily use decides. The owner's last order was compaction, under [the home](#the-home), and seeing the request a turn sent, which the shell shows since 3.0 and the clients don't yet, under [using it](#using-it). Then came hearing a thread and its demo, under [the conversation model](#the-conversation-model), and later the chat provider interface, agents everywhere, and what daily use asks for.

## The three programs

- `shrimpy up` stops everything when the gateway or the chat server ends, though it starts an agent that ends again on its own.
- Untried: running between two accounts of one machine, an agent on macOS joined to a gateway elsewhere, power loss, a full disk, log damage, a kill during a tool commit, and the lock an agent takes on its home on network file systems and sandbox mounts.

## The contracts

- The rest of the agent's operations, as members of `Agent` and `Session`, as daily use asks for them: withdraw, thinking level, defaults, context queries, completion against the agent's files and provider status.
- Untried for real: an agent installing its gateway's newer release within a major, the terminal's `/update`, and the page reloading itself, or offering a reload, in a browser. A rehearsal in two containers took a 3.0.0 agent as far as the tag: a gateway on the 3.1 build turned it away for its Pi packages, and it ran `shrimpy update 3.1.0` once, which found no release. Started on 3.1 by hand, it linked, with its storage copied aside, and answered. The first real chance is the first 3.x release.
- Chord raises its protocol version for every wire change from version 2, which is on Pi's `main` since 2026-11-26 and in no release yet. Pi 1.6.1's Chord still says 1, though its wire changed after 1.5.2, so until Shrimpy runs a Chord at 2 or later, programs compare the Pi packages. After that, comparing Chord's protocol version lets programs on other Pi packages link. The same Pi release drops the variants of Chord's contracts and changes every contract's fingerprint, and Shrimpy's contracts have variants, so moving to it looks like a major.

## Identity and addressing

- From an agent's shell, `agent init`, `agent serve` and `up` skip the admin check.

## The conversation model

- Hearing a thread while working in it: a message that wakes nobody, in a thread where the agent's session is busy, is written into that session as an entry of Shrimpy's own kind that starts no turn, up to 20,000 characters a turn, and what every agent is told gains two sentences on it. A demo decides whether it stays: three agents in a room on a LAN model, asked the same thing with nothing, with one sentence telling them to read the thread first, and with hearing.
- Attachments fall short of both mockups, the [web client's](web-client-mockup.html) and the [terminal's](terminal-mockup.html), in two places: the agent's view doesn't show the files an agent's own reply carried, under its words, and pictures among what was said since an agent last looked are named to the model, not shown. The shell lists a message's files and fetches none. Untried: an upload carried on after a dropped link, the picker and a paste on a real phone, and a file to or from an agent apart.
- Setting pins, from the clients and by agents. Chat keeps a channel's pins and the clients show them, but how the clients set one isn't drawn.

## The home

- Compaction: Pi asks for the summary in a request of its own, so the provider's cache covers none of the transcript it sends. Asking at the end of the session's own request would let the cache cover it, and an idle session could be compacted before its cache runs out. Shrimpy's guidance for the summary itself, on dates, voice, paths and the state of work, is still to write.
- On most models other than Claude on Anthropic's API and recent OpenAI ones, editing an agent's home files or tools makes the next request of each of its sessions miss the whole prompt cache. Pi tells each session about the change with a system message in the middle of the thread. Those models don't take one there, so Pi adds its text to the system prompt instead, and a cache only matches a request whose start hasn't changed.
- The rule for ending a turn with `END` sends small models into long deliberation over a one-word reply.
- The models an agent says it can use are those Pi lists as available, which checks more than the start does, so the home's own model can be missing from the list, and `setModel` can refuse a model the agent would start with.
- A Shrimpy folder on a share that drops for a moment empties every agent's copy of the workspace context until it is back, and costs each agent a restart, since `up` takes a home whose `agent.json` it can't see for gone.

## The network

- Over a network, an agent that restarts is turned away until Chord's heartbeat closes its old link, about half a minute later.
- The runtime directory is `$XDG_RUNTIME_DIR/shrimpy` where that is set and `/tmp/shrimpy-<uid>` where it isn't, so a gateway a service started and a command typed in a shell may look in different places.
- Nothing slows wrong invitation codes across many connections, and connections still in their TLS handshake aren't counted with those waiting to say hello.
- Nothing renews a browser's cookie before its 400 days are up, and the page's certificate is renewed by hand.
- Untried: an agent in a real sandbox, container or VM with the client outside and no shared files, and one whose only outbound access is the gateway and its model provider.

## What an agent does unasked

- An agent that follows its gateway to a new release says so in no thread, and a turn that the restart pauses isn't told why.

## Using it

- Choosing the model an agent starts with, in either client. The agent serves `setModel` since 2.0, and nothing calls it yet.
- Showing captured model requests (`Session.requests` and `Session.request`) in the web and terminal Watch views.
- Reactions, edits and deletes: keys in the clients, and tools for agents, `react` and an `edit` option on `post`. How an agent deletes its own message isn't designed yet.
- Signing in and out from the terminal, as a `/` command, and seeing what a folder is signed in to. Today an entry leaves `providers/auth.json` by hand.
- Posting to a room from the shell, and deleting a room.
- Memory notes in an agent's own voice, with memory breadcrumbs and a search index behind them.
- Paging back through a long thread or session, in both clients. Both stop at the newest 200 thread messages and 200 session items.
- Tab completion for commands, agents and options in the shell.
- A native client.
- Untried: setting up through a bare `shrimpy` with a subscription's sign-in, under launchd, with a person at a real terminal, and `shrimpy update` on macOS from a real release.

## Tests

- A fixture of each store format shipped since 1.0.0, and a test that this release opens those of this major and the last (only chat 1.0.0 has one so far; later chat formats, rosters and agent storage don't).
