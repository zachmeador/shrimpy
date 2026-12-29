### Fixed

- Fixed an agent's `history` search across threads missing recent matches in long-lived threads. Matches now come newest first, whichever thread they are in.
- Agents can now pass `ref` and `before` together to `history`, which used to fail.
