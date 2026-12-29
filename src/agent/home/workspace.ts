import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { SharedSkill } from "../../contracts/gateway/index.ts";
import { asError } from "../../lib/errors/index.ts";
import { isMarkdown, type MarkdownFile } from "../../lib/files/index.ts";
import { type Digests, type MarkdownRead, readMarkdown, saveFile } from "../../lib/files/node.ts";
import { backoff, pause } from "../../lib/retry/index.ts";
import { clearCopy, isInside } from "./files.ts";
import type { HomePaths } from "./layout.ts";
import { keepSharedSkillsCopy, type ReadSkillPiece } from "./shared-skills.ts";

/** Syncs local caches of gateway-hosted workspace context and shared skills. */
export interface WorkspaceCopier {
  /** Queue a sync of workspace context files, superseding any pending sync. */
  context(files: readonly MarkdownFile[]): void;
  /** Queue a sync of shared skills using `read`, aborting any in-flight sync of an earlier list. */
  skills(skills: readonly SharedSkill[], read: ReadSkillPiece): void;
  /** Abort in-flight syncs and wait for them to finish. */
  close(): Promise<void>;
}

/**
 * Sync local caches of workspace context and shared skills as updates arrive from
 * the gateway. Context and skills sync on independent lanes so a large skill
 * download does not block context updates, and each lane processes only the latest
 * snapshot. Calls `changed` after any sync that modifies disk so the agent reloads
 * immediately. Failures are reported via `onError` and retried with exponential
 * backoff until the sync succeeds or is superseded.
 */
export function workspaceCopier(paths: HomePaths, options: { changed(): Promise<unknown>; onError(error: Error): void }): WorkspaceCopier {
  const closing = new AbortController();
  const context = copyLane(`workspace context in ${paths.workspaceContext}`, closing.signal, options);
  const skills = copyLane(`shared skills in ${paths.sharedSkills}`, closing.signal, options);
  const digests: Digests = new Map();
  return {
    context(files) {
      context.want(async () => ({ changed: await keepWorkspaceCopy(paths, files), failed: [] }));
    },
    skills(wanted, read) {
      skills.want((signal) => keepSharedSkillsCopy(paths, wanted, read, signal, digests));
    },
    async close() {
      closing.abort();
      await Promise.all([context.stopped(), skills.stopped()]);
    },
  };
}

/** A single sync operation returning whether any file changed and per-item failure messages. */
type Copy = (signal: AbortSignal) => Promise<{ changed: boolean; failed: readonly string[] }>;

/**
 * Serialized sync lane for one cache directory. Runs one sync at a time; a new
 * request aborts any in-flight sync. Failed syncs retry with exponential backoff
 * and deduplicate identical error messages until the error changes or clears.
 * If an aborted sync already modified disk, `changed` is deferred to the next
 * completed sync rather than firing for the stale one.
 */
function copyLane(what: string, closing: AbortSignal, options: { changed(): Promise<unknown>; onError(error: Error): void }) {
  const pauses = backoff({ firstMs: 1_000, maxMs: 60_000 });
  let wanted: Copy | undefined;
  let stop = new AbortController();
  let running: Promise<void> | undefined;
  let owed = false;
  let said: string | undefined;
  const run = async (): Promise<void> => {
    while (wanted !== undefined && !closing.aborted) {
      const copy = wanted;
      wanted = undefined;
      stop = new AbortController();
      const signal = AbortSignal.any([closing, stop.signal]);
      let failure: string | undefined;
      try {
        const { changed, failed } = await copy(signal);
        owed ||= changed;
        if (signal.aborted) continue;
        if (owed) await options.changed();
        owed = false;
        if (failed.length > 0) failure = failed.join(" ");
      } catch (error) {
        if (signal.aborted) {
          owed = true;
          continue;
        }
        failure = asError(error).message;
      }
      if (failure === undefined) {
        pauses.reset();
        said = undefined;
        continue;
      }
      if (failure !== said) options.onError(new Error(`Couldn't sync ${what}: ${failure}`));
      said = failure;
      wanted ??= copy;
      await pause(pauses.next(), signal);
    }
    running = undefined;
  };
  return {
    want(copy: Copy): void {
      if (closing.aborted) return;
      wanted = copy;
      stop.abort();
      running ??= run();
    },
    stopped: (): Promise<void> => running ?? Promise.resolve(),
  };
}

/**
 * Read the home's copy of the workspace context, each file by its path on the
 * gateway's machine: the copy keeps every file at that path inside it. What
 * can't be read is left out under the path `leftOutAs` gives it.
 */
export async function readWorkspaceCopy(paths: HomePaths, leftOutAs?: (path: string) => string): Promise<MarkdownRead> {
  const read = await readMarkdown(paths.workspaceContext, leftOutAs === undefined ? {} : { leftOutAs });
  return { ...read, files: read.files.map(({ path, text }) => ({ path: `/${path}`, text })) };
}

/**
 * Sync the workspace context cache to match `files` (keyed by their paths on the
 * gateway machine). Removes unlisted entries and symlinks first via `clearCopy`,
 * then writes any file whose content changed. Skips non-Markdown files and paths
 * that escape the cache directory. Returns true if anything changed.
 */
export async function keepWorkspaceCopy(paths: HomePaths, files: readonly MarkdownFile[]): Promise<boolean> {
  const root = paths.workspaceContext;
  const at = (path: string): string => join(root, ...path.split("/"));
  const wanted = files.filter(({ path }) => isMarkdown(path) && isInside(root, at(path)));
  let changed = await clearCopy(root, new Set(wanted.map(({ path }) => at(path))));
  const had = await readWorkspaceCopy(paths);
  const texts = new Map(had.files.map(({ path, text }) => [path, text]));
  for (const { path, text } of wanted) {
    if (texts.get(path) === text) continue;
    await mkdir(dirname(at(path)), { recursive: true, mode: 0o700 });
    saveFile(at(path), text);
    changed = true;
  }
  return changed;
}
