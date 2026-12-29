/**
 * An agent's home on disk, as the agent alone reads it. The files it shares
 * with the `shrimpy` command, such as `agent.json` and the trigger files, are
 * in `contracts/agent`; this adds where the agent keeps its own,
 * what its instructions, context and skills files tell the agent, read into a
 * snapshot together with built-in skills and cached copies of the workspace
 * context and shared skills (retaining previously read entries when a reload
 * skips them), plus its breadcrumbs directory. It manages breadcrumbs, syncs
 * the local caches of workspace context and shared skills from the gateway,
 * and saves files that came with
 * messages, a folder for each day, saving each once. It also looks at the files an
 * agent reads, by their names, sizes, modes and times and never their contents,
 * so the agent can tell when to read them again, and says what to do with
 * storage that another version of Shrimpy wrote. It lists the home's folders and
 * every file in it, says which files of `context/` the agent reads and which it
 * skips, reads its files, finds lines in them and makes thumbnails of
 * its pictures, for whoever may look at them, never leaving the home and never
 * showing `state/`. It must not know about the engine, the model runtime or how
 * the agent is reached, so it is handed what makes a thumbnail or a smaller
 * copy of a picture.
 */
export { type KeptFiles, keptFiles } from "./attachments.ts";
export { BREADCRUMB_LIMIT, type BreadcrumbFile, readBreadcrumbs, removeBreadcrumb, writeBreadcrumb } from "./breadcrumbs.ts";
export { fileAt, filesIn, folderAt, linesWith, thumbnailAt } from "./browse.ts";
export { contextIn } from "./context.ts";
export { cutText, shownIn } from "./files.ts";
export { type HomePaths, homePaths, storageOfAnotherVersion } from "./layout.ts";
export { lookAtHome } from "./look.ts";
export { carryOver, type HomeSnapshot, readHomeSnapshot } from "./snapshot.ts";
export { type WorkspaceCopier, workspaceCopier } from "./workspace.ts";
