import { oneLine } from "../../lib/plain/index.ts";

/*
 * Startup hints shown when the gateway, chat server, or an agent is offline.
 */

const START_EVERYTHING = "shrimpy up";

const startWith = (what: "one" | "it", command: string): string =>
  `Start ${what} with ${command} or ${START_EVERYTHING}.`;

export const GATEWAY_NOT_RUNNING = "Gateway is not running.";

export const NO_GATEWAY = `${GATEWAY_NOT_RUNNING} Start it with ${START_EVERYTHING}.`;

export const NO_CHAT_SERVER = `Chat server is offline. ${startWith("one", "shrimpy chat serve <data-dir>")}`;

export const NO_AGENT_YET = `No agents yet. ${startWith("one", "shrimpy agent serve <agent>")}`;

export function howToStartAgent(name: string, home?: { found: boolean; where: string }): string {
  return home?.found === false
    ? `No home in ${oneLine(home.where)}; start it on its host machine.`
    : startWith("it", `shrimpy agent serve ${oneLine(name)}`);
}
