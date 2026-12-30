import { rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import type { Thread } from "../../contracts/chat/index.ts";
import { asError } from "../../lib/errors/index.ts";
import { newId } from "../../lib/ids/index.ts";
import { socketPathFor } from "../../lib/runtime/node.ts";
import { snippetAround } from "../../lib/text/index.ts";
import { SHRIMPY_VERSION } from "../../lib/version/index.ts";
import * as chatTools from "../chat-tools/index.ts";
import { type ChatToolsOptions, THIS_THREAD, type ToolCall, type ToolOutcome } from "../chat-tools/index.ts";
import { HISTORY_ALL, HISTORY_IN, HISTORY_QUERY, HISTORY_SEARCH_BEFORE, type OlderEntries, searchHistory, type SessionHitSummary, type SessionQuery } from "../history/index.ts";
import type { HarnessStore } from "./store.ts";
import * as words from "./words.ts";

/** Path to the stdio bridge script that harnesses spawn as their MCP server. */
const PIPE = fileURLToPath(new URL("./pipe.ts", import.meta.url));

/** Per-turn context for MCP tool calls: thread identity, working directory, and collected reply attachments. */
export interface TurnTools {
  readonly threadId: string;
  readonly channelId: string;
  readonly turn: string;
  /** Harness working directory used to resolve relative file paths. */
  readonly cwd: string;
  readonly forReply: string[];
  readonly signal: AbortSignal;
}

/** Local Unix-socket MCP server exposing Shrimpy tools to harness turns via per-turn tokens. */
export interface ToolsServer {
  /** Allocate a per-turn token and return the stdio bridge command and args for the harness. */
  open(turn: TurnTools): { command: string; args: string[]; close(): void };
  close(): Promise<void>;
}

const string = (description: string) => ({ type: "string", description });
const TOOLS = [
  {
    name: "shrimpy-post",
    description: chatTools.POST_DESCRIPTION,
    inputSchema: {
      type: "object",
      properties: {
        text: string(chatTools.POST_TEXT),
        to: string(chatTools.POST_TO),
        quiet: { type: "boolean", description: chatTools.POST_QUIET },
        attach: { type: "array", items: string(words.FILE_PATHS), description: chatTools.POST_ATTACH },
      },
      required: ["text"],
    },
  },
  {
    name: "shrimpy-attach",
    description: chatTools.ATTACH_DESCRIPTION,
    inputSchema: { type: "object", properties: { paths: { type: "array", items: string(words.FILE_PATHS) } }, required: ["paths"] },
  },
  {
    name: "shrimpy-thread",
    description: chatTools.THREAD_DESCRIPTION,
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: [...chatTools.THREAD_ACTIONS], description: chatTools.THREAD_ACTION },
        to: string(chatTools.THREAD_TO),
        thread: string(chatTools.THREAD_THREAD),
        name: string(chatTools.THREAD_NAME),
        archived: { type: "boolean", description: chatTools.THREAD_ARCHIVED },
        limit: { type: "integer", minimum: 1, maximum: chatTools.MAX_READ_LIMIT, description: chatTools.readLimit(chatTools.DEFAULT_READ_LIMIT, chatTools.MAX_READ_LIMIT) },
        before: { type: "integer", minimum: 0, description: chatTools.THREAD_BEFORE },
      },
      required: ["action"],
    },
  },
  {
    name: "shrimpy-history",
    description: words.HISTORY_DESCRIPTION,
    inputSchema: {
      type: "object",
      properties: { query: string(HISTORY_QUERY), in: string(HISTORY_IN), all: { type: "boolean", description: HISTORY_ALL }, before: string(HISTORY_SEARCH_BEFORE), limit: { type: "integer", minimum: 1, maximum: 50 } },
      required: ["query"],
    },
  },
];

/** MCP tool names exposed to external harnesses. */
export const TOOL_NAMES: readonly string[] = TOOLS.map((tool) => tool.name);

type Args = Record<string, unknown>;
const str = (args: Args, key: string): string | undefined => (typeof args[key] === "string" ? args[key] : undefined);
const bool = (args: Args, key: string): boolean | undefined => (typeof args[key] === "boolean" ? args[key] : undefined);
const int = (args: Args, key: string): number | undefined => (typeof args[key] === "number" && Number.isInteger(args[key]) ? args[key] : undefined);
const strs = (args: Args, key: string): string[] | undefined => {
  const value = args[key];
  return Array.isArray(value) ? value.filter((each): each is string => typeof each === "string") : undefined;
};

