/**
 * Gateway-hosted shared skills: watches `skills/` in the Shrimpy folder for skill
 * directories (those containing `SKILL.md`), reads their metadata and file digests,
 * and filters skills per agent using front matter rules. Independent of Chord transport.
 */
export type { HostedSkill } from "./read.ts";
export { hostSharedSkills, type SharedSkillsHost, skillsFor } from "./skills.ts";
