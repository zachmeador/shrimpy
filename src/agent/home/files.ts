import { lstat, readdir, rm, rmdir } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { cutEnd } from "../../lib/text/index.ts";

/** Whether `path` is inside `folder`, and not `folder` itself. */
export const isInside = (folder: string, path: string): boolean => path.startsWith(`${folder}${sep}`);

/**
 * Remove everything inside the agent-managed cache directory `root` except files in `keep`:
 * symlinks, non-regular entries, unlisted files, and any directories that become empty.
 * Symlinks are unlinked rather than followed so targets outside `root` are untouched and
 * subsequent writes cannot traverse them. Throws if `signal` is aborted before the next
 * deletion. Returns true if anything was removed.
 */
export async function clearCopy(root: string, keep: ReadonlySet<string>, signal?: AbortSignal): Promise<boolean> {
  const found = await lstat(root).catch(() => undefined);
  if (found === undefined) return false;
  if (found.isDirectory()) return clearFolder(root, keep, signal);
  signal?.throwIfAborted();
  await rm(root, { force: true });
  return true;
}

async function clearFolder(folder: string, keep: ReadonlySet<string>, signal: AbortSignal | undefined): Promise<boolean> {
  let cleared = false;
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) {
      if (await clearFolder(path, keep, signal)) cleared = true;
      if ((await readdir(path)).length > 0) continue;
      signal?.throwIfAborted();
      await rmdir(path);
      cleared = true;
    } else if (!entry.isFile() || !keep.has(path)) {
      signal?.throwIfAborted();
      await rm(path, { force: true });
      cleared = true;
    }
  }
  return cleared;
}

/** Where `path` is, as a left-out file says: inside `root` with `/` between folders, or its absolute path when it is not in `root`. */
export function shownIn(root: string, path: string): string {
  const inside = relative(root, path);
  const outside = inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside);
  return inside === "" || outside ? path : inside.split(sep).join("/");
}

const CUT_MARKER = "\n[truncated]";

/**
 * `text` cut to at most `limit` characters, never between the two halves of a
 * character that takes two, with a last line that says it was cut. Text that
 * fits is as it is.
 */
export function cutText(text: string, limit: number): string {
  const kept = cutEnd(text, limit);
  return kept === text ? text : `${kept.trimEnd()}${CUT_MARKER}`;
}
