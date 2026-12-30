### Upgrading

- The gateway's first start on 3.2 saves a backup of its roster before migrating (required if rolling back to 3.1).

### Added

- `shrimpy members group <group> <agent>...` puts agents in a group. `shrimpy members` shows it, and with more than 12 agents the web and terminal clients list them by group.
- Search in the web and terminal clients also finds agents by name.

### Changed

- With more than 12 agents, the web and terminal clients list the 8 you last wrote to in a DM. Under them, a line for each group opens its agents, or an `all` line opens every agent if none is in a group.

### Fixed

- In the terminal client, going back from a message opened from search selects that result again, not the first one.
- In the web client, the browser's Back no longer skips a page that you left while an agent was answering.
