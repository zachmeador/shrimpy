import { existsSync } from "node:fs";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { checkAgentName, type HarnessSetting, hasJoined, type ModelId } from "../../contracts/agent/index.ts";
import { initHome, loadHome, providerPaths, readMembership } from "../../contracts/agent/node.ts";
import { type Link, readLink } from "../../contracts/gateway/index.ts";
import { asError } from "../../lib/errors/index.ts";
import { formatAddress } from "../../lib/link/index.ts";
import { allHomes, gatewayOfItsOwn, homeInFolder, homeRenamed, homeStays, lockUnlessRunning, machineFolder, providersPath, renameHome, takeJoinLock } from "../folder/index.ts";
import type { Io } from "../io/index.ts";
import { homeOfMember, invitedMember, JoinFailedError, joinAsMachine, joinHome } from "../talk/index.ts";
import { checking, expectArguments, parsing, UsageError } from "../usage/index.ts";
import { warnIfNewerThanGateway } from "../versions/index.ts";
import type { Command } from "./command.ts";
import { folderDefault } from "./folder-default.ts";
import { HARNESS_DETAILS, HARNESS_OPTIONS, HARNESS_USAGE, harnessFrom, harnessModel, harnessNext } from "./harness-flags.ts";
import { printNext, type Step } from "./next.ts";

/** How long to wait for a gateway that does not answer, in milliseconds. */
const GIVE_UP_MS = 15_000;

const join: Command = {
  name: "join",
  usage: `<link> ${HARNESS_USAGE} [--model <model>]`,
  summary:
    "With the link of an invitation, make an agent here that joins a gateway elsewhere, or make this machine one of yours.",
  details: [
    "Run this where the agent or the machine is to live, with the link that shrimpy invite printed. The link says " +
      "which it is for, and ends with the fingerprint of the gateway's key: the connection is encrypted, and " +
      "nothing is sent to a gateway whose key doesn't match it. Either way the invitation works once, for fifteen " +
      "minutes, and running this again with the same link is safe while the code is good. It says on standard " +
      "error when the gateway runs an older Shrimpy than this command, and gives up on a gateway that " +
      "does not answer within fifteen seconds.",
    "A link that names an agent, which shrimpy invite <name> printed on the gateway's machine, makes that agent's " +
      "home here: agents/<name> in your Shrimpy folder, which is ~/shrimpy or the folder SHRIMPY_DIR names. If " +
      "there is none, it is made as agent init <name> makes it, with no model; one that is there must be that " +
      "agent. This makes the agent's token, shows the gateway the name, the code and the token, and keeps the " +
      "gateway's address and the fingerprint of its key in the home, where shrimpy up finds them: the agent " +
      "connects to that gateway from then on, checking its key each time, and is talked to from the gateway's " +
      "machine. It says whether the gateway let the agent in. The invitation " +
      "works only for the name it was made for. A failure leaves a home that was just made. Running this on a " +
      "home that has joined already replaces its token on the gateway and updates the gateway's key in the " +
      "home, leaving the existing membership untouched if the join is refused.",
    "A link that names nobody, which shrimpy invite printed with no name, on the gateway's machine or on a " +
      "machine of yours that has joined, makes this machine one of yours. It makes a token, keeps it in " +
      "machine.json in your Shrimpy folder with the gateway's address and the fingerprint of its key, and shows " +
      "the gateway the code and the token. From then on the " +
      "commands that talk (run, threads, read, rooms and members) and the terminal that a bare shrimpy opens " +
      "reach that gateway as you, wherever it runs. A command about an agent's home, such as sessions or " +
      "triggers, still acts on the homes of this machine. It says whose machine this is now. A failure leaves the " +
      "token. A Shrimpy folder that has a gateway of its own is refused, since there you are the person who runs " +
      "the gateway already, and so is one that has joined already: the error names the file to delete to join " +
      "anew. Deleting that file is also how this machine leaves, and /devices revoke in the terminal ends its " +
      "token at the gateway.",
    `${HARNESS_DETAILS} Applies only to agent invitation links.`,
  ].join("\n\n"),
  run(args, io) {
    const { values, positionals } = parsing(() => parseArgs({ args, options: { ...HARNESS_OPTIONS, model: { type: "string" } }, allowPositionals: true }));
    const [text] = expectArguments(positionals, ["<link>"]);
    const harness = checking(() => harnessFrom(values));
    const flag = values.model;
    if (flag !== undefined && harness === undefined) throw new UsageError("--model requires --harness. Configure Pi models with shrimpy login.");
    const model = harness === undefined || flag === undefined ? undefined : checking(() => harnessModel(harness.kind, flag));
    return joinByLink(io, text, GIVE_UP_MS, harness === undefined ? undefined : { harness, ...(model === undefined ? {} : { model }) });
  },
};

/** External-harness configuration and optional fixed model for a joining agent. */
type OnHarness = { harness: HarnessSetting; model?: ModelId };

/**
 * Join the gateway the link names: as the agent it names, with a home made here, or, when it names nobody, as the
 * person whose machine this is. It waits `giveUpMs` for a gateway that does not answer, which a test shortens.
 */
export async function joinByLink(io: Io, text: string, giveUpMs = GIVE_UP_MS, onHarness?: OnHarness): Promise<number> {
  const link = checking(() => readLink(text));
  if (link.name === null && onHarness !== undefined) throw new UsageError("--harness requires an agent invitation link, not a device invitation link.");
  const { name } = link;
  if (name === null) return joinThisMachine(io, link, giveUpMs);
  checking(() => checkAgentName(name));
  const lock = takeJoinLock();
  try {
    return await joinAsAgent(io, text, { ...link, name }, giveUpMs, onHarness);
  } finally {
    lock.release();
  }
}

