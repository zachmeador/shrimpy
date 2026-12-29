### Upgrading

- Optionally, move skills duplicated or symlinked across agent homes into `skills/` in the Shrimpy folder on the gateway machine, using `include-agents` to target those agents. Delete each agent's local copy only after `shrimpy agent context --agent <agent>` lists the shared skill as overridden by the agent home.

### Added

- Shared skills in `skills/` in the Shrimpy folder sync to every agent on the network, with optional `include-agents` or `exclude-agents` front matter to restrict which agents receive a skill.
