import { existsSync, mkdirSync } from "node:fs";
import { join, relative, sep } from "node:path";

/**
 * Make `folder`, which is somewhere in the agent home at `root`, if it isn't
 * there. The home itself is never made: one that has just moved away, as a
 * rename moves it, stays gone, and that is an error.
 */
export function makeFolderInHome(root: string, folder: string): void {
  if (!existsSync(root)) throw new Error(`There is no agent home at ${root}.`);
  let made = root;
  for (const name of relative(root, folder).split(sep)) {
    made = join(made, name);
    try {
      mkdirSync(made, { mode: 0o700 });
    } catch (error) {
      if (!existsSync(made)) throw error;
    }
  }
}
