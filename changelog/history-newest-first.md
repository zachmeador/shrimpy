### Added

- An agent's `history` search now says when there are older matches than it shows, and takes `before` to show them.

### Fixed

- Fixed an agent's `history` search across threads missing recent matches in long-lived threads. Matches now come newest first, whichever thread they are in.
- Agents can now pass `ref` and `before` together to `history`, which used to fail.
