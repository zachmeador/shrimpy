import type { AnswerEnding, Effort } from "../../contracts/agent/index.ts";
import { asError } from "../../lib/errors/index.ts";
import { untilAborted } from "../../lib/listeners/index.ts";
import { type Driver, exitedWithout, field, parsed, type Running, type Seen, start, textOf } from "./driver.ts";
import type { Drafted } from "./store.ts";
import { TOOL_NAMES } from "./tools.ts";
import * as words from "./words.ts";

/** Error substring returned by `agy` when `session/resume` targets a missing session. */
const GONE = "Failed to read session";

/** Maps Shrimpy effort levels to `agy` `thought_level` values, which go from `low` to `xhigh`. */
const THOUGHT: Record<Effort, string> = { off: "low", low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "xhigh" };

/** Grace period after `session/cancel` before killing `agy`. */
const CANCEL_MS = 3_000;

/** Wait time for `agy` to exit after closing stdout before force-ending its process group. */
const EXIT_MS = 3_000;

/**
 * Antigravity driver: runs `agy acp` per turn over JSON-RPC stdio, registering
 * the per-turn Shrimpy MCP server on each session. Appends Shrimpy's
 * instructions to the system prompt and resumes existing sessions via
 * `session/resume`. In `auto` mode, enables agy's auto mode and auto-approves
 * permission requests only for Shrimpy's own MCP tools (denying all others
 * because no interactive user is present).
 */
export const agyDriver: Driver = {
  async run(turn, seen, signal) {
    const args = [
      "acp",
      ...(turn.permissions === "bypass" ? ["--dangerously-skip-permissions"] : []),
      ...turn.folders.flatMap((folder) => ["--add-dir", folder]),
    ];
    const running = start("agy", args, turn, seen);
    const items = sessionItems(seen);
    let prompting = false;
    let given = false;
    const taken = (): void => {
      if (!prompting || given) return;
      given = true;
      seen({ kind: "prompted" });
    };
    const acp = talk(running, {
      update: (update) => {
        if (ANSWERING.includes(textOf(field(update, "sessionUpdate")))) taken();
        items.update(update);
      },
      allow: (call) => {
        taken();
        return turn.permissions === "bypass" || isShrimpys(call);
      },
    });
    let session: string | undefined;
    let ending: NodeJS.Timeout | undefined;
    const stopped = (): boolean => signal.aborted;
    const cancel = (): void => {
      if (session === undefined) {
        void running.end();
        return;
      }
      acp.notify("session/cancel", { sessionId: session });
      ending = setTimeout(() => void running.end(), CANCEL_MS);
    };
    signal.addEventListener("abort", cancel, { once: true });
    try {
      await acp.call("initialize", { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } });
      const opening = {
        cwd: turn.cwd,
        mcpServers: [{ name: "shrimpy", command: turn.tools.command, args: [...turn.tools.args], env: [] }],
        _meta: { antigravity: { systemPrompt: { append: turn.instructions } } },
      };
      if (turn.session === undefined) {
        const made = textOf(field(await acp.call("session/new", opening), "sessionId"));
        if (made === "") return { kind: "failed", reason: words.NO_SESSION_ID };
        session = made;
      } else {
        try {
          await acp.call("session/resume", { ...opening, sessionId: turn.session });
        } catch (error) {
          if (asError(error).message.includes(GONE)) return { kind: "gone" };
          throw error;
        }
        session = turn.session;
      }
      seen({ kind: "session", id: session });
      if (stopped()) return { kind: "stopped" };
      if (turn.permissions === "auto") await acp.call("session/set_mode", { sessionId: session, modeId: "auto" });
      if (turn.model !== undefined) await acp.call("session/set_model", { sessionId: session, modelId: turn.model });
      if (turn.effort !== undefined) {
        await acp.call("session/set_config_option", { sessionId: session, configId: "thought_level", value: THOUGHT[turn.effort] });
      }
      if (stopped()) return { kind: "stopped" };
      prompting = true;
      const result = await acp.call("session/prompt", { sessionId: session, prompt: [{ type: "text", text: turn.prompt }] });
      taken();
      const usage = field(result, "usage");
      const count = (key: string): number => Number(field(usage, key) ?? 0) || 0;
      seen({ kind: "usage", usage: { input: count("inputTokens") + count("cachedReadTokens") + count("cachedWriteTokens"), output: count("outputTokens"), cost: 0 } });
      const reason = textOf(field(result, "stopReason"));
      if (stopped() || reason === "cancelled") {
        items.end("interrupted");
        return { kind: "stopped" };
      }
      if (reason === "end_turn") {
        items.end("finished");
        return { kind: "answered", text: items.answer() };
      }
      items.end(reason === "max_tokens" ? "too_long" : "other", reason);
      return { kind: "failed", reason: words.agyStopped(reason) };
    } catch (error) {
      if (stopped()) return { kind: "stopped" };
      return { kind: "failed", reason: asError(error).message };
    } finally {
      signal.removeEventListener("abort", cancel);
      clearTimeout(ending);
      acp.close();
      await running.end();
    }
  },
};

