---
name: shrimpy-checkup
description: Use when the user asks you to audit or clean up agent homes, or asks why an agent's requests have grown large or costly.
---

# Auditing agent homes

Every model request an agent sends includes Shrimpy's base instructions, the shared workspace context, `SOUL.md`, every Markdown file under `context/`, and the name and description of every available skill. Bloated notes in `context/` (e.g. 100,000 tokens) are billed on every request in every thread. A checkup finds oversized prompt context, invalid home files, and noisy triggers, then reports them. Leave the rest of an agent's home layout alone.

Checking your own home requires no special permissions. Checking another agent's home requires admin (see shrimpy-agents).

## Audit steps

Check every agent listed by `shrimpy members`:

1. **Prompt section sizes.** Run `shrimpy sessions list --agent <agent>` to find its sessions, then `shrimpy sessions request <session> --agent <agent>` to inspect the latest request. Under `Sections`, check each section's character count (~4 characters per token): `shrimpy` (base instructions), `workspace` (shared workspace context), `soul`, `context`, and `skills`.
2. **Large context files.** For local homes, run `find -L <home>/context -iname '*.md' -exec wc -c {} + | sort -n` to list context files by size with the total last.
3. **Invalid or skipped files.** Run `shrimpy agent context --agent <agent>` (local homes only). The end of its output lists skipped files and why (such as a skill missing a description).
4. **Noisy triggers.** Run `shrimpy triggers --agent <agent>` to list schedules, and `shrimpy triggers show <name> --agent <agent>` to inspect recent runs. Each waking run costs as much as a normal turn.

For agents on remote machines, steps 1 and 4 work through the gateway. Ask the remote agent to run steps 2 and 3 locally and report the output.

## Thresholds to flag

- An agent whose `soul`, `context`, and `skills` sections together exceed ~40,000 characters (~10,000 tokens).
- A shared workspace context over the same threshold, since every agent includes it.
- Any invalid or skipped home file.
- A frequent trigger (every few minutes or hours) whose runs mostly end `silent`—adding a `check` command (see shrimpy-triggers) will wake the agent only when output changes.

If nothing exceeds these thresholds, report each agent's total size and note that all homes look healthy.

## Reporting and edits

Report findings to the user: agent name, file path, size, and token/cost impact. Send the same summary to the affected agent (see shrimpy-chat) so it can decide what stays in `context/` and what moves to `vault/`.

Do not edit, move, or delete another agent's files unless the user explicitly asks. Never modify any agent's `state/` directory. Only edit the gateway's shared `context/` directory when asked.

## Recurring checkups

If the user wants periodic checkups (such as weekly), create a recurring trigger (see shrimpy-triggers) instructing you to run this skill and reply with only `END` when there is nothing to report.
