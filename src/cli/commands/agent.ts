import { basename, dirname } from "node:path";
import { parseArgs } from "node:util";
import type { HomeAgent } from "../../agent/index.ts";
import { checkAgentName, harnessAgentName, modelWords, parseModelChoice } from "../../contracts/agent/index.ts";
import { initHome, isHome, providerPaths, readEndpoint, readMembership, takeOwnerLock } from "../../contracts/agent/node.ts";
import { findMember } from "../../contracts/chat/index.ts";
import { thisMachine } from "../../contracts/gateway/node.ts";
import { asError } from "../../lib/errors/index.ts";
import { localTime } from "../../lib/time/index.ts";
import { homeNamed, homeRenamed, homeStays, isPath, newHome, providersPath, renameHome } from "../folder/index.ts";
import type { Io } from "../io/index.ts";
import { shrimpyCommand } from "../programs/index.ts";
import { askGateway, askLocalGateway, onAgent, requireShellAdmin } from "../talk/index.ts";
import { AGENT_OPTION, AGENT_USAGE, checking, expectArguments, parsing, UsageError } from "../usage/index.ts";
import type { Command } from "./command.ts";
import { connectIfRunning } from "./connected.ts";
import { folderDefault } from "./folder-default.ts";
import { HARNESS_DETAILS, HARNESS_OPTIONS, HARNESS_USAGE, harnessFrom, harnessModel, harnessNext } from "./harness-flags.ts";
import { printNext, type Step } from "./next.ts";
import { leftOutLines, whatItReads } from "./reloaded.ts";
import {
  ABOUT_ANOTHER_AGENT,
  AN_AGENT,
  agentToActOn,
  atHome,
  ITS_FILES,
  mayActOn,
  type Target,
  WHICH_AGENT,
} from "./which-agent.ts";

const init: Command = {
  name: "agent init",
  usage: `<agent> [--model <provider/id>] [--name <name>] ${HARNESS_USAGE}`,
  summary: "Create an agent home. Files that already exist are left as they are.",
  details:
    "The agent is named for the folder of its home unless --name gives it another name. Without --model it " +
    "names no model, and starts with the one in providers/default-model.json in your Shrimpy folder, which " +
    "is ~/shrimpy or the folder SHRIMPY_DIR names. A new agent's name is checked against the roster of this " +
    "machine's gateway, which the agent joins when it first runs, and a name the roster holds is refused. With no " +
    `gateway running here, the agent is created unchecked. Run in the shell of an agent, it takes an admin. ${AN_AGENT}\n\n` +
    `${HARNESS_DETAILS} With --harness, <agent> may be omitted and defaults to <hostname>-<harness> (for example, datamaxx-claude).`,
  async run(args, io) {
    const { values, positionals } = parsing(() =>
      parseArgs({
        args,
        options: { name: { type: "string" }, model: { type: "string" }, ...HARNESS_OPTIONS },
        allowPositionals: true,
      }),
    );
    const harness = checking(() => harnessFrom(values));
    const [given] =
      harness !== undefined && positionals.length === 0 ? [harnessAgentName(thisMachine().host, harness.kind)] : expectArguments(positionals, ["<agent>"]);
    const flag = values.model;
    const model = flag === undefined ? undefined : checking(() => (harness === undefined ? parseModelChoice(flag) : harnessModel(harness.kind, flag)));
    await requireShellAdmin("Creating an agent");

    const home = newHome(given);
    const name = values.name ?? folderName(home);
    // A home that already describes an agent may be on the roster as itself.
    const unchecked = isHome(home) ? undefined : await checkRoster(name);
    const { paths, created } = initHome(home, { name, ...(model === undefined ? {} : { model }), ...(harness === undefined ? {} : { harness }) });
    if (created.length === 0) {
      io.out(`The agent ${name} is already set up in ${paths.root}. Nothing was changed.`);
      return 0;
    }
    if (unchecked !== undefined) io.err(unchecked);
    // A home in the Shrimpy folder is found by its name, and one anywhere else by its path.
    const named = !isPath(given);
    const start: Step = named
      ? [`If Shrimpy is running, ${name} will start automatically within a few seconds. Otherwise, start Shrimpy:`, { run: "shrimpy up" }]
      : [
          "Start the agent:",
          { run: `shrimpy up ${paths.root}` },
          "Or, if Shrimpy is already running, run it in the foreground:",
          { run: `shrimpy agent serve ${paths.root}` },
        ];
    if (harness !== undefined) {
      const runs = model === undefined ? `${harness.kind}'s default model` : model.id;
      io.out(`Created agent ${name} in ${paths.root} (harness: ${harness.kind}, model: ${runs}, cwd: ${harness.cwd ?? paths.workspace}).`);
      harnessNext(io, name, harness.kind, start);
      return 0;
    }
    // Where an agent's model and its access come from: its own files first, then the Shrimpy folder's providers/.
    const folder = providerPaths(providersPath());
    const shared = model === undefined ? folderDefault(folder.defaultModel) : undefined;
    io.out(
      model !== undefined
        ? `Created the agent ${name} in ${paths.root}, with the model ${modelWords(model)}.`
        : shared !== undefined
          ? `Created the agent ${name} in ${paths.root}. It names no model, so it starts with ${modelWords(shared)}, your Shrimpy folder's default.`
          : `Created the agent ${name} in ${paths.root}. It names no model, so it starts with the one in ${folder.defaultModel}.`,
    );
    const own = dirname(paths.models);
    const steps: Step[] = [];
    if (model !== undefined) {
      steps.push([
        `Give ${name} access to its model's provider. This signs in for every agent in your Shrimpy folder, ` +
          "unless it is signed in already:",
        { run: "shrimpy login" },
        `Or, for ${name} alone, declare a server in models.json or add a key to auth.json in ${own}.`,
      ]);
    } else if (shared === undefined) {
      // A folder that has a default model was set up for its agents already, and starting says what is missing if it wasn't.
      steps.push([
        `Choose ${name}'s model and give it access. This signs in to a provider for every agent in your Shrimpy ` +
          "folder, and asks which model they start with:",
        { run: "shrimpy login" },
        `Or, for ${name} alone, name a model under "model" in ${paths.config}, and declare a server in ` +
          `models.json or add a key to auth.json in ${own}.`,
      ]);
    }
    steps.push([`Customize ${name}'s persona in ${paths.soul} (optional).`], start);
    printNext(io, steps);
    return 0;
  },
};

