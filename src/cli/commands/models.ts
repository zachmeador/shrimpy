import { parseArgs } from "node:util";
import { harnessModelWords, modelWords } from "../../contracts/agent/index.ts";
import { contextOf, valueOf } from "../../contracts/gateway/index.ts";
import { onAgent } from "../talk/index.ts";
import { AGENT_OPTION, AGENT_USAGE, expectArguments, parsing } from "../usage/index.ts";
import type { Command } from "./command.ts";
import { withConnection } from "./connected.ts";
import { renderTable } from "./table.ts";
import { ABOUT_ANOTHER_AGENT, agentToActOn, WHICH_AGENT } from "./which-agent.ts";

const models: Command = {
  name: "models",
  usage: `[--json] ${AGENT_USAGE}`,
  summary: "List the models a running agent can use now, each written as agent init --model takes it.",
  details:
    "An agent can use a model when it has a key or " +
    "sign-in for its provider, or a models.json that declares its server, in its home or in providers/ in the Shrimpy " +
    "folder. So an agent with none of its own lists what a new agent in the same folder could use. --json prints the " +
    `models as data. ${WHICH_AGENT} ${ABOUT_ANOTHER_AGENT}`,
  async run(args, io) {
    const { values, positionals } = parsing(() =>
      parseArgs({ args, options: { ...AGENT_OPTION, json: { type: "boolean" } }, allowPositionals: true }),
    );
    expectArguments(positionals, []);
    return withConnection(agentToActOn(values.agent), (reached) =>
      onAgent(reached, async (agent) => {
        const harness = agent.harness.value;
        if (harness !== null && values.json !== true) {
          io.out(`Harness: ${harness.kind}. Model: ${harnessModelWords(agent.model.value)} (set under "model" in agent.json).`);
          return 0;
        }
        const usable = valueOf(await agent.models(contextOf()));
        if (values.json === true) io.json(usable);
        else if (usable.length === 0) io.out("The agent can use no model now. shrimpy login signs the Shrimpy folder in to a provider.");
        else for (const line of renderTable(["model", "name"], usable.map((model) => [modelWords(model), model.name]))) io.out(line);
        return 0;
      }),
    );
  },
};

export const modelsCommands: Command[] = [models];
