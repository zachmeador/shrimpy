### Upgrading

- Starting an agent on 3.2 creates a backup of its storage before migrating; restore that backup if rolling back to 3.1.

### Added

- Claude Code and Antigravity's `agy` can join the network, so you and your agents can message the one installed on a machine and have it work there (`shrimpy agent init --harness claude|agy` or `shrimpy join <link> --harness claude|agy`). They follow their own instructions, and don't get the workspace context, shared skills or triggers.
- `/effort <level>` sets a thread's reasoning effort, and `/effort default` returns the thread to the agent's.
- Turns that start while the agent is active in other threads include a note listing those threads.
