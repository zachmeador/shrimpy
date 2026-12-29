### Added

- Added the `shrimpy-memory` skill, which covers where agents keep what they learn, such as `context/`, `breadcrumbs/`, `vault/` or a trigger, and how to keep it up to date. Agents' base instructions are shorter and point to it.

### Changed

- Breadcrumbs are truncated at 4,000 characters instead of 1,000, and a message carries up to 16,000 characters of them instead of 10 files.
