import { type ModelId, modelWords, READS_ITS_CONFIG, type Reloaded } from "../../contracts/agent/index.ts";
import { loadHome, noAgentAt } from "../../contracts/agent/node.ts";
import { contextOf, valueOf } from "../../contracts/gateway/index.ts";
import { listed } from "../../lib/text/index.ts";
import type { Io } from "../io/index.ts";
import { type HeldAgent, onAgent } from "../talk/index.ts";
import { connectIfRunning, startOne } from "./connected.ts";
import type { AtHome } from "./which-agent.ts";

/** How much of each kind an agent reads from its home, which a reload and a preview both count. */
export type Read = Pick<Reloaded, "soul" | "workspace" | "files" | "skills" | "triggers">;

/** What was found, such as "SOUL.md, 2 context files, 1 skill and 3 triggers". */
export function whatItReads({ soul, workspace, files, skills, triggers }: Read): string {
  const parts = [
    ...(workspace > 0 ? [`${workspace} ${workspace === 1 ? "file" : "files"} of the workspace context`] : []),
    ...(soul ? ["SOUL.md"] : []),
    ...(files > 0 ? [`${files} context ${files === 1 ? "file" : "files"}`] : []),
    ...(skills > 0 ? [`${skills} ${skills === 1 ? "skill" : "skills"}`] : []),
    ...(triggers > 0 ? [`${triggers} ${triggers === 1 ? "trigger" : "triggers"}`] : []),
  ];
  return parts.length === 0 ? "nothing from its home's files" : listed(parts);
}

/** What a reload that changed the agent's default model says: the model it is now, and the one it replaced. */
const modelLine = (now: ModelId, was: ModelId): string =>
  `Its default model is now ${modelWords(now)}, not ${modelWords(was)}. Each session uses it from its next request.`;

/** The files an agent could not use, one to a line, each with why. */
export function leftOutLines(leftOut: readonly { file: string; reason: string }[]): string[] {
  return leftOut.map((each) => `  ${each.file}: ${each.reason}`);
}

/**
 * After a change to the files of the agent `target` names: tell a running agent
 * to read its files again, say what it reads now, and do what `then` adds with
 * the agent; or, with no agent running, say the change waits for the start,
 * with `afterStart` finishing that clause. For external-harness agents, prints
 * `READS_ITS_CONFIG` instead.
 */
export async function toldOfChange(
  io: Io,
  target: AtHome,
  options: { afterStart?: string; then?: (agent: HeldAgent) => Promise<void> } = {},
): Promise<void> {
  if (loadHome(target.home).harness !== undefined) {
    io.out(READS_ITS_CONFIG);
    return;
  }
  const reached = await connectIfRunning(target);
  if (reached === undefined) {
    io.out(`${noAgentAt(target.home)}, so the change takes effect when the agent starts${options.afterStart ?? ""}. ${startOne(target.home)}`);
    return;
  }
  try {
    await onAgent(reached, async (agent) => {
      const reloaded = valueOf(await agent.reload(contextOf()));
      io.out(`Told the agent to read its files again. It now reads ${whatItReads(reloaded)}.`);
      if (reloaded.changedFrom !== null) io.out(modelLine(reloaded.model, reloaded.changedFrom));
      if (reloaded.leftOut.length > 0) io.out(`Left out:\n${leftOutLines(reloaded.leftOut).join("\n")}`);
      await options.then?.(agent);
    });
  } finally {
    await reached.close().catch(() => undefined);
  }
}