export async function serveTools(options: {
  home: string;
  /** Chat tool options without `home` (each turn supplies its own `cwd`). */
  chat: Omit<ChatToolsOptions, "home">;
  store: HarnessStore;
  onError(error: Error): void;
}): Promise<ToolsServer> {
  const { store } = options;
  const path = socketPathFor(options.home, "tools");
  const turns = new Map<string, { turn: TurnTools; links: Set<Socket>; calls: number }>();
  const links = new Set<Socket>();

  const run = async (turn: TurnTools, number: number, name: string, args: Args): Promise<ToolOutcome> => {
    const chat: ChatToolsOptions = { ...options.chat, home: turn.cwd };
    const memos = new Map<string, Thread>();
    const call: ToolCall = {
      current: { threadId: turn.threadId, channelId: turn.channelId },
      requestId: (kind, part) => `${kind}-${store.recordsId}-${turn.turn}-${String(number)}${part === undefined ? "" : `-${String(part)}`}`,
      async once(memo, make) {
        const made = memos.get(memo) ?? (await make());
        memos.set(memo, made);
        return made;
      },
      aborted: turn.signal,
    };
    switch (name) {
      case "shrimpy-post": {
        const outcome = await chatTools.post(chat, call, { text: str(args, "text") ?? "", to: str(args, "to"), quiet: bool(args, "quiet"), attach: strs(args, "attach") });
        if (outcome.kind === "answer" && outcome.watch !== undefined) store.openWatch({ id: newId("watch"), ...outcome.watch });
        return outcome;
      }
      case "shrimpy-attach": {
        const outcome = await chatTools.attach(chat, call, strs(args, "paths") ?? []);
        if (outcome.kind === "answer") turn.forReply.push(...(outcome.forReply ?? []));
        return outcome;
      }
      case "shrimpy-thread": {
        const action = chatTools.THREAD_ACTIONS.find((each) => each === str(args, "action"));
        if (action === undefined) return { kind: "failure", text: words.NO_ACTION };
        const threadArgs = { action, to: str(args, "to"), thread: str(args, "thread"), name: str(args, "name"), archived: bool(args, "archived"), limit: int(args, "limit"), before: int(args, "before") };
        return chatTools.thread(chat, call, threadArgs, async (threadId) => {
          for (const watch of store.watches()) if (watch.toThread === threadId) store.dropWatch(watch.id);
        });
      }
      case "shrimpy-history": {
        const searched = await searchHistory(chat, call.current, { query: str(args, "query"), in: str(args, "in"), all: bool(args, "all"), before: str(args, "before"), limit: int(args, "limit") }, turn.signal, async (query) =>
          sessionHits(store, query),
        );
        return "problem" in searched ? { kind: "failure", text: searched.problem } : { kind: "answer", text: searched.text };
      }
      default:
        return { kind: "failure", text: words.noSuchTool(name) };
    }
  };

  const serve = (link: Socket): void => {
    links.add(link);
    link.on("close", () => links.delete(link));
    link.on("error", () => link.destroy());
    const send = (message: object): void => {
      if (!link.destroyed) link.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    };
    let open: { turn: TurnTools; links: Set<Socket>; calls: number } | undefined;
    createInterface({ input: link, crlfDelay: Infinity }).on("line", (line) => {
      if (open === undefined) {
        open = turns.get(line.trim());
        if (open === undefined) link.destroy();
        else {
          const { links: ofTurn } = open;
          ofTurn.add(link);
          link.on("close", () => ofTurn.delete(link));
        }
        return;
      }
      let message: { id?: unknown; method?: unknown; params?: unknown };
      try {
        message = JSON.parse(line) as typeof message;
      } catch {
        send({ id: null, error: { code: -32700, message: "Parse error" } });
        return;
      }
      const { id, method } = message;
      if (id === undefined || id === null) return;
      const params = (typeof message.params === "object" && message.params !== null ? message.params : {}) as Args;
      if (method === "initialize") {
        const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "2025-06-18";
        send({ id, result: { protocolVersion: asked, capabilities: { tools: {} }, serverInfo: { name: "shrimpy", version: SHRIMPY_VERSION } } });
      } else if (method === "tools/list") {
        send({ id, result: { tools: TOOLS } });
      } else if (method === "ping") {
        send({ id, result: {} });
      } else if (method === "tools/call") {
        const name = typeof params.name === "string" ? params.name : "";
        const args = (typeof params.arguments === "object" && params.arguments !== null ? params.arguments : {}) as Args;
        open.calls += 1;
        run(open.turn, open.calls, name, args).then(
          (outcome) => send({ id, result: { content: [{ type: "text", text: outcome.text }], isError: outcome.kind === "failure" } }),
          (error: unknown) => {
            options.onError(asError(error));
            send({ id, result: { content: [{ type: "text", text: words.toolFailed(asError(error).message) }], isError: true } });
          },
        );
      } else {
        send({ id, error: { code: -32601, message: `Method not found: ${String(method)}` } });
      }
    });
  };

  rmSync(path, { force: true });
  const server: Server = createServer(serve);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(path, () => {
      server.off("error", reject);
      resolve();
    });
  });

  return {
    open(turn) {
      const token = newId("tools");
      const ofTurn = new Set<Socket>();
      turns.set(token, { turn, links: ofTurn, calls: 0 });
      return {
        command: process.execPath,
        args: [PIPE, path, token],
        close() {
          turns.delete(token);
          for (const link of ofTurn) link.destroy();
        },
      };
    },
    async close() {
      for (const link of links) link.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(path, { force: true });
    },
  };
}

/** Search local session items and format them as `SessionHitSummary` results, with where to go on from when there are older ones. */
function sessionHits(
  store: HarnessStore,
  { scope, currentThreadId: current, terms, before, limit }: SessionQuery,
): { hits: SessionHitSummary[]; older: OlderEntries | undefined } {
  const place = scope.kind === "thread" ? { threadId: scope.threadId } : scope.kind === "channel" ? { channelId: scope.channelId } : {};
  const found = store.findItems(terms, { ...place, ...(before === undefined ? {} : { before }) }, limit + 1);
  const hits = found.slice(0, limit).map(({ threadId: thread, item }): SessionHitSummary => {
    const said = item.type === "user" || item.type === "assistant" ? item.text : item.type === "tool" ? `${item.args} ${item.output}` : "";
    return {
      threadId: thread,
      label: thread === current ? THIS_THREAD : thread,
      entryId: item.entry ?? 0,
      from: 0,
      at: item.at ?? undefined,
      kind: item.type === "tool" ? `tool ${item.name}` : item.type,
      preCompaction: false,
      snippet: snippetAround(said, terms),
    };
  });
  const last = found.length > limit ? hits.at(-1) : undefined;
  return { hits, older: last === undefined ? undefined : { kind: "matches", threadId: last.threadId, entryId: last.entryId } };
}
