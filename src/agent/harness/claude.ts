import { randomUUID } from "node:crypto";
import { type Driver, type Ended, exitedWithout, field, parsed, type Seen, start, textOf } from "./driver.ts";
import type { Drafted } from "./store.ts";

/** Stderr substring emitted by Claude Code when `--resume` targets a missing session. */
const GONE = "No conversation found";

/**
 * Claude Code driver: runs `claude -p` with line-delimited JSON stdio for each
 * turn. New sessions get a Shrimpy-generated UUID so the ID is known before the
 * turn finishes; subsequent turns resume it with `--resume`. Exposes only the
 * per-turn Shrimpy MCP server. A chat message can't run a slash command, since
 * a prompt never starts with the message itself. In `auto` mode,
 * Claude Code auto-approves safe actions and denies prompts.
 */
export const claudeDriver: Driver = {
  async run(turn, seen, signal) {
    const session = turn.session ?? randomUUID();
    const tools = JSON.stringify({ mcpServers: { shrimpy: { command: turn.tools.command, args: [...turn.tools.args] } } });
    const args = [
      "-p",
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--verbose",
      ...(turn.session === undefined ? ["--session-id", session] : ["--resume", session]),
      ...(turn.model === undefined ? [] : ["--model", turn.model]),
      ...(turn.effort === undefined ? [] : ["--effort", turn.effort === "off" ? "low" : turn.effort]),
      ...(turn.permissions === "bypass" ? ["--dangerously-skip-permissions"] : ["--permission-mode", "auto", "--permission-prompts", "none"]),
      "--strict-mcp-config",
      "--mcp-config",
      tools,
      "--append-system-prompt",
      turn.instructions,
      ...turn.folders.flatMap((folder) => ["--add-dir", folder]),
    ];
    const running = start("claude", args, turn, seen);
    const stop = (): void => void running.end();
    signal.addEventListener("abort", stop, { once: true });
    try {
      const message = { type: "user", message: { role: "user", content: [{ type: "text", text: turn.prompt }] } };
      running.input.end(`${JSON.stringify(message)}\n`);
      const reading = readStream(running.lines(), seen);
      const [ended, code] = await Promise.all([reading, running.exited]);
      await running.end();
      if (signal.aborted) return { kind: "stopped" };
      if (turn.session !== undefined && running.errors().includes(GONE)) return { kind: "gone" };
      return ended ?? { kind: "failed", reason: exitedWithout(running, code) };
    } finally {
      signal.removeEventListener("abort", stop);
      await running.end();
    }
  },
};

type Seeing = (event: Seen) => void;

/** Parse Claude Code stream-json stdout into session items and return the turn outcome, if emitted. */
async function readStream(lines: AsyncIterable<string>, seen: Seeing): Promise<Ended | undefined> {
  const answers = new Map<string, { text: string; thinking: string; tools: boolean; at: number }>();
  const calls = new Map<string, Extract<Drafted, { type: "tool" }>>();
  let ended: Ended | undefined;
  for await (const line of lines) {
    const event = parsed(line);
    if (event === undefined || (field(event, "parent_tool_use_id") ?? null) !== null) continue;
    if (event.type === "system" && event.subtype === "init") {
      const id = textOf(event.session_id);
      if (id === "") continue;
      seen({ kind: "session", id });
      seen({ kind: "prompted" });
      continue;
    }
    const message = field(event, "message");
    const content = field(message, "content");
    const blocks = Array.isArray(content) ? (content as unknown[]) : [];
    if (event.type === "assistant") {
      const id = textOf(field(message, "id"));
      const answer = answers.get(id) ?? { text: "", thinking: "", tools: false, at: Date.now() };
      for (const block of blocks) {
        const kind = field(block, "type");
        if (kind === "text") answer.text += textOf(field(block, "text"));
        else if (kind === "thinking") answer.thinking += textOf(field(block, "thinking"));
        else if (kind === "tool_use") {
          answer.tools = true;
          const call: Extract<Drafted, { type: "tool" }> = {
            type: "tool",
            at: Date.now(),
            id: textOf(field(block, "id")),
            name: textOf(field(block, "name")),
            args: textOf(field(block, "input")),
            status: "running",
            output: "",
            images: [],
            notes: [],
          };
          calls.set(call.id, call);
          seen({ kind: "item", key: `tool:${call.id}`, item: call });
        }
      }
      answers.set(id, answer);
      if (answer.text !== "" || answer.thinking !== "") {
        const how = answer.tools ? "called_tools" : "finished";
        seen({
          kind: "item",
          key: `answer:${id}`,
          item: { type: "assistant", at: answer.at, text: answer.text, thinking: answer.thinking, streaming: false, ended: { how, detail: null } },
        });
      }
    } else if (event.type === "user") {
      for (const block of blocks) {
        if (field(block, "type") !== "tool_result") continue;
        const call = calls.get(textOf(field(block, "tool_use_id")));
        if (call === undefined) continue;
        const done = { ...call, status: field(block, "is_error") === true ? ("error" as const) : ("done" as const), output: resultText(field(block, "content")) };
        calls.set(call.id, done);
        seen({ kind: "item", key: `tool:${call.id}`, item: done });
      }
    } else if (event.type === "result") {
      const usage = field(event, "usage");
      const count = (key: string): number => Number(field(usage, key) ?? 0) || 0;
      seen({
        kind: "usage",
        usage: {
          input: count("input_tokens") + count("cache_creation_input_tokens") + count("cache_read_input_tokens"),
          output: count("output_tokens"),
          cost: Number(field(event, "total_cost_usd") ?? 0) || 0,
        },
      });
      const said = textOf(field(event, "result"));
      ended = field(event, "is_error") === true ? { kind: "failed", reason: said === "" ? textOf(field(event, "subtype")) : said } : { kind: "answered", text: said };
    }
  }
  return ended;
}

/** Extract text from a Claude Code `tool_result` content field (string or content-block array). */
function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return (content as unknown[]).map((part) => (field(part, "type") === "text" ? textOf(field(part, "text")) : "")).join("\n");
}
