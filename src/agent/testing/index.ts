/**
 * Test support for the agent: a scripted model and a stand-in OpenAI-compatible
 * server, both without a network, the real gateway and chat server as the
 * contracts' test support starts them, an agent taking part in the network with
 * you to talk to it, a whole agent in a process of its own, a room to talk in,
 * pictures to send it, helpers to hold an agent and its sessions, stop it and
 * read its views, to write the files of its triggers and its breadcrumbs, and
 * its storage as an earlier release wrote it. Only tests and test fixtures
 * import this, and it reaches the other programs only through the contracts'
 * test support.
 */
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  type FauxResponseFactory,
  fauxText,
  fauxThinking,
  fauxToolCall,
  type Message,
  type Model,
  type Models,
  type SimpleStreamOptions,
  type Tool,
  type ToolResultMessage,
  type UserMessage,
} from "@earendil-works/pi-ai";
import { getCurrentTools } from "@earendil-works/pi-ai/utils/transcript";
import type { AgentOptions } from "../index.ts";
import { restartedPrompt } from "../inputs/index.ts";

export {
  type AgentConnection,
  attachThread,
  closeAfter,
  connectAgent,
  holdAgent,
  holdSession,
  type SessionHandle,
  type SessionView,
} from "./attach.ts";
export { leaveBreadcrumb } from "./breadcrumbs.ts";
export { type ChatServer, startChatServer } from "./chat-server.ts";
export { type ChatRequest, refuseRequests, stubChatCompletions } from "./chat-completions.ts";
export { startAgentChild } from "./child.ts";
export { SCOUT } from "./names.ts";
export { aNoisyPng, aPng, pngs } from "./pictures.ts";
export { type AgentRig, type AgentRigOptions, startAgentRig } from "./rig.ts";
export { roomWith } from "./rooms.ts";
export { shownSinceLastAnswer, type Talking, talking, type Turn } from "./talking.ts";
export { callingTools, searchesToGoOn } from "./tools.ts";
export { writeStorageOf } from "./storage.ts";
export { removeTrigger, writeTrigger } from "./triggers.ts";
export { answered, assistantItems, toolItems } from "./views.ts";

/**
 * What the scripted model does. `chat`, `fail`, `stream`, `tool`, `waking` and
 * `asking` each do one thing. Each decides only by what was written, never by
 * who wrote it, when or where. `mixed` picks one of them by what the person
 * wrote: "stream" streams a long answer, "refuse" fails, "slow command"
 * runs the slow shell call, "slow command until it finishes" runs it again each
 * time it comes back as an error, "check back in 2s" asks to be woken in 2
 * seconds (`and 5s` asks for a second wake-up), "ask maya" asks the agent maya a
 * question, and anything else is answered as `chat` answers. `gated` answers as
 * `chat` does once `releaseGate` has been called for its home, which an agent
 * rig does when its test ends, and `gatedFail` fails as `fail` does once it has.
 */
export type FauxScenario = "chat" | "fail" | "stream" | "tool" | "waking" | "asking" | "mixed" | "gated" | "gatedFail";

/** What the model answers to the messages it is sent, so far. It may take its time. */
export type Script = (
  messages: readonly Message[],
  home: string,
) => ReturnType<typeof fauxAssistantMessage> | Promise<ReturnType<typeof fauxAssistantMessage>>;

const LONG_TEXT = Array.from(
  { length: 40 },
  (_, index) => `line ${String(index + 1).padStart(2, "0")}: the quick brown fox jumps over the lazy dog`,
).join("\n");

/** Records its own pid and each attempt, so a test can tell whether it ran twice. */
const SLOW_COMMAND = [
  'echo "$$" > child.pid',
  'echo "attempt" >> runs.log',
  "echo started",
  "sleep 4",
  "echo finished >> runs.log",
].join("; ");

const LISTING_COMMAND = "printf 'listing the work directory\\n'; sleep 0.2; printf 'done\\n'";

/** The delays "check back in 2s and 5s" asks for. */
const CHECK_BACK = /\bcheck back in (\d+s(?: and \d+s)*)/i;

/** What a message says to have the model ask the agent maya a question, and the question it asks. */
const ASK_MAYA = /\bask maya\b/i;
const ASKED_OF_MAYA = "Which stanza will you take?";

/** Let the answers of a `gated` model through. */
export function releaseGate(home: string): void {
  writeFileSync(join(home, "release"), "");
}

/**
 * Wait until `releaseGate` has been called for `home`. The home going away ends
 * the wait too, so a model nobody released does not outlive its test.
 */
