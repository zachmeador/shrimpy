### Upgrading

- On Linux, if your service runs from a git checkout, run `shrimpy install` again to get the out-of-memory fix. `shrimpy update` does this for you.

### Fixed

- Fixed the whole Shrimpy service stopping on Linux when one agent's shell command ran out of memory. Now only the command is killed, and the agent sees that it was.