/** Make the agent the link names, with a home in the Shrimpy folder unless it has one, and join the gateway as it. */
async function joinAsAgent(io: Io, text: string, link: Link & { name: string }, giveUpMs: number, onHarness?: OnHarness): Promise<number> {
  const { name } = link;
  const where = formatAddress(link.address);
  const { home: found, exists, member } = await joining({ where, giveUpMs, join: (signal) => homeInvited(link, signal) });
  const previous = exists ? readMembership(found) : undefined;
  if (!exists || onHarness !== undefined) initHome(found, { name: exists ? loadHome(found).name : name, ...onHarness });
  const joined = await joining({
    where,
    giveUpMs,
    stays: exists ? "" : `The agent's home, ${found}, was made and stays. `,
    join: (signal) => joinHome(found, text, { signal, ...(member === undefined ? {} : { member }) }),
  });
  const home = takeName(io, joined.home, joined.member.name);
  const replacing = previous !== undefined && hasJoined(previous);

  warnIfNewerThanGateway(io, joined.gatewayVersion);
  const created = onHarness === undefined ? `Created home at ${home}.` : `Created ${onHarness.harness.kind} agent home at ${home}.`;
  io.out(
    replacing
      ? `${name} rejoined the gateway at ${where} with a new token and updated gateway key. Home: ${home}.`
      : `${name} joined the gateway at ${where}. ${exists ? `Home: ${home}.` : created}`,
  );
  const start: Step = [
    `If Shrimpy is running here, ${name} will start automatically within a few seconds. Otherwise, start Shrimpy:`,
    { run: "shrimpy up" },
    "It will connect to the gateway automatically.",
  ];
  const kind = onHarness?.harness.kind ?? loadHome(home).harness?.kind;
  if (kind !== undefined) {
    harnessNext(io, name, kind, start);
    return 0;
  }
  const steps: Step[] = [];
  if (folderDefault(providerPaths(providersPath()).defaultModel) === undefined) {
    steps.push(["Choose a model and sign in, which every agent started in this folder uses:", { run: "shrimpy login" }]);
  }
  steps.push(start);
  printNext(io, steps);
  return 0;
}

/**
 * The home in the Shrimpy folder that the invitation in `link` is for, and whether it is there yet: the one named for
 * the agent, unless the agent was renamed since its home last ran. So when the folder has homes that have joined, the
 * gateway is asked who the invitation is for, and `member` is that agent's ID when the home is its own. Nothing is
 * made or changed.
 */
async function homeInvited(link: Link & { name: string }, signal: AbortSignal): Promise<{ home: string; exists: boolean; member?: string }> {
  const named = homeInFolder(link.name);
  if (!allHomes().some((home) => readMembership(home)?.memberId !== undefined)) return named;
  const member = await invitedMember(link, link.name, signal);
  const own = member === undefined ? undefined : homeOfMember(member);
  return own === undefined || member === undefined ? named : { home: own, exists: true, member: member.id };
}

/**
 * Give the home of an agent that has just joined the name the gateway has for the agent, and return where the home is
 * now. An agent that runs there does it itself once it links again, and so does one whose home can't be renamed now,
 * at its next start.
 */
function takeName(io: Io, home: string, name: string): string {
  if (loadHome(home).name === name && basename(home) === name) return home;
  const { place, taken } = homeRenamed(home, name);
  try {
    const lock = lockUnlessRunning(home);
    if (lock === undefined) return home;
    try {
      if (taken) io.err(homeStays(name, home, place));
      return renameHome(home, name);
    } finally {
      lock.release();
    }
  } catch (error) {
    io.err(`${name}'s home couldn't be renamed: ${asError(error).message}. ${name} renames it when it next starts.`);
    return existsSync(home) ? home : place;
  }
}

/** Join the gateway the link names as the person whose machine this is, and say so. */
async function joinThisMachine(io: Io, link: Link, giveUpMs: number): Promise<number> {
  const folder = machineFolder();
  const own = gatewayOfItsOwn();
  if (own !== undefined) {
    throw new Error(
      `This Shrimpy folder has a gateway of its own, in ${own}, and on it you are the person who runs it already, so there ` +
        "is nothing to join. Run this on another machine.",
    );
  }

  const where = formatAddress(link.address);
  const joined = await joining({
    where,
    giveUpMs,
    join: (signal) => joinAsMachine(folder, link, { signal }),
  });

  warnIfNewerThanGateway(io, joined.gatewayVersion);
  io.out(`This machine is ${joined.member.name}'s now, on the gateway at ${where}.`);
  io.out("Open the terminal with: shrimpy");
  return 0;
}

/**
 * Join the gateway at `where` with `join`, giving up on one that does not answer
 * within `giveUpMs`. Only a join that was tried, a `JoinFailedError`, can be
 * made again, so its failure says so, after what `stays` says was left; a link
 * that does not fit is said as it is.
 */
async function joining<T>(options: {
  where: string;
  giveUpMs: number;
  stays?: string;
  join: (signal: AbortSignal) => Promise<T>;
}): Promise<T> {
  const gaveUp = new AbortController();
  const timer = setTimeout(() => gaveUp.abort(), options.giveUpMs);
  try {
    return await options.join(gaveUp.signal);
  } catch (error) {
    if (!(error instanceof JoinFailedError)) throw error;
    const said = gaveUp.signal.aborted ? `The gateway at ${options.where} did not answer within fifteen seconds.` : asError(error).message;
    throw new Error(`${said}\n${options.stays ?? ""}Running this again with the same link is safe while the code is good.`, { cause: error });
  } finally {
    clearTimeout(timer);
  }
}

export const joinCommands: Command[] = [join];