export async function untilReleased(home: string): Promise<void> {
  while (existsSync(home) && !existsSync(join(home, "release"))) await delay(10);
}

const SCRIPTS: Record<FauxScenario, Script> = {
  /** One long streamed answer, for interrupting the agent mid-stream. */
  stream: () => fauxAssistantMessage(LONG_TEXT),

  /** A model that refuses every request, in a way the agent does not retry. */
  fail: () => fauxAssistantMessage([], { stopReason: "error", errorMessage: "The model refused the request." }),

  /** A slow shell call, then an answer that quotes the tool result it was given. */
  tool: (messages) => {
    const result = pendingToolResult(messages);
    if (result === undefined) {
      return fauxAssistantMessage(
        [
          fauxText("Running the slow command."),
          fauxToolCall("bash", { command: SLOW_COMMAND }, { id: "call-slow" }),
        ],
        { stopReason: "toolUse" },
      );
    }
    return fauxAssistantMessage(
      `The model saw the tool result (isError=${String(result.isError)}): ${resultText(result)}`,
    );
  },

  /** `trigger({ action: "add", in, prompt })` once for each delay the message names, then an answer that says so. */
  waking: (messages) => {
    if (pendingToolResult(messages) !== undefined) return fauxAssistantMessage("Wake-ups set.");
    const delays = (CHECK_BACK.exec(writtenLast(messages))?.[1] ?? "").split(" and ");
    const calls = delays.map((delay, index) =>
      fauxToolCall("trigger", { action: "add", in: delay, prompt: `look again (${delay})` }, { id: `call-${String(index)}` }),
    );
    return fauxAssistantMessage([fauxText("Scheduling one-time triggers."), ...calls], { stopReason: "toolUse" });
  },

  /** `post` to `@maya`, then an answer that says so. */
  asking: (messages) => {
    if (pendingToolResult(messages) !== undefined) return fauxAssistantMessage("I asked maya.");
    return fauxAssistantMessage(
      [fauxText("Asking maya."), fauxToolCall("post", { to: "@maya", text: ASKED_OF_MAYA }, { id: "call-ask" })],
      { stopReason: "toolUse" },
    );
  },

  /** Thinking, a short shell call when asked about files, and a markdown answer that repeats the latest message. */
  chat: (messages) => {
    const result = pendingToolResult(messages);
    const user = latestUserText(messages);
    if (result === undefined && /\bfiles?\b/i.test(writtenLast(messages))) {
      return fauxAssistantMessage(
        [
          fauxThinking("The user wants a listing, so I will run a short shell command."),
          fauxText("Let me look at the work directory."),
          fauxToolCall("bash", { command: LISTING_COMMAND }, { id: `call-${messages.length}` }),
        ],
        { stopReason: "toolUse" },
      );
    }
    const lead = result === undefined ? `You said: ${user.trim()}` : "The command finished.";
    return fauxAssistantMessage([
      fauxThinking("Composing a short reply."),
      fauxText(`${lead}\n\n- first point\n- second point\n\nThat is all for this turn.`),
    ]);
  },

  mixed: (messages, home) => {
    const user = writtenLast(messages);
    if (/\bstream\b/i.test(user)) return SCRIPTS.stream(messages, home);
    if (/\brefuse\b/i.test(user)) return SCRIPTS.fail(messages, home);
    if (/\bslow command until it finishes\b/i.test(user)) return slowCommandUntilItFinishes(messages);
    if (/\bslow command\b/i.test(user)) return SCRIPTS.tool(messages, home);
    if (CHECK_BACK.test(user)) return SCRIPTS.waking(messages, home);
    if (ASK_MAYA.test(user)) return SCRIPTS.asking(messages, home);
    return SCRIPTS.chat(messages, home);
  },

  gated: async (messages, home) => {
    await untilReleased(home);
    return SCRIPTS.chat(messages, home);
  },

  gatedFail: async (messages, home) => {
    await untilReleased(home);
    return SCRIPTS.fail(messages, home);
  },
};

/** The slow shell call, and again each time it comes back as an error, then an answer that quotes the one that finished. */
function slowCommandUntilItFinishes(messages: readonly Message[]) {
  const result = pendingToolResult(messages);
  if (result !== undefined && !result.isError) return fauxAssistantMessage(`The slow command finished: ${resultText(result)}`);
  const call = fauxToolCall("bash", { command: SLOW_COMMAND }, { id: `call-slow-${String(messages.length)}` });
  return fauxAssistantMessage([fauxText("Running the slow command."), call], { stopReason: "toolUse" });
}

