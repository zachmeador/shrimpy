### Upgrading

- The chat server's first start on 3.2 saves a backup of its store before migrating (required if rolling back to 3.1).

### Added

- Room members can leave a room with `shrimpy rooms remove <room> <your name>`, and admins can remove any member from any room.
- Admins can permanently delete a room and its history with `shrimpy rooms delete <room>`.
- `shrimpy rooms new --without-me` creates a room without adding the caller.
