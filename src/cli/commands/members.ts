import { parseArgs } from "node:util";
import { checkAgentName } from "../../contracts/agent/index.ts";
import { contextOf, nameKey, NO_GATEWAY, NO_GROUP, valueOf } from "../../contracts/gateway/index.ts";
import { asError } from "../../lib/errors/index.ts";
import { listed } from "../../lib/text/index.ts";
import { agentsListed, homeRenamed, lockUnlessRunning, renameHome, setHomeAside } from "../folder/index.ts";
import type { Io } from "../io/index.ts";
import { askGateway, homeOfMember, memberNamed, membersNamed, onRoster, withGatewayAsMe } from "../talk/index.ts";
import { checking, expectArguments, parsing, UsageError } from "../usage/index.ts";
import type { Command } from "./command.ts";
import { renderMembers } from "./render-members.ts";

/** What an admin is, for the help of the commands that list and change them, and of the one that invites. */
export const ADMIN =
  "An admin may make rooms, add members to them, watch and control other agents' sessions and triggers, " +
  "promote, demote and remove agents, and invite agents in from elsewhere. Every person is one. The first agent to " +
  "join the gateway starts as one, and any other agent becomes one when it is promoted.";

const members: Command = {
  name: "members",
  usage: "",
  summary: "List the roster: each member's kind, whether it is an admin, an agent's group, whether a program is running as it, and where an agent last linked from.",
  details: `${ADMIN} Members are listed oldest first, each with its ID. Exits 1 if no gateway is running.`,
  async run(args, io) {
    const { positionals } = parsing(() => parseArgs({ args, options: {}, allowPositionals: true }));
    expectArguments(positionals, []);
    const view = await askGateway();
    if (view === undefined) throw new Error(NO_GATEWAY);
    for (const line of renderMembers(view.members)) io.out(line);
    return 0;
  },
};

/**
 * Make the member `name` an admin or an ordinary agent again, as whoever runs the command: the person who runs the
 * gateway, or the agent whose shell it is. Anyone else than a person or an admin is refused by the gateway, which
 * says who the admins are.
 */
async function changeRole(io: Io, name: string, admin: boolean): Promise<number> {
  await withGatewayAsMe((client) =>
    onRoster(client, async (roster) => {
      const member = memberNamed(roster.members.value, name);
      if (member.admin === admin) {
        io.out(admin ? `${member.name} is an admin already.` : `${member.name} is not an admin.`);
        return;
      }
      const asked = { member: member.id };
      valueOf(admin ? await roster.promote(asked, contextOf()) : await roster.demote(asked, contextOf()));
      io.out(admin ? `${member.name} is an admin now.` : `${member.name} is no longer an admin.`);
    }),
  );
  return 0;
}

const promote: Command = {
  name: "members promote",
  usage: "<name>",
  summary: "Make an agent an admin.",
  details:
    `${ADMIN} Anyone else who runs this is refused, with the names of the admins. It counts at once for the ` +
    "gateway and the chat server, and for an agent from the next connection to it.",
  async run(args, io) {
    const { positionals } = parsing(() => parseArgs({ args, options: {}, allowPositionals: true }));
    const [name] = expectArguments(positionals, ["<name>"]);
    return changeRole(io, name, true);
  },
};

const demote: Command = {
  name: "members demote",
  usage: "<name>",
  summary: "Make an admin agent an ordinary agent again.",
  details: `${ADMIN} Anyone else who runs this is refused. A person is an admin always, and can't be demoted.`,
  async run(args, io) {
    const { positionals } = parsing(() => parseArgs({ args, options: {}, allowPositionals: true }));
    const [name] = expectArguments(positionals, ["<name>"]);
    return changeRole(io, name, false);
  },
};

/**
 * Rename the agent `from` to `to` on the roster, as whoever runs the command. A home in the Shrimpy folder gets the
 * new name here when its agent isn't running. A running agent renames its own home, wherever it lives.
 */
async function renameAgent(io: Io, from: string, to: string): Promise<number> {
  await withGatewayAsMe((client) =>
    onRoster(client, async (roster) => {
      const member = memberNamed(roster.members.value, from);
      const home = homeOfMember(member);
      const { place, taken } = home === undefined ? { place: undefined, taken: false } : homeRenamed(home, to);
      if (taken) throw new Error(`Can't rename ${member.name} to ${to}: ${place} already exists.`);
      const lock = home === undefined ? undefined : lockUnlessRunning(home);
      try {
        const { name } = valueOf(await roster.rename({ member: member.id, name: to }, contextOf()));
        // Also when the name is the same: an earlier rename may have failed before it got to the home.
        if (home !== undefined && lock !== undefined) finishAt(home, name);
        if (name === member.name && (home === place || lock === undefined)) return io.out(`${name} already has that name.`);
        const moves = home === place ? "" : lock === undefined ? ` Its home moves to ${place} when its running turns finish.` : ` Home: ${place}.`;
        io.out(`Renamed ${member.name} to ${name}.${moves}`);
      } finally {
        lock?.release();
      }
    }),
  );
  return 0;
}

