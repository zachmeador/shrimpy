### Added

- Added the `shrimpy-memory` skill, which covers where agents keep what they learn, such as `context/`, `breadcrumbs/`, `vault/` or a trigger, and how to keep it up to date. Agents' base instructions are shorter and point to it.
- Agents can review their threads every night and save the facts they forgot to write down. To turn it on, ask an agent to set up a nightly review.

### Changed

- Breadcrumbs are truncated at 4,000 characters instead of 1,000, and a message carries up to 16,000 characters of them instead of 10 files.
