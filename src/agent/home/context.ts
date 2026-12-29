import { readdir, realpath, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { HomeContext } from "../../contracts/agent/index.ts";
import { compare, isMarkdown, whyUnseen } from "../../lib/files/index.ts";
import { type MarkdownRead, readMarkdown } from "../../lib/files/node.ts";
import { refuse } from "../../lib/refusal/index.ts";
import { entryOf, find } from "./browse.ts";
import type { HomePaths } from "./layout.ts";

/** Read the Markdown files of `context/` that hold text, each by its path in the home, in the order the agent's instructions have them. */
export const readContext = (paths: HomePaths): Promise<MarkdownRead> =>
  readMarkdown(paths.context, { named: (path) => relative(paths.root, path).split(sep).join("/") });

/**
 * The files the agent reads from `context/`, in its order, and what it skips
 * there, each with why. Both come from the files as they are now, through the
 * reader that fills the agent's instructions, so they can't disagree with it.
 * An empty folder holds nothing to skip and isn't listed. The agent follows a
 * link to a folder out of the home, so what it reads there is named, but what
 * it skips there isn't, since nobody is shown what is out of the home.
 */
export async function contextIn(paths: HomePaths): Promise<HomeContext> {
  const { shown } = await find(paths, "context");
  const { files, leftOut } = await readContext(paths);
  const read = new Set(files.map(({ path }) => path));
  const reasons = new Map(leftOut.map(({ file, reason }) => [file, reason]));
  const unread = reasons.get("context");
  if (unread !== undefined) refuse(`Can't read context/: ${unread}.`);

  const skipped: HomeContext["skipped"] = [];
  const seen = new Set<string>();
  const walk = async (folder: string, under: string): Promise<void> => {
    const real = await realpath(folder);
    if (seen.has(real)) return;
    seen.add(real);
    for (const name of (await readdir(real)).sort(compare)) {
      const path = `${under}/${name}`;
      if (read.has(path)) continue;
      const { kind, empty } = await entryOf(shown, join(real, name), name);
      const told = name.startsWith(".") ? "hidden" : reasons.get(path);
      if (kind === "folder" && told === undefined) await walk(join(real, name), path);
      else {
        const reason = told ?? (await whySkipped(join(real, name)));
        if (reason !== undefined && !empty) skipped.push({ path, kind, reason });
      }
    }
  };
  await walk(paths.context, "context");
  return { files: [...read], skipped: skipped.sort((a, b) => compare(a.path, b.path)) };
}

/** Why the agent skips an entry that its reader says nothing about, or undefined for a folder, which it reads. */
async function whySkipped(path: string): Promise<string | undefined> {
  try {
    if ((await stat(path)).isDirectory()) return undefined;
  } catch (error) {
    return whyUnseen(error);
  }
  return isMarkdown(path) ? "empty" : "not Markdown";
}
