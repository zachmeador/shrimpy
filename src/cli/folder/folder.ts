import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, renameSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { homePaths, isHome, saveName, takeOwnerLock } from "../../contracts/agent/node.ts";
import { MACHINE_FILE } from "../../contracts/gateway/index.ts";
import { type Lock, LockHeldError, takeLock } from "../../lib/lock/node.ts";
import { UsageError } from "../usage/index.ts";

/** The variable that names a Shrimpy folder other than the default. */
export const FOLDER_VARIABLE = "SHRIMPY_DIR";

/** The folder of the Shrimpy folder that holds one home for each agent. */
const AGENTS = "agents";

/** The folder of the Shrimpy folder that holds the homes of agents removed from the roster, with every file. */
const REMOVED = "removed";

/** The folder of the Shrimpy folder that holds the sign-ins, keys and model servers every agent started there shares. */
const PROVIDERS = "providers";

/** The folder of the Shrimpy folder that holds the gateway's data, where `up` keeps it unless it is told another place. */
const GATEWAY = "gateway";

/** The folder of the Shrimpy folder that holds the workspace context, the notes the gateway started there gives every agent on the network. */
const CONTEXT = "context";

/** Directory inside the Shrimpy folder holding shared skills hosted by the gateway. */
const SKILLS = "skills";

/** The file of the Shrimpy folder that holds the person's own settings, such as their name, which the gateway started there reads. */
const SETTINGS = "settings.json";

/**
 * What marks a folder as Shrimpy's: a new setup starts with a home, a sign-in,
 * the person's settings or the file of a machine that joined a gateway as the
 * person's own.
 */
const MARKS = [AGENTS, PROVIDERS, SETTINGS, MACHINE_FILE];

const MAKE_AN_AGENT = "shrimpy agent init <name> --model <provider/id>";

/** The file that makes a folder an agent's home, and holds the agent's name and the model it starts with, if it names one. */
export const homeConfigFile = (home: string): string => homePaths(home).config;

/** Where the Shrimpy folder is when `SHRIMPY_DIR` names none: `shrimpy` in the person's own folder, which is `home` if it is not this process's. */
export function defaultFolderPath(home: string = homedir()): string {
  return join(home, "shrimpy");
}

/** Where the Shrimpy folder is: `SHRIMPY_DIR` when it is set, and `shrimpy` in the person's own folder when not. Nothing is read or made. */
export function folderPath(): string {
  const given = process.env[FOLDER_VARIABLE];
  return given === undefined || given === "" ? defaultFolderPath() : resolve(given);
}

/**
 * The permissions of the Shrimpy folder, such as 755, when other accounts can
 * open it, or undefined when only its owner can or there is no folder. Shrimpy
 * makes the folder private, and one it didn't make may not be. Nothing is made.
 */
export function folderOpenToOthers(): string | undefined {
  const found = statSync(folderPath(), { throwIfNoEntry: false });
  if (found?.isDirectory() !== true || (found.mode & 0o077) === 0) return undefined;
  return (found.mode & 0o777).toString(8);
}

/**
 * Where the Shrimpy folder's `providers/` is, which an agent is told when it is
 * started and never looks for. Nothing is read or made: an agent takes what is
 * there, and a folder with no `providers/` gives it nothing.
 */
export function providersPath(): string {
  return join(folderPath(), PROVIDERS);
}

/**
 * Where the person's settings are: `settings.json` in the Shrimpy folder, which
 * the gateway started there reads when it starts and whenever it changes.
 * Nothing is read or made.
 */
export function settingsPath(): string {
  return join(folderPath(), SETTINGS);
}

/**
 * Where the workspace context is: `context/` in the Shrimpy folder, whose
 * Markdown files the gateway started there hosts for every agent on the
 * network. Nothing is read or made.
 */
export function workspaceContextPath(): string {
  return join(folderPath(), CONTEXT);
}

/**
 * Return the path to `skills/` in the Shrimpy folder, where the gateway hosts
 * shared skills for agents on the network. Does not read or create the directory.
 */
export function sharedSkillsPath(): string {
  return join(folderPath(), SKILLS);
}

/**
 * The Shrimpy folder's `providers/`, for a command that writes there. The folder
 * must be Shrimpy's, as it must for everything else that makes something in it.
 * Nothing is made yet: whatever writes makes `providers/` when it has something
 * to put in it.
 */
export function providersFolder(): string {
  return join(ownFolder(), PROVIDERS);
}

/**
 * The Shrimpy folder, for a command that keeps this machine's place in it as one
 * of the person's own. The folder must be Shrimpy's, as it must for everything
 * else that makes something in it. Nothing is made yet.
 */
