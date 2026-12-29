import type { Dirent } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { frontmatter } from "../../contracts/agent/index.ts";
import type { SharedSkill, SkillFile } from "../../contracts/gateway/index.ts";
import { codeOf, compare, type LeftOut, textIn, why, whyUnseen } from "../../lib/files/index.ts";
import { type Digests, knownDigest, listFolder, walkFiles } from "../../lib/files/node.ts";

/** Marker filename that identifies a subdirectory of `skills/` as a skill. */
export const SKILL_FILE = "SKILL.md";

/** Front matter keys restricting a shared skill to specific agents or excluding specific agents. */
export const INCLUDE = "include-agents";
export const EXCLUDE = "exclude-agents";

/** Agent targeting rule parsed from a shared skill's front matter. */
export type Given =
  | { readonly kind: "every" }
  | { readonly kind: "include"; readonly agents: string[] }
  | { readonly kind: "exclude"; readonly agents: string[] };

/** A hosted shared skill: its file manifest and agent targeting rule. */
export type HostedSkill = SharedSkill & { readonly given: Given };

/** A skill directory (or `skills/` itself) that failed to read completely. */
export interface Unread {
  readonly path: string;
  /** Current targeting rule from `SKILL.md`, if `SKILL.md` was readable. */
  readonly given: Given | undefined;
}

/** Result of scanning `skills/` on disk. */
export interface SkillsRead {
  /** Successfully read skills, sorted by folder name. */
  readonly skills: HostedSkill[];
  /** Skipped paths and reasons. */
  readonly leftOut: LeftOut[];
  /** Unreadable skill directories (or `skills/` itself), along with their parsed targeting rule when `SKILL.md` was readable. */
  readonly unread: Unread[];
  /** Updated cache of computed file digests keyed by path and metadata. */
  readonly digests: Digests;
}

/**
 * Scan `folder` (`skills/` in the Shrimpy folder) for skill directories containing
 * `SKILL.md`, collecting each file's size, SHA-256 digest, and executable bit.
 * Directories without `SKILL.md` are ignored. A skill is skipped if any file or
 * subdirectory inside it is unreadable, if `SKILL.md` is binary/non-UTF-8, or if
 * front matter specifies both `include-agents` and `exclude-agents`. Broken symlinks
 * inside a skill are skipped individually. Hidden files and directories are skipped
 * and symlinks are followed. Cached digests from `known` are reused when file
 * metadata is unchanged.
 */
export async function readSharedSkills(folder: string, known: Digests): Promise<SkillsRead> {
  const read: SkillsRead = { skills: [], leftOut: [], unread: [], digests: new Map() };
  let entries: Dirent[];
  try {
    entries = await listFolder(folder);
  } catch (error) {
    if (codeOf(error) !== "ENOENT") {
      read.leftOut.push({ file: folder, reason: why(error) });
      read.unread.push({ path: folder, given: undefined });
    }
    return read;
  }
  for (const entry of entries) {
    const directory = join(folder, entry.name);
    let isFolder: boolean;
    try {
      isFolder = (await stat(directory)).isDirectory();
    } catch (error) {
      if (codeOf(error) !== "ENOENT" || entry.isSymbolicLink()) read.leftOut.push({ file: directory, reason: whyUnseen(error) });
      continue;
    }
    if (!isFolder) continue;
    const skill = await readSkill(directory, entry.name, read, known);
    if (skill !== undefined) read.skills.push(skill);
  }
  return read;
}

/** Returns true if `directory` contains a `SKILL.md` file (or if stating it fails for a reason other than ENOENT/ENOTDIR). */
export async function isSkill(directory: string): Promise<boolean> {
  return stat(join(directory, SKILL_FILE)).then(
    (info) => info.isFile(),
    (error: unknown) => codeOf(error) !== "ENOENT" && codeOf(error) !== "ENOTDIR",
  );
}

async function readSkill(directory: string, name: string, read: SkillsRead, known: Digests): Promise<HostedSkill | undefined> {
  const marker = join(directory, SKILL_FILE);
  if (!(await isSkill(directory))) return undefined;
  const files: SkillFile[] = [];
  const unreadHere: string[] = [];
  const unread = (path: string, reason: string): void => {
    read.leftOut.push({ file: path, reason });
    unreadHere.push(path);
  };
  for await (const entry of walkFiles(directory)) {
    if (entry.kind === "unseen" && codeOf(entry.error) === "ENOENT") {
      read.leftOut.push({ file: entry.path, reason: whyUnseen(entry.error) });
    } else if (entry.kind !== "file") {
      unread(entry.path, entry.kind === "unread" ? why(entry.error) : whyUnseen(entry.error));
    } else if (entry.info.isFile()) {
      try {
        const digest = await knownDigest(entry.path, entry.info, known, read.digests);
        files.push({ path: relative(directory, entry.path).split(sep).join("/"), size: entry.info.size, digest, executable: (entry.info.mode & 0o111) !== 0 });
      } catch (error) {
        unread(entry.path, why(error));
      }
    }
  }
  let text: string | undefined;
  let readable = true;
  try {
    text = textIn(await readFile(marker));
  } catch (error) {
    readable = false;
    if (!unreadHere.includes(marker)) unread(marker, why(error));
  }
  if (readable && text === undefined) read.leftOut.push({ file: marker, reason: "not valid UTF-8 text" });
  const given = text === undefined ? undefined : givenIn(text, marker, read);
  if (unreadHere.length > 0) {
    read.unread.push({ path: directory, given: text === undefined ? undefined : (given ?? NOBODY) });
    return undefined;
  }
  if (given === undefined) return undefined;
  return { folder: name, files: files.sort((a, b) => compare(a.path, b.path)), given };
}

/** Empty targeting rule used when front matter specifies both `include-agents` and `exclude-agents`. */
const NOBODY: Given = { kind: "include", agents: [] };

/** Parse the agent targeting rule from `text` (`SKILL.md` at `marker`), recording an error in `read.leftOut` and returning undefined if both `include-agents` and `exclude-agents` are set. */
function givenIn(text: string, marker: string, read: SkillsRead): Given | undefined {
  const values = frontmatter(text);
  const include = namesIn(values?.get(INCLUDE));
  const exclude = namesIn(values?.get(EXCLUDE));
  if (include !== undefined && exclude !== undefined) {
    read.leftOut.push({ file: marker, reason: `front matter cannot specify both ${INCLUDE} and ${EXCLUDE}` });
    return undefined;
  }
  return include !== undefined ? { kind: "include", agents: include } : exclude !== undefined ? { kind: "exclude", agents: exclude } : { kind: "every" };
}

/**
 * Parse a comma-separated list of agent names from a front matter value (with
 * optional surrounding YAML `[...]` brackets and single/double quotes), or
 * return undefined if the key is absent. An empty value yields `[]`, so an
 * empty `include-agents` matches no agents.
 */
export function namesIn(value: string | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  return value
    .trim()
    .replace(/^\[(.*)\]$/, "$1")
    .split(",")
    .map((name) => name.trim().replace(/^(["'])(.*)\1$/, "$2").trim())
    .filter((name) => name !== "");
}
