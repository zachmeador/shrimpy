### Added

- `"effort"` in `agent.json` sets how much an agent's model reasons: `off`, `low`, `medium`, `high`, `xhigh` or `max`. A change applies from the next request.

### Changed

- Agents now reason at `medium` effort by default. Before, reasoning was off, except on models that can't turn it off, which used a default such as `high` on Claude Opus 5.5. Answers take longer and use more output tokens where it was off: set `"effort": "off"` in `agent.json` to go back.

### Fixed

- Compaction summaries now use the model's lowest reasoning level, so a model that can't turn reasoning off is less likely to reach the summary's token limit and fail the turn.