export function machineFolder(): string {
  return ownFolder();
}

/**
 * Where the gateway's data is, when the Shrimpy folder has a gateway of its own:
 * `up` keeps it in `gateway/` of the folder. Nothing is read or made. A gateway
 * that was given a data directory somewhere else is not found this way.
 */
export function gatewayOfItsOwn(): string | undefined {
  const data = join(folderPath(), GATEWAY);
  return existsSync(data) ? data : undefined;
}

/** Whether `word` is a path, and not the name of an agent: it has a path separator in it, or starts with `.` or `~`. */
export function isPath(word: string): boolean {
  return word.includes("/") || word.includes(sep) || word.startsWith(".") || word.startsWith("~");
}

/**
 * The Shrimpy folder, once it is known to be Shrimpy's: it is not there yet,
 * or it holds nothing but dot files, such as the `.DS_Store` Finder leaves, or
 * it has an `agents/` or a `providers/` folder. A folder with other files and
 * neither, such as a clone of this repository, belongs to someone else, and
 * nothing is made in it.
 */
function ownFolder(): string {
  const folder = folderPath();
  if (!existsSync(folder)) return folder;
  if (!statSync(folder).isDirectory()) {
    throw new Error(
      `${folder} is a file, so Shrimpy can't keep its folder there. ` +
        `Set ${FOLDER_VARIABLE} to another folder, or move this file.`,
    );
  }
  const marked = MARKS.some((mark) => existsSync(join(folder, mark)));
  if (marked || readdirSync(folder).every((entry) => entry.startsWith("."))) return folder;
  throw new Error(
    `${folder} has other files in it and no ${AGENTS}/ or ${PROVIDERS}/ folder, so Shrimpy won't make anything there. ` +
      `Set ${FOLDER_VARIABLE} to another folder, or move this one.`,
  );
}

/** The agents the Shrimpy folder has: the folders of `agents/` that are homes, by name. */
function agentsIn(folder: string): string[] {
  const agents = join(folder, AGENTS);
  if (statSync(agents, { throwIfNoEntry: false }) === undefined) return [];
  return readdirSync(agents)
    .filter((name) => isHome(join(agents, name)))
    .sort();
}

/** The home of the agent called `name` in `folder`: the folder of that name in `agents/`. */
function homeIn(folder: string, name: string): string {
  if (name === "") throw new UsageError("The agent's name is empty. Give a name, like scout, or a path.");
  return join(folder, AGENTS, name);
}

/**
 * The home an `<agent>` argument means. A path is that folder. A name is the
 * agent of that name in the Shrimpy folder, which must have one: the error
 * lists the agents it does have, and says how to make this one.
 */
export function homeNamed(word: string): string {
  if (isPath(word)) return resolve(word);
  const folder = ownFolder();
  const home = homeIn(folder, word);
  if (isHome(home)) return home;

  const agents = agentsIn(folder);
  const where = join(folder, AGENTS);
  const missing =
    agents.length === 0
      ? `There is no agent called ${word}, and ${where} has no agents yet.`
      : `There is no agent called ${word} in ${where}. The agents there are: ${agents.join(", ")}.`;
  // A home in the current directory with this name is probably what was meant, and takes `./` to reach.
  const here = isHome(word) ? ` To use the folder in this directory, write ./${word}.` : "";
  throw new Error(`${missing} Make it with: ${MAKE_AN_AGENT.replace("<name>", () => word)}${here}`);
}

/** Where `agent init` makes the home `word` means: that path, or the folder named for it in the Shrimpy folder's `agents/`. */
export function newHome(word: string): string {
  return isPath(word) ? resolve(word) : homeIn(ownFolder(), word);
}

/**
 * The home of the agent called `name` in the Shrimpy folder, whether or not it has one yet, and whether it does. For a
 * command that makes the home when there is none. The folder must be Shrimpy's, and `name` a plain name: a path would
 * lead out of `agents/`.
 */
export function homeInFolder(name: string): { home: string; exists: boolean } {
  if (isPath(name)) throw new UsageError(`"${name}" is a path, and the home of an agent in the Shrimpy folder is named by a plain name.`);
  const home = homeIn(ownFolder(), name);
  return { home, exists: isHome(home) };
}

/**
 * The homes of the agents the Shrimpy folder has, and the folder of `agents/`
 * they are in, for a command that has to say which agent to name. Nothing is
 * made, and a folder that is someone else's is refused as it is anywhere else.
 */
