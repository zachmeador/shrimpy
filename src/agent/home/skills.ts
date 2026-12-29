import type { Dirent } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { frontmatter, NO_FRONTMATTER } from "../../contracts/agent/index.ts";
import { codeOf, compare, type LeftOut, why, whyUnseen } from "../../lib/files/index.ts";
import { listFolder, readText } from "../../lib/files/node.ts";

/** A skill as the agent is shown it: what it is for and where to read it. */
export interface SkillTrail {
  readonly name: string;
  /** What the skill is for, on one line. */
  readonly description: string;
  /** The absolute path of its `SKILL.md`. */
  readonly file: string;
}

/**
 * The skills in one folder: each subfolder with a `SKILL.md` whose front matter
 * has a description, and may have a name. A subfolder with no `SKILL.md` is
 * not a skill and may hold anything. A skill that is not written right, or
 * that can't be looked at, is left out and named, as `shown` writes its path; it
 * never stops the rest.
 */
export async function readSkills(folder: string, shown: (path: string) => string, leftOut: LeftOut[]): Promise<SkillTrail[]> {
  let entries: Dirent[];
  try {
    entries = await listFolder(folder);
  } catch (error) {
    if (codeOf(error) !== "ENOENT") leftOut.push({ file: shown(folder), reason: why(error) });
    return [];
  }
  const skills: SkillTrail[] = [];
  for (const entry of entries) {
    const directory = join(folder, entry.name);
    let isFolder: boolean;
    try {
      isFolder = (await stat(directory)).isDirectory();
    } catch (error) {
      // A link to nothing, or a folder that can't be looked at, may have been a skill, so it is named. An entry that
      // vanished while the folder was read is gone.
      const dangling = codeOf(error) === "ENOENT";
      if (!dangling || entry.isSymbolicLink()) leftOut.push({ file: shown(directory), reason: whyUnseen(error) });
      continue;
    }
    if (!isFolder) continue;
    const file = join(directory, "SKILL.md");
    const read = await readText(file);
    if (read.kind === "missing") continue;
    if (read.kind === "unreadable") {
      leftOut.push({ file: shown(file), reason: read.reason });
      continue;
    }
    const values = frontmatter(read.text);
    const description = values?.get("description") ?? "";
    if (values === undefined) {
      leftOut.push({ file: shown(file), reason: NO_FRONTMATTER });
    } else if (description === "") {
      leftOut.push({ file: shown(file), reason: "its front matter has no description" });
    } else {
      skills.push({ name: (values.get("name") ?? "") || entry.name, description, file });
    }
  }
  return skills;
}

/** A shared skill overridden by an agent home skill of the same name. */
export interface ReplacedSkill {
  /** Absolute path to the cached shared skill's `SKILL.md`. */
  readonly shared: string;
  /** Absolute path to the overriding home skill's `SKILL.md`. */
  readonly by: string;
}

/**
 * Merge skills from three tiers in precedence order—home skills override shared
 * skills, which override built-in skills—sorted by name, and return any shared
 * skills overridden by a home skill.
 */
export function mergeSkills(
  own: readonly SkillTrail[],
  shared: readonly SkillTrail[],
  included: readonly SkillTrail[],
): { skills: SkillTrail[]; replaced: ReplacedSkill[] } {
  const owned = new Map(own.map((skill) => [skill.name, skill.file]));
  const replaced = shared.flatMap((skill) => {
    const by = owned.get(skill.name);
    return by === undefined ? [] : [{ shared: skill.file, by }];
  });
  const skills: SkillTrail[] = [];
  const names = new Set<string>();
  for (const tier of [own, shared, included]) {
    const kept = tier.filter((skill) => !names.has(skill.name));
    for (const skill of kept) names.add(skill.name);
    skills.push(...kept);
  }
  return { skills: skills.sort((a, b) => compare(a.name, b.name) || compare(a.file, b.file)), replaced };
}
