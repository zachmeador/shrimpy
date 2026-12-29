import { createHash } from "node:crypto";
import { createReadStream, type Stats } from "node:fs";

/** Compute the hex SHA-256 digest of `path` by streaming chunks so large files use constant memory. Aborts if `signal` fires. */
export async function fileDigest(path: string, signal?: AbortSignal): Promise<string> {
  const hash = createHash("sha256");
  for await (const part of createReadStream(path, signal === undefined ? {} : { signal })) hash.update(part as Buffer);
  return hash.digest("hex");
}

/** Cache of computed hex SHA-256 digests keyed by full path, paired with the file metadata fingerprint at hash time. */
export type Digests = Map<string, { look: string; digest: string }>;

/** File metadata fingerprint (size, mtime, inode, mode) used to validate cached digests. Mode is included because chmod does not change size or mtime. */
export const digestLook = (info: Stats): string => `${String(info.size)} ${String(info.mtimeMs)} ${String(info.ino)} ${info.mode.toString(8)}`;

/**
 * Return the SHA-256 digest of `path` given its `info` stats, reusing the cached
 * digest in `known` when file metadata matches and hashing the file otherwise.
 * Stores the result in `into` (which may be `known`). Aborts if `signal` fires.
 */
export async function knownDigest(path: string, info: Stats, known: Digests, into: Digests, signal?: AbortSignal): Promise<string> {
  const look = digestLook(info);
  const was = known.get(path);
  const digest = was?.look === look ? was.digest : await fileDigest(path, signal);
  into.set(path, { look, digest });
  return digest;
}
