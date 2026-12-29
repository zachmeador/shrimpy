import { chmod, lstat, mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { type SharedSkill, SKILL_PIECE_BYTES, type SkillFile, type SkillPiece } from "../../contracts/gateway/index.ts";
import { asError } from "../../lib/errors/index.ts";
import { codeOf } from "../../lib/files/index.ts";
import { type Digests, digestLook, fileDigest, knownDigest } from "../../lib/files/node.ts";
import { clearCopy, isInside } from "./files.ts";
import type { HomePaths } from "./layout.ts";

/** Reads a byte range of a shared skill file from the gateway, or throws on failure. */
export type ReadSkillPiece = (piece: SkillPiece, signal: AbortSignal) => Promise<Uint8Array>;

/** Result of syncing the shared skills cache: whether any file changed, and errors for skills that failed to sync. */
export interface SkillsCopied {
  readonly changed: boolean;
  readonly failed: string[];
}

/** File mode for cached skill files: owner-only, executable if marked executable. */
const modeOf = (file: SkillFile): number => (file.executable ? 0o700 : 0o600);

/**
 * Sync the local shared skills cache to match `skills`, one directory per skill.
 * Removes unlisted directories and extra files via `clearCopy` before downloading
 * updated files in chunks through `read` and verifying their SHA-256 digests.
 * Syncs each skill's `SKILL.md` last so the skill becomes visible only after its
 * supporting files are in place, and updates file permissions when only the mode
 * differs. Skips skill folders or file paths that escape their parent directory.
 * Failures on one skill are recorded and do not block remaining skills. `digests`
 * caches file digests keyed by file metadata across syncs to avoid re-hashing
 * unchanged files. Aborts immediately when `signal` fires.
 */
export async function keepSharedSkillsCopy(
  paths: HomePaths,
  skills: readonly SharedSkill[],
  read: ReadSkillPiece,
  signal: AbortSignal,
  digests: Digests,
): Promise<SkillsCopied> {
  const root = paths.sharedSkills;
  const wanted = new Map<string, Map<string, SkillFile>>();
  for (const skill of skills) {
    const folder = join(root, skill.folder);
    if (skill.folder.startsWith(".") || dirname(folder) !== root) continue;
    const files = new Map<string, SkillFile>();
    for (const file of skill.files.toSorted((a, b) => Number(a.path === "SKILL.md") - Number(b.path === "SKILL.md"))) {
      const at = join(folder, ...file.path.split("/"));
      if (isInside(folder, at)) files.set(at, file);
    }
    wanted.set(skill.folder, files);
  }
  const kept = new Set([...wanted.values()].flatMap((files) => [...files.keys()]));
  let changed = false;
  const failed: string[] = [];
  const attempt = async (name: string, work: () => Promise<void>): Promise<void> => {
    try {
      await work();
    } catch (error) {
      if (signal.aborted) throw error;
      failed.push(`${name}: ${asError(error).message}`);
    }
  };
  if ((await lstat(root).catch(() => undefined))?.isDirectory() === false) changed = await clearCopy(root, kept, signal);
  const found = await readdir(root).catch((error: unknown) => {
    if (codeOf(error) === "ENOENT") return [];
    throw error;
  });
  for (const name of found.filter((name) => !wanted.has(name))) {
    await attempt(name, async () => {
      await clearCopy(join(root, name), new Set(), signal);
      signal.throwIfAborted();
      await rm(join(root, name), { recursive: true, force: true });
      changed = true;
    });
  }
  for (const [folder, files] of wanted) {
    await attempt(folder, async () => {
      if (await clearCopy(join(root, folder), new Set(files.keys()), signal)) changed = true;
      for (const [at, file] of files) {
        signal.throwIfAborted();
        if (await holds(at, file, digests, signal)) continue;
        await mkdir(dirname(at), { recursive: true, mode: 0o700 });
        await fetchFile(at, folder, file, read, signal, digests);
        changed = true;
      }
    });
  }
  for (const path of digests.keys()) if (!kept.has(path)) digests.delete(path);
  return { changed, failed };
}

/** Returns true if `at` already matches `file` (updating its mode in place if only permissions differ). */
async function holds(at: string, file: SkillFile, digests: Digests, signal: AbortSignal): Promise<boolean> {
  const found = await stat(at).catch(() => undefined);
  if (found?.isFile() !== true || found.size !== file.size || (await knownDigest(at, found, digests, digests, signal)) !== file.digest) return false;
  if ((found.mode & 0o777) !== modeOf(file)) {
    await chmod(at, modeOf(file));
    digests.set(at, { look: digestLook(await stat(at)), digest: file.digest });
  }
  return true;
}

/** Download `file` for `folder` to a temporary file beside `at`, verify its SHA-256 digest, and atomically rename it into place. */
async function fetchFile(at: string, folder: string, file: SkillFile, read: ReadSkillPiece, signal: AbortSignal, digests: Digests): Promise<void> {
  const partial = join(dirname(at), `.${basename(at)}.part`);
  try {
    const handle = await open(partial, "w", modeOf(file));
    try {
      for (let offset = 0; offset < file.size; ) {
        const piece = await read({ folder, path: file.path, offset, length: Math.min(SKILL_PIECE_BYTES, file.size - offset) }, signal);
        if (piece.byteLength === 0) throw new Error(`Unexpected EOF reading ${folder}/${file.path} at ${String(offset)} of ${String(file.size)} bytes.`);
        const kept = piece.subarray(0, file.size - offset);
        await handle.write(kept, 0, kept.byteLength, offset);
        offset += kept.byteLength;
      }
      await handle.chmod(modeOf(file));
      await handle.sync();
    } finally {
      await handle.close();
    }
    if ((await fileDigest(partial, signal)) !== file.digest) throw new Error(`${folder}/${file.path} changed during sync.`);
    signal.throwIfAborted();
    await rename(partial, at);
    digests.set(at, { look: digestLook(await stat(at)), digest: file.digest });
  } finally {
    await rm(partial, { force: true });
  }
}