export function agentsListed(): { where: string; homes: string[] } {
  const folder = ownFolder();
  const where = join(folder, AGENTS);
  return { where, homes: agentsIn(folder).map((name) => join(where, name)) };
}

/**
 * Whether the Shrimpy folder has a home for the agent called `name`, which is
 * what `agent serve <name>` would start, and the folder of `agents/` it looked
 * in. Nothing is made, and a folder that is someone else's has none.
 */
export function lookForHome(name: string): { found: boolean; where: string } {
  const where = join(folderPath(), AGENTS);
  // A name that is a path is not the name of a home, and `agent serve` would take it for the folder it points to.
  return { found: !isPath(name) && isHome(join(where, name)), where };
}

/**
 * Move `home` out of `agents/` into the Shrimpy folder's `removed/`, with every file, so that a running `up` stops
 * its agent, and give where it is now: a folder of the same name, with a number after it when a home removed before
 * has that name.
 */
export function setHomeAside(home: string): string {
  const removed = join(ownFolder(), REMOVED);
  mkdirSync(removed, { recursive: true, mode: 0o700 });
  const name = basename(home);
  let place = join(removed, name);
  for (let count = 2; existsSync(place); count += 1) place = join(removed, `${name}-${count}`);
  renameSync(home, place);
  return place;
}

/**
 * Lets one `join` at a time look for, make and change homes in the Shrimpy
 * folder. A second one could take a home the first is still joining, or drop
 * the token it is waiting to have accepted.
 */
export function takeJoinLock(): Lock {
  const folder = dataFolder();
  const words = `Another shrimpy join is running in ${folder}. Run this again when it has finished.`;
  return takeLock(join(folder, AGENTS, ".join.lock"), (cause) => new LockHeldError(words, { cause }));
}

/** The owner lock of `home`, which keeps an agent from starting there, or undefined while one runs. */
export function lockUnlessRunning(home: string): Lock | undefined {
  try {
    return takeOwnerLock(home);
  } catch (error) {
    if (error instanceof LockHeldError) return undefined;
    throw error;
  }
}

/**
 * Where the home of an agent renamed `name` belongs: the folder of that name in
 * `agents/` for a home that is there, and where it is for any other home.
 * `taken` when something else is there already.
 */
export function homeRenamed(home: string, name: string): { place: string; taken: boolean } {
  const agents = join(folderPath(), AGENTS);
  if (!existsSync(agents) || realpathSync(dirname(home)) !== realpathSync(agents)) return { place: home, taken: false };
  const place = join(dirname(home), name);
  // A link that leads nowhere is in the way too.
  const [there, here] = [lstatSync(place, { throwIfNoEntry: false }), lstatSync(home)];
  // A file system that ignores case finds the home itself when only the case of its name changes.
  return { place, taken: there !== undefined && (there.ino !== here.ino || there.dev !== here.dev) };
}

/**
 * Give the agent at `home` the name `name`: its folder in `agents/`, unless
 * something else has that name, then its `agent.json`. The caller holds the
 * home's owner lock, so no agent runs there. Returns where the home is now.
 * The folder moves first: if this is cut short, the agent still has its old
 * name at the next start, and is renamed again.
 */
export function renameHome(home: string, name: string): string {
  const { place, taken } = homeRenamed(home, name);
  const now = taken ? home : place;
  if (now !== home) renameSync(home, now);
  saveName(now, name);
  return now;
}

/** Why the home of an agent renamed `name` is still at `home`, and how to move it once it can be. */
export const homeStays = (name: string, home: string, place: string): string =>
  `${name}'s home stays at ${home}: ${place} already exists. To move it, stop ${name} and rename the folder.`;

/** The homes of every agent in the Shrimpy folder, for `up` when it is told no agents. A folder with none gives an empty list. */
export function allHomes(): string[] {
  return agentsListed().homes;
}

/** The error for `up` when there is nothing to start: the folder has no agents, and the error says how to make one, or how to start the gateway for agents elsewhere. */
export function nothingToStart(): Error {
  return new Error(
    `There are no agents in ${join(folderPath(), AGENTS)} yet, so there is nothing to start. To start the gateway and ` +
      "the chat server for agents that live elsewhere, give --listen <host:port>. " +
      `To make an agent here, run: ${MAKE_AN_AGENT}`,
  );
}

/**
 * The folder `up` keeps the gateway's and the chat server's data in when it is
 * not told another: the Shrimpy folder, with its `agents/` folder made first,
 * because that is what tells the next command the folder is Shrimpy's.
 */
export function dataFolder(): string {
  const folder = ownFolder();
  mkdirSync(join(folder, AGENTS), { recursive: true, mode: 0o700 });
  return folder;
}
