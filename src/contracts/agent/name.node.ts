import { readFileSync } from "node:fs";
import { saveFile } from "../../lib/files/node.ts";
import { parseConfig } from "../../lib/json-config/index.ts";
import { formatAgentConfig } from "./agent-config.ts";
import { loadHome } from "./load.node.ts";

/**
 * Update the agent's `name` in `agent.json` atomically while preserving all
 * other fields. Validates that the home loads first; if `agent.json` is
 * invalid, leaves the file untouched and throws the load error.
 */
export function saveName(home: string, name: string): { file: string } {
  const { paths } = loadHome(home);
  // Preserve all other fields verbatim, including any invalid optional fields such as a malformed sigil.
  const { name: _named, ...rest } = parseConfig(readFileSync(paths.config, "utf8"), paths.config).rest();
  saveFile(paths.config, formatAgentConfig({ name, ...rest }));
  return { file: paths.config };
}
