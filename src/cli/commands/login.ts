import { parseArgs } from "node:util";
import { providersFolder } from "../folder/index.ts";
import { expectArguments, parsing, UsageError } from "../usage/index.ts";
import type { Command } from "./command.ts";
import { listSignIns, signInAtTerminal, signOutAtTerminal } from "./signing-in.ts";

const login: Command = {
  name: "login",
  usage: "[<provider>]",
  summary: "Sign your Shrimpy folder in to a model provider, for every agent started there.",
  details:
    "Signs in with Pi's own flows, with a subscription or an API key. Name the provider, or leave it out to list the " +
    "folder's sign-ins and pick from the subscriptions; any other provider is picked by its ID. Away from a terminal " +
    "it only lists. It shows a link or a code and takes back what " +
    "you paste, so it works over SSH, and it never opens a browser. The sign-in is kept in providers/ in your " +
    "Shrimpy folder, which is ~/shrimpy or the folder SHRIMPY_DIR names. Every agent started there can use it, and " +
    "agents that are already running pick it up with their next request. If providers/default-model.json isn't " +
    "there, it asks which model agents start with when theirs names none. Ctrl+C stops it, and nothing is signed in.",
  async run(args, io) {
    const { positionals } = parsing(() => parseArgs({ args, allowPositionals: true }));
    const [provider, extra] = positionals;
    if (extra !== undefined) throw new UsageError(`Unexpected argument: ${extra}.`);
    if (provider === undefined && !io.terminal) return listSignIns(io, providersFolder());
    return signInAtTerminal(io, providersFolder(), provider);
  },
};

const logout: Command = {
  name: "logout",
  usage: "<provider>",
  summary: "Sign out of a model provider.",
  details: "Removes the provider from providers/auth.json in your Shrimpy folder.",
  async run(args, io) {
    const { positionals } = parsing(() => parseArgs({ args, allowPositionals: true }));
    const [provider] = expectArguments(positionals, ["<provider>"]);
    return signOutAtTerminal(io, providersFolder(), provider);
  },
};

export const loginCommands: Command[] = [login];

export const logoutCommands: Command[] = [logout];