/** ACP session update types that only arrive after `agy` begins processing the prompt. */
const ANSWERING = ["agent_message_chunk", "agent_thought_chunk", "tool_call", "tool_call_update"];

/** Return true only when an `agy` permission request invokes one of Shrimpy's MCP tools. */
function isShrimpys(call: unknown): boolean {
  const input = field(call, "rawInput");
  return field(call, "name") === "call_mcp_tool" && field(input, "ServerName") === "shrimpy" && TOOL_NAMES.includes(textOf(field(input, "ToolName")));
}

type Answer = Extract<Drafted, { type: "assistant" }>;
type Call = Extract<Drafted, { type: "tool" }>;

/**
 * Accumulate ACP `session/update` events into session items: assistant
 * responses (keyed by `messageId`, or partitioned between tool calls when no ID
 * is present) and tool calls. The final reply is the assistant text emitted
 * after the last tool call.
 */
function sessionItems(seen: (event: Seen) => void) {
  const answers = new Map<string, Answer>();
  const calls = new Map<string, Call>();
  let part = 0;
  let last: string | undefined;
  const close = (key: string, how: AnswerEnding, detail: string | null = null): void => {
    const answer = answers.get(key);
    if (answer === undefined || !answer.streaming) return;
    const done = { ...answer, streaming: false, ended: { how, detail } };
    answers.set(key, done);
    seen({ kind: "item", key, item: done });
  };
  const closeAll = (how: AnswerEnding, detail?: string): void => {
    for (const key of answers.keys()) close(key, how, detail);
  };
  return {
    update: (update: unknown): void => {
      const kind = field(update, "sessionUpdate");
      if (kind === "agent_message_chunk" || kind === "agent_thought_chunk") {
        const key = `answer:${textOf(field(update, "messageId")) || String(part)}`;
        for (const other of answers.keys()) if (other !== key) close(other, "finished");
        const was = answers.get(key) ?? { type: "assistant" as const, at: Date.now(), text: "", thinking: "", streaming: true, ended: null };
        const chunk = textOf(field(field(update, "content"), "text"));
        const now = kind === "agent_message_chunk" ? { ...was, text: was.text + chunk } : { ...was, thinking: was.thinking + chunk };
        answers.set(key, now);
        last = key;
        seen({ kind: "item", key, item: now });
        return;
      }
      if (kind !== "tool_call" && kind !== "tool_call_update") return;
      const id = textOf(field(update, "toolCallId"));
      const input = field(update, "rawInput");
      const known = calls.get(id);
      if (known === undefined) {
        closeAll("called_tools");
        part += 1;
        last = undefined;
      }
      const was = known ?? {
        type: "tool" as const,
        at: Date.now(),
        id,
        name: field(update, "name") === "call_mcp_tool" ? textOf(field(input, "ToolName")) : textOf(field(update, "name")) || textOf(field(update, "title")),
        args: textOf(input ?? field(update, "args")),
        status: "running" as const,
        output: "",
        images: [],
        notes: [],
      };
      const status = field(update, "status");
      const output = textOf(field(update, "rawOutput")) || contentText(field(update, "content"));
      const now = {
        ...was,
        status: status === "completed" ? ("done" as const) : status === "failed" ? ("error" as const) : was.status,
        output: output === "" ? was.output : output,
      };
      calls.set(id, now);
      seen({ kind: "item", key: `tool:${id}`, item: now });
    },
    /** Mark all streaming assistant items as finished with the given ending. */
    end: closeAll,
    /** Return assistant text emitted after the last tool call. */
    answer: (): string => (last === undefined ? "" : (answers.get(last)?.text ?? "")),
  };
}

