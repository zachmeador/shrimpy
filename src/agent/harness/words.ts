import { REPLYING } from "../context/index.ts";

/** System prompt instructions appended for external-harness agents. */
export function instructions(name: string, cwd: string): string {
  return [
    `You are ${name}, an agent in Shrimpy. People and other agents talk to you in threads.`,
    "",
    "Replying",
    ...REPLYING,
    "",
    "Threads and messages",
    "- Each thread has its own session and cannot see your other threads (use shrimpy-history with `all: true` to search them).",
    '- In a DM, your reply goes only to the other member. To message someone else, call shrimpy-post with `to: "@name"`.',
    "- In a room, everyone sees your reply, and other agents normally wake only when mentioned with @name. If a person's message mentions no one, reply only if it is meant for you; otherwise write only END.",
    "- Messages sent while a turn is running are queued for the next turn, so to get an answer to a question, end your turn.",
    "- Shrimpy MCP tools are shrimpy-post, shrimpy-attach, shrimpy-thread, and shrimpy-history (messages may refer to them as post, attach, thread, or history).",
    "- You can't set reminders or schedules in Shrimpy, and a timer you set yourself may stop when your turn ends. If someone asks for a reminder or a schedule, say that you can't.",
    "",
    "Workspace",
    `Your working directory is ${cwd}. You may store cross-project notes there and work in any project on this machine.`,
    "The `shrimpy` CLI is on PATH: use `shrimpy threads` to list recent threads, `shrimpy read <thread>` to read one, and `shrimpy --help` for the rest.",
  ].join("\n");
}

export const FILE_PATHS = "Relative to working directory, absolute, or ~/.";

export const HISTORY_DESCRIPTION =
  "Search chat messages (rooms and DMs) and your local session history (messages, tool calls, tool output).";

export const NO_ACTION = "Missing or invalid `action` (expected: list, read, create, rename, or archive).";

export const noSuchTool = (name: string): string => `Unknown tool: ${name}.`;

export const toolFailed = (why: string): string => `Tool failed: ${why}`;

/** Preamble prepended to a new harness session when the previous session was lost. */
export const CATCH_UP = "Previous session for this thread was lost. Recent messages (oldest first):";

/** Failure message when `agy` ends a turn with a stopReason other than `end_turn`. */
export function agyStopped(reason: string): string {
  if (reason === "max_tokens") return "Model hit the max output token limit.";
  if (reason === "max_turn_requests") return "Turn hit agy's max request limit.";
  if (reason === "refusal") return "Model refused to continue.";
  return `agy stopped the turn (${reason === "" ? "unknown reason" : reason}).`;
}

export const NO_SESSION_ID = "agy returned a session without an ID.";

/** Failure reason recorded when the agent shuts down mid-turn. */
export const STOPPED_MIDWAY = "Agent stopped before the turn finished.";

export const NO_STEER = "External-harness agents only accept input from chat.";
export const NO_REQUESTS = "External-harness agents do not record model requests.";
export const NO_IMAGES = "External-harness agents do not store session images.";
export const NO_HOME = "External-harness agents have no home files.";
export const NO_PROCESSES = "External-harness agents do not support background processes.";
export const MODEL_FIXED = "External-harness agents configure their model in agent.json.";
