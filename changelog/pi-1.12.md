### Upgrading

- 3.2 runs on Pi 1.12.0 and doesn't link with 3.1. Update the gateway's machine first; agents on other machines that run from an install as a service then update themselves.
- Pi's model list no longer has some models, such as OpenAI's `gpt-5` and Z.ai's `glm-5.2`. An agent set to one stops at start and names the file to change.

### Added

- Pi's model list adds new models, such as Claude Opus 5.6 and Claude Sonnet 5.6.

### Fixed

- Compaction summaries are no longer cut off at about 13,000 tokens, which could make every later turn in a thread fail.
- Agents can now read, write and edit files whose path starts with `@` or has Unicode spaces, such as the full-width space.