/** Rename the home of an agent the roster calls `name` now. An error says how to finish once what is in the way is gone. */
function finishAt(home: string, name: string): void {
  try {
    renameHome(home, name);
  } catch (error) {
    throw new Error(
      `The agent is ${name} on the roster now, but its home couldn't be renamed: ${asError(error).message}. ` +
        `To finish, run: shrimpy members rename ${name} ${name}`,
      { cause: error },
    );
  }
}

const rename: Command = {
  name: "members rename",
  usage: "<from> <to>",
  summary: "Rename an agent, and its home's folder in agents/.",
  details:
    "Requires admin privileges; non-admin callers are refused with the list of admins. " +
    "The agent keeps its member ID, rooms, DMs and message history. " +
    "A running agent finishes its running turns, renames its home's folder in agents/ and restarts there. " +
    "One that is stopped on another machine does so when it next starts. A home outside agents/ keeps its folder. " +
    "User names are configured in gateway settings, not with this command.",
  async run(args, io) {
    const { positionals } = parsing(() => parseArgs({ args, options: {}, allowPositionals: true }));
    const [from, to] = expectArguments(positionals, ["<from>", "<to>"]);
    checking(() => checkAgentName(to));
    return renameAgent(io, from, to);
  },
};

const group: Command = {
  name: "members group",
  usage: "<group> <agent>...",
  summary: `Put agents in a group, or in "${NO_GROUP}" to take them out of theirs.`,
  details:
    "Requires admin privileges; non-admin callers are refused with the list of admins. " +
    "An agent is in one group at most, so it leaves the one it was in. All names are validated before changing " +
    "any agent's group. With more than 12 agents, the web and terminal clients list them by group, and those in " +
    `no group under "${NO_GROUP}". A group is removed when its last agent leaves it.`,
  async run(args, io) {
    const { positionals } = parsing(() => parseArgs({ args, options: {}, allowPositionals: true }));
    const [name, ...agents] = positionals;
    if (name === undefined) throw new UsageError("Missing <group>.");
    if (agents.length === 0) throw new UsageError("Missing <agent>.");
    await withGatewayAsMe((client) =>
      onRoster(client, async (roster) => {
        const members = membersNamed(roster.members.value, agents).map((member) => member.id);
        const asked = { members, group: nameKey(name.trim()) === NO_GROUP ? null : name };
        const now = valueOf(await roster.setGroup(asked, contextOf()));
        io.out(`${now.name ?? NO_GROUP} has ${String(now.agents)} ${now.agents === 1 ? "agent" : "agents"}.`);
      }),
    );
    return 0;
  },
};

/**
 * Remove the agent `name` from the roster, as whoever runs the command, then move its home out of the Shrimpy
 * folder's `agents/` when it is there. The home is looked for first, so a folder that can't be read changes nothing.
 * An agent can't remove itself: the gateway ends the agent's links as it removes it, this command's among them,
 * before the answer arrives.
 */
async function removeAgent(io: Io, name: string): Promise<number> {
  const { member, home } = await withGatewayAsMe((client) =>
    onRoster(client, async (roster) => {
      const member = memberNamed(roster.members.value, name);
      if (member.id === roster.you.value?.id) {
        const others = roster.members.value.filter((each) => each.admin && each.id !== member.id).map((each) => each.name);
        throw new Error(`An agent can't remove itself. Ask an admin: ${listed(others, "or")}.`);
      }
      const home = homeOfMember(member);
      valueOf(await roster.remove({ member: member.id }, contextOf()));
      return { member, home };
    }),
  );
  const off = `${member.name} is off the roster, and its name is free.`;
  if (home === undefined) {
    io.out(
      `${off} Its home isn't in ${agentsListed().where}, so it is kept where it lives. To retire it there, move the ` +
        "home out of that Shrimpy folder's agents/, and the shrimpy up running there stops it.",
    );
    return 0;
  }
  let place: string;
  try {
    place = setHomeAside(home);
  } catch (error) {
    throw new Error(
      `${off} Its home at ${home} could not be moved: ${asError(error).message}. Move it out of agents/, and a ` +
        "running shrimpy up stops it.",
      { cause: error },
    );
  }
  io.out(`${off} Its home, with every file, is now ${place}, so a running shrimpy up stops it.`);
  return 0;
}

const remove: Command = {
  name: "members remove",
  usage: "<name>",
  summary: "Remove an agent: take it off the roster, and move its home in your Shrimpy folder to removed/.",
  details:
    `${ADMIN} Anyone else who runs this is refused, with the names of the admins. The agent's tokens and ` +
    "invitations stop working at once, its name is free for another agent, and its ID is never used again. It " +
    "leaves every room, and its DMs stay, with what was said in them. When " +
    "its home is in your Shrimpy folder's agents/, it is moved to removed/ there, so a running shrimpy up stops " +
    "the agent. A home that lives elsewhere is kept there, and moving it out of that folder's agents/ retires it. " +
    "Nothing is deleted. An agent can't remove itself.",
  async run(args, io) {
    const { positionals } = parsing(() => parseArgs({ args, options: {}, allowPositionals: true }));
    const [name] = expectArguments(positionals, ["<name>"]);
    return removeAgent(io, name);
  },
};

export const membersCommands: Command[] = [members, promote, demote, rename, group, remove];