/** How long `agent init` waits for the gateway to say who is on its roster. */
const ROSTER_WAIT_MS = 5_000;

/**
 * Refuses `name` when this machine's gateway has a member by it, whatever the case, since the gateway would turn the
 * agent away when it first runs. Gives what to say instead when the roster couldn't be asked, and the agent is made
 * unchecked.
 */
async function checkRoster(name: string): Promise<string | undefined> {
  const view = await askLocalGateway(AbortSignal.timeout(ROSTER_WAIT_MS)).catch((error: unknown) => asError(error));
  if (view instanceof Error) return `The roster couldn't be checked for the name ${name}: ${view.message}`;
  if (view === undefined) {
    return (
      `No gateway is running here, so the name ${name} wasn't checked against the roster. ` +
      `If the roster already has it, the gateway turns ${name} away when it first runs.`
    );
  }
  const holder = findMember(view.members, name);
  if (holder === undefined) return undefined;
  throw new Error(
    `The name ${name} is taken: it belongs to ${holder.kind === "agent" ? "the agent" : "the person"} ${holder.name} on the roster. ` +
      "Names are shared by people and agents, whatever the case. Give this agent another with --name. Nothing was created.",
  );
}

/** The name an agent gets when `--name` gives none: the name of its home's folder, if an agent can have that name. */
function folderName(home: string): string {
  const name = basename(home);
  try {
    checkAgentName(name);
  } catch (error) {
    throw new UsageError(
      `${asError(error).message} An agent is named for its folder; --name gives it a name that differs from its folder's.`,
    );
  }
  return name;
}

const serve: Command = {
  name: "agent serve",
  usage: "<agent> [--now]",
  summary: "Run the agent in the foreground until it is told to stop. shrimpy up starts it for you.",
  details:
    "Prints one JSON line when it is listening. What the agent's home doesn't declare or hold, such as a " +
    "model server or a sign-in, it takes from providers/ in your Shrimpy folder, which is ~/shrimpy or the " +
    "folder SHRIMPY_DIR names. SIGTERM or Ctrl+C stops it: it stops taking input, gives " +
    "running turns up to five seconds to finish, then closes, and work that did not finish resumes at the " +
    "next start. --now skips the wait, and so does a second signal during it. An agent the gateway turns away " +
    "as removed from the roster stops by itself, notes it in its home's state/member.json, and doesn't start " +
    "again until it is let in again. An agent renamed on the roster finishes its running turns, renames its home's " +
    `folder in agents/ to match, and starts again from there. Run in the shell of an agent, it takes an admin. ${AN_AGENT}`,
  async run(args, io) {
    const { values, positionals } = parsing(() =>
      parseArgs({ args, options: { now: { type: "boolean" } }, allowPositionals: true }),
    );
    const [given] = expectArguments(positionals, ["<agent>"]);
    await requireShellAdmin("Starting an agent");

    // Listening for stop requests comes first: whoever reads the "listening" line may signal at once.
    // The first request stops the agent, with a short wait for running turns unless --now is given.
    // A second request while it waits skips the wait.
    let agent: HomeAgent | undefined;
    let requests = 0;
    let firstRequest = (): void => undefined;
    const requested = new Promise<void>((resolveRequest) => {
      firstRequest = resolveRequest;
    });
    const stopListening = io.onStop(() => {
      requests += 1;
      if (requests === 1) firstRequest();
      else void agent?.close({ now: true });
    });
    try {
      const home = homeNamed(given);
      // Loaded here, so that no other command loads the agent program.
      const { startHomeAgent } = await import("../../agent/index.ts");
      const start = (at: string): Promise<HomeAgent> => startHomeAgent(at, { shrimpy: shrimpyCommand(), providers: providersPath() });
      agent = await start(home);
      io.json({ event: "listening", home: agent.home, ...agent.endpoint });
      for (;;) {
        // An agent the gateway turns away as removed stops by itself, and has said why.
        const renamed = await Promise.race([requested, agent.removed, agent.renamed]);
        await agent.close({ now: values.now === true });
        if (renamed === undefined || requests > 0) return 0;
        agent = await start(takeName(io, agent, renamed));
      }
    } finally {
      stopListening();
    }
  },
};