/** What the faux model actually received from Pi for one provider call. */
export interface ObservedProviderRequest {
  readonly messages: readonly Message[];
  readonly tools: readonly Tool[];
  readonly model: Model<string>;
  readonly options: SimpleStreamOptions | undefined;
}

/**
 * A model runtime whose only model follows `scenario`, or `script` when given.
 * Each request is logged to `home/requests.jsonl`.
 */
export function fauxModels(options: {
  home: string;
  scenario?: FauxScenario;
  script?: Script;
  tokensPerSecond?: number;
  /** How many characters a streamed piece holds. Long answers need big pieces to arrive in a reasonable time. */
  tokenSize?: { min: number; max: number };
  /** Override the faux model's context window (tokens), e.g. to trigger compaction in a test. */
  contextWindow?: number;
  /** Whether the faux model can reason. It can't unless the test says so. */
  reasoning?: boolean;
  /** Called with the exact provider request Pi passed into `streamSimple`. */
  onRequest?: (request: ObservedProviderRequest) => void;
}): { models: Models; model: AgentOptions["model"] } {
  const script = options.script ?? SCRIPTS[options.scenario ?? "chat"];
  const faux = fauxProvider({
    tokensPerSecond: options.tokensPerSecond ?? 400,
    tokenSize: options.tokenSize ?? { min: 1, max: 2 },
    ...(options.contextWindow === undefined && options.reasoning === undefined
      ? {}
      : { models: [{ id: "faux-1", contextWindow: options.contextWindow, reasoning: options.reasoning }] }),
  });
  mkdirSync(options.home, { recursive: true });
  const respond: FauxResponseFactory = (request, streamOptions, _state, model) => {
    faux.appendResponses([respond]);
    options.onRequest?.({
      messages: structuredClone(request.messages),
      tools: structuredClone(getCurrentTools(request.messages)),
      model,
      options: streamOptions,
    });
    const digest = createHash("sha1").update(JSON.stringify(request.messages)).digest("hex");
    appendFileSync(
      join(options.home, "requests.jsonl"),
      `${JSON.stringify({ pid: process.pid, roles: request.messages.map((m) => m.role), digest, messages: request.messages })}\n`,
    );
    return script(request.messages, options.home);
  };
  faux.setResponses([respond]);
  const models = createModels();
  models.setProvider(faux.provider);
  const model = faux.getModel();
  return { models, model: { provider: model.provider, modelId: model.id } };
}

/**
 * The requests `fauxModels` logged for `home`, oldest first. The digest
 * identifies the messages sent. An agent in another process may be writing the
 * file as it is read: a line with no newline yet is left for the next read.
 */
export function loggedRequests(home: string): { pid: number; digest: string; messages: Message[] }[] {
  return readFileSync(join(home, "requests.jsonl"), "utf8")
    .split("\n")
    .slice(0, -1)
    .map((line) => JSON.parse(line) as { pid: number; digest: string; messages: Message[] });
}

/** The text of the latest user message, as the model is given it: what was written, with who, when and where before it. */
export function latestUserText(messages: readonly Message[]): string {
  const latest = messages.findLast((message): message is UserMessage => message.role === "user" && !isRestartMessage(message));
  return latest === undefined ? "" : userText(latest);
}

function userText(message: UserMessage): string {
  return typeof message.content === "string" ? message.content : message.content.map((block) => (block.type === "text" ? block.text : "")).join("");
}

export const isRestartMessage = (message: Message): boolean => message.role === "user" && userText(message) === restartedPrompt(message.timestamp);

/**
 * What was written, without who wrote it, when or where: the last line of the
 * latest user message, since the agent puts those facts before what was
 * written. A scripted model decides by this, so no name, time or place changes
 * what it does.
 */
export function writtenLast(messages: readonly Message[]): string {
  return latestUserText(messages).trimEnd().split("\n").at(-1) ?? "";
}

/** The newest tool result after the latest user message, if any. */
function pendingToolResult(messages: readonly Message[]): ToolResultMessage | undefined {
  for (const message of messages.toReversed()) {
    if (isRestartMessage(message)) continue;
    if (message.role === "user") return undefined;
    if (message.role === "toolResult") return message;
  }
  return undefined;
}

function resultText(result: ToolResultMessage): string {
  return result.content.map((block) => (block.type === "text" ? block.text : "[image]")).join("");
}
