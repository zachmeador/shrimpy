import type { Stats } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import { listFolder } from "./list.node.ts";

/** Entry yielded while walking a directory tree. */
export type WalkEntry =
  /** A matching non-directory entry with its stat metadata. */
  | { readonly kind: "file"; readonly path: string; readonly info: Stats }
  /** A matching entry that could not be stat'd, such as a broken symlink. */
  | { readonly kind: "unseen"; readonly path: string; readonly error: unknown }
  /** A directory that could not be read, such as one that does not exist. */
  | { readonly kind: "unread"; readonly path: string; readonly error: unknown };

/** An entry of a folder, looked at: what it is, or why that can't be said. */
type Looked = { path: string; info: Stats } | { path: string; error: unknown };

/**
 * Recursively yield files under `folder` matching `keep` (all files by default),
 * sorted by name. Skips hidden files and directories and follows symlinks. Tracks
 * visited real paths sequentially to prevent symlink cycles deterministically.
 */
export function walkFiles(folder: string, keep: (path: string) => boolean = () => true): AsyncGenerator<WalkEntry> {
  return walk(folder, keep, new Set());
}

async function* walk(folder: string, keep: (path: string) => boolean, seen: Set<string>): AsyncGenerator<WalkEntry> {
  let names: string[];
  try {
    const real = await realpath(folder);
    if (seen.has(real)) return;
    seen.add(real);
    names = (await listFolder(folder)).map((entry) => entry.name);
  } catch (error) {
    yield { kind: "unread", path: folder, error };
    return;
  }
  const looks = await Promise.all(
    names.map(async (name): Promise<Looked> => {
      const path = join(folder, name);
      try {
        return { path, info: await stat(path) };
      } catch (error) {
        return { path, error };
      }
    }),
  );
  for (const look of looks) {
    if ("info" in look && look.info.isDirectory()) yield* walk(look.path, keep, seen);
    else if (!keep(look.path)) continue;
    else if ("info" in look) yield { kind: "file", path: look.path, info: look.info };
    else yield { kind: "unseen", path: look.path, error: look.error };
  }
}