/** Give the home of `agent`, which has closed, the agent's new name, and return where the home is now. */
function takeName(io: Io, { home, name: before }: HomeAgent, name: string): string {
  const lock = takeOwnerLock(home);
  try {
    const { place, taken } = homeRenamed(home, name);
    const now = renameHome(home, name);
    if (taken) io.err(`Renamed ${before} to ${name}. ${homeStays(name, home, place)}`);
    else io.out(`Renamed ${before} to ${name}. Home: ${now}.`);
    return now;
  } catch (error) {
    throw new Error(
      `${before} is ${name} on the roster now, but its home couldn't be renamed: ${asError(error).message}. ` +
        "The agent has stopped, and tries again when it next starts.",
      { cause: error },
    );
  } finally {
    lock.release();
  }
}

const status: Command = {
  name: "agent status",
  usage: AGENT_USAGE,
  summary: "Say whether the agent is running, and how to reach it.",
  details:
    "Prints one JSON line: for an agent named on the roster, its name, whether it is running, the machine and the " +
    "home its latest link came from, and when the gateway last saw it linked; for a home on this machine, the " +
    "home, this machine, and whether an agent is running there, with its socket and process when one is, and " +
    "when the gateway turned it away as removed, if it did. Exits 0 " +
    `if an agent is running and 1 if not. ${WHICH_AGENT} ${ABOUT_ANOTHER_AGENT}`,
  async run(args, io) {
    const { values, positionals } = parsing(() => parseArgs({ args, options: AGENT_OPTION, allowPositionals: true }));
    expectArguments(positionals, []);
    const target = agentToActOn(values.agent);
    const running = await answers(target);
    const { home } = target;
    if (home === undefined) {
      const entry = findMember((await askGateway())?.members ?? [], target.given);
      const where = entry?.where ?? null;
      const lastLinked = entry?.lastLinked ?? null;
      io.json({
        running,
        name: target.given,
        machine: where?.machine ?? null,
        home: where?.home ?? null,
        lastLinked: lastLinked === null ? null : localTime(lastLinked),
      });
      return running ? 0 : 1;
    }
    const removal = readMembership(home)?.removed;
    const removed = removal === undefined ? {} : { removed: { at: localTime(removal.at), words: removal.words } };
    const here = { running, home, machine: thisMachine(), ...removed };
    // The endpoint file outlives the agent, so only an answer shows that one is there.
    io.json(running ? { ...here, ...readEndpoint(home) } : here);
    return running ? 0 : 1;
  },
};

/**
 * Whether the agent `target` names answers. Reaching an agent is never
 * refused, so it is asked for its sessions too, which an agent can refuse
 * another agent's command: a command run in the shell of another agent is told
 * so, and not that the agent is there.
 */
async function answers(target: Target): Promise<boolean> {
  const reached = await connectIfRunning(target);
  if (reached === undefined) return false;
  try {
    await onAgent(reached, async () => undefined);
    return true;
  } finally {
    await reached.close().catch(() => undefined);
  }
}

const context: Command = {
  name: "agent context",
  usage: AGENT_USAGE,
  summary: "Preview what an agent would be told, from its home's files as they are now.",
  details:
    "Prints the sections the agent's instructions are made of, in order, as a model would get them, followed by " +
    "any skipped files with reasons and any shared skills overridden by the agent home. It " +
    "reads the files and starts nothing, so it also works while an agent runs there. A running agent looks " +
    "at its files every couple of seconds and reads them again when they change, so it has the same within a " +
    `few seconds of a change. ${WHICH_AGENT} ${ITS_FILES} ${ABOUT_ANOTHER_AGENT}`,
  async run(args, io) {
    const { values, positionals } = parsing(() => parseArgs({ args, options: AGENT_OPTION, allowPositionals: true }));
    expectArguments(positionals, []);
    const target = await atHome(agentToActOn(values.agent));
    await mayActOn(target, "Looking at what another agent is told");
    const { home } = target;

    const { previewHomeContext } = await import("../../agent/index.ts");
    const { sections, leftOut, replaced, ...read } = await previewHomeContext(home);
    io.out(
      `Preview of what the agent would be told if it started now, from the files of ${home}. ` +
        `It would read ${whatItReads(read)}. A running agent reads the same within a few seconds of a change.\n`,
    );
    io.out(sections.map((section) => section.text).join("\n\n"));
    if (leftOut.length > 0) io.out(`\nLeft out:\n${leftOutLines(leftOut).join("\n")}`);
    if (replaced.length > 0) io.out(`\nShared skills overridden by agent home:\n${replaced.map(({ file, by }) => `  ${file}: overridden by ${by}`).join("\n")}`);
    return 0;
  },
};

export const agentCommands: Command[] = [init, serve, status, context];
