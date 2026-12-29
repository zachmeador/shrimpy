import { join } from "node:path";
import { type Lock, LockHeldError, takeLock } from "../../lib/lock/node.ts";
import { homePaths } from "./layout.node.ts";
import { makeFolderInHome } from "./make-folder.node.ts";

/**
 * One owner per home. Take it before opening storage: opening a home's
 * storage rewrites unfinished work, so a second opener corrupts the owner.
 * Take it before moving a home too, since a running agent writes by its path.
 */
export function takeOwnerLock(home: string): Lock {
  const { root, runtime } = homePaths(home);
  makeFolderInHome(root, runtime);
  const words = `Another process owns the agent home at ${home}. Talk to that agent instead of opening its storage.`;
  return takeLock(join(runtime, "owner.lock"), (cause) => new LockHeldError(words, { cause }));
}