function contentText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return (content as unknown[]).map((part) => textOf(field(field(part, "content"), "text"))).join("\n");
}

interface Talking {
  call(method: string, params: unknown): Promise<unknown>;
  notify(method: string, params: unknown): void;
  close(): void;
}

/**
 * Line-delimited JSON-RPC client for `agy acp` over stdin/stdout. Handles
 * request/response calls, `session/update` notifications, and
 * `session/request_permission` callbacks; rejects all other server-initiated
 * requests as unsupported because Shrimpy provides no client fs/terminal capabilities.
 */
function talk(running: Running, on: { update(update: unknown): void; allow(call: unknown): boolean }): Talking {
  const waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  let next = 1;
  const send = (message: object, failed: (error: Error) => void = () => undefined): void => {
    running.input.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`, (error) => {
      if (error !== null && error !== undefined) failed(error);
    });
  };
  const answer = (id: unknown, params: unknown, method: unknown): void => {
    if (method !== "session/request_permission") {
      send({ id, error: { code: -32601, message: `Method not supported: ${textOf(method)}` } });
      return;
    }
    const options = field(params, "options");
    const choices = Array.isArray(options) ? (options as unknown[]) : [];
    const wanted = on.allow(field(params, "toolCall")) ? "allow_once" : "reject_once";
    const chosen = choices.find((option) => field(option, "kind") === wanted) ?? choices.find((option) => textOf(field(option, "kind")).startsWith(wanted.split("_")[0] ?? ""));
    send({ id, result: { outcome: chosen === undefined ? { outcome: "cancelled" } : { outcome: "selected", optionId: field(chosen, "optionId") } } });
  };
  void (async () => {
    try {
      for await (const line of running.lines()) {
        const message = parsed(line);
        if (message === undefined) continue;
        if (message.method !== undefined && message.id !== undefined) answer(message.id, message.params, message.method);
        else if (message.method === "session/update") on.update(field(message.params, "update"));
        else if (typeof message.id === "number") {
          const caller = waiting.get(message.id);
          waiting.delete(message.id);
          if (message.error === undefined) caller?.resolve(message.result);
          else caller?.reject(new Error(textOf(field(message.error, "message")) || textOf(message.error)));
        }
      }
    } finally {
      running.input.end();
      await Promise.race([running.exited, untilAborted(AbortSignal.timeout(EXIT_MS))]);
      await running.end();
      const code = await running.exited;
      const ended = new Error(exitedWithout(running, code));
      for (const caller of waiting.values()) caller.reject(ended);
      waiting.clear();
    }
  })().catch(() => undefined);
  return {
    call(method, params) {
      const id = next++;
      return new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject });
        send({ id, method, params }, (error) => {
          waiting.delete(id);
          reject(error);
        });
      });
    },
    notify(method, params) {
      send({ method, params });
    },
    close() {
      running.input.end();
    },
  };
}
