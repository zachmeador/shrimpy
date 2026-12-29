import { open } from "node:fs/promises";
import { join } from "node:path";
import { nameKey, type SharedSkill, SKILL_PIECE_BYTES, type SkillPiece } from "../../contracts/gateway/index.ts";
import { compare, type LeftOut, leftOutSentence, stillKept, takesIn } from "../../lib/files/index.ts";
import { type Digests, followFiles, listFolder, lookAtFile, lookAtFiles, whyNotLooked } from "../../lib/files/node.ts";
import { PART_BYTES } from "../../lib/link/index.ts";
import { sizeWords } from "../../lib/text/index.ts";
import { EXCLUDE, type HostedSkill, INCLUDE, isSkill, readSharedSkills, SKILL_FILE } from "./read.ts";

/** Gateway host for watching and serving shared skills. */
export interface SharedSkillsHost {
  /** Currently hosted skills, sorted by folder name. */
  skills(): HostedSkill[];
  /** Read a byte range from a file in `skill` on disk (fewer bytes at EOF, empty past EOF). */
  readonly read: (skill: SharedSkill, piece: SkillPiece) => Promise<Uint8Array>;
  /** Re-validate agent names referenced in skill front matter against the current roster. */
  rosterChanged(): void;
  /** Stop watching `skills/`. */
  close(): Promise<void>;
}

/**
 * Watch `folder` (`skills/` in the Shrimpy folder) and serve its valid skills,
 * invoking `onChange` whenever the hosted list changes. If a previously valid
 * skill becomes temporarily unreadable, its last valid snapshot is retained
 * unless its `SKILL.md` targeting rule changed; skills never successfully read
 * are skipped, as are trailing skills that would exceed `PART_BYTES`. Skipped
 * skills and unknown agent names (checked against `agents()`) are reported once
 * via `onError` until they change or clear.
 */
export async function hostSharedSkills(
  folder: string,
  options: { agents(): readonly string[]; onChange(): void; onError(error: Error): void },
): Promise<SharedSkillsHost> {
  let skills: HostedSkill[] = [];
  let digests: Digests = new Map();
  const said = { leftOut: new Set<string>(), names: new Set<string>() };
  const sayNew = (kind: keyof typeof said, sentences: readonly string[]): void => {
    for (const sentence of sentences) if (!said[kind].has(sentence)) options.onError(new Error(sentence));
    said[kind] = new Set(sentences);
  };
  const checkNames = (): void => sayNew("names", unknownNames(skills, options.agents(), folder));

  const following = followFiles({
    look: () => lookAtSkills(folder),
    async read() {
      const read = await readSharedSkills(folder, digests);
      digests = read.digests;
      const at = (skill: HostedSkill): string => join(folder, skill.folder);
      const touches = (path: string, skill: HostedSkill): boolean => takesIn(path, at(skill)) || takesIn(at(skill), path);
      const kept = skills.filter((skill) =>
        read.unread.some(({ path, given }) => touches(path, skill) && (given === undefined || JSON.stringify(given) === JSON.stringify(skill.given))),
      );
      const isKept = (file: string): boolean => kept.some((skill) => touches(file, skill));
      const leftOut = read.leftOut.map((left) => (isKept(left.file) ? stillKept(left) : left));
      const next = withinOnePart([...read.skills, ...kept].sort((a, b) => compare(a.folder, b.folder)), folder, leftOut);
      sayNew("leftOut", leftOut.map(leftOutSentence));
      if (JSON.stringify(next) === JSON.stringify(skills)) return;
      skills = next;
      checkNames();
      options.onChange();
    },
    onError: (error) => options.onError(error),
  });
  await following.reload();
  return {
    skills: () => skills,
    read: (skill, piece) => readPiece(join(folder, skill.folder, ...piece.path.split("/")), piece),
    rosterChanged: checkNames,
    close: () => following.close(),
  };
}

/**
 * Snapshot file metadata for all skill directories in `folder` (each entry's
 * `SKILL.md` plus all files under directories that contain one). Directories
 * without `SKILL.md` are not walked.
 */
async function lookAtSkills(folder: string): Promise<string> {
  let entries: string[];
  try {
    entries = (await listFolder(folder)).map((entry) => entry.name);
  } catch (error) {
    return whyNotLooked(error);
  }
  const found = new Map<string, string>();
  for (const name of entries) {
    const marker = join(folder, name, SKILL_FILE);
    found.set(marker, await lookAtFile(marker));
    if (await isSkill(join(folder, name))) await lookAtFiles(join(folder, name), found);
  }
  return JSON.stringify([...found]);
}

/** Keep as many leading `skills` as fit within `PART_BYTES` of serialized state, recording any overflow in `leftOut`. */
function withinOnePart(skills: readonly HostedSkill[], folder: string, leftOut: LeftOut[]): HostedSkill[] {
  let bytes = 0;
  return skills.filter((skill) => {
    const size = Buffer.byteLength(JSON.stringify({ folder: skill.folder, files: skill.files }));
    if (bytes + size > PART_BYTES) {
      leftOut.push({ file: join(folder, skill.folder), reason: `exceeds the ${sizeWords(PART_BYTES)} shared skills list size limit` });
      return false;
    }
    bytes += size;
    return true;
  });
}

/** Read up to `min(length, SKILL_PIECE_BYTES)` bytes of `file` starting at `offset`. */
async function readPiece(file: string, { offset, length }: SkillPiece): Promise<Uint8Array> {
  const handle = await open(file, "r");
  try {
    const piece = Buffer.alloc(Math.min(length, SKILL_PIECE_BYTES));
    const { bytesRead } = await handle.read(piece, 0, piece.length, offset);
    return piece.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** Filter hosted skills to the `SharedSkill` list assigned to `agent`. */
export function skillsFor(skills: readonly HostedSkill[], agent: string): SharedSkill[] {
  const key = nameKey(agent);
  return skills
    .filter(({ given }) => given.kind === "every" || given.agents.some((name) => nameKey(name) === key) === (given.kind === "include"))
    .map(({ folder, files }) => ({ folder, files }));
}

/** Return a warning for each agent name referenced in skill front matter that is not on the roster. */
function unknownNames(skills: readonly HostedSkill[], agents: readonly string[], folder: string): string[] {
  const known = new Set(agents.map(nameKey));
  return skills.flatMap(({ folder: name, given }) => {
    if (given.kind === "every") return [];
    const key = given.kind === "include" ? INCLUDE : EXCLUDE;
    const file = join(folder, name, SKILL_FILE);
    return given.agents.filter((agent) => !known.has(nameKey(agent))).map((agent) => `${file}: ${key} references unknown agent "${agent}".`);
  });
}
