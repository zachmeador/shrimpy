import { CAN_END_TURN } from "../inputs/index.ts";

const seconds = (ms: number): number => ms / 1000;
const minutes = (ms: number): number => ms / 60_000;

export const bashDescription = (shell: "bash" | "sh", syncWaitMs: number, checkinMs: number): string =>
  `Run ${shell === "bash" ? "a bash" : "an sh"} command from your home. By default waits up to ${seconds(syncWaitMs)} seconds and returns combined stdout and stderr; ` +
  `if still running after ${seconds(syncWaitMs)} seconds it moves to the background and returns its process ID so you can end your turn. ` +
  `The exit code is the last command's, so use && ${shell === "bash" ? "or set -o pipefail " : ""}when a failure matters. ` +
  "Pass background: true for long-running commands (downloads, builds, coding agents) to start immediately in the background. " +
  "Only a command started with background: true takes input through process; any other gets none, so a command that reads input ends at once. " +
  `Background commands wake this thread when they exit (and once after ${minutes(checkinMs)} minutes if still running).`;

export const BASH_COMMAND = "Shell command to execute in your home.";
export const BASH_BACKGROUND = "Run immediately in the background and wake this thread when it exits. Only these commands take input through process.";

export const EMPTY_COMMAND = "Command is empty.";
export const movedToBackground = (syncWaitMs: number, id: string): string =>
  `Command is still running after ${seconds(syncWaitMs)}s and moved to the background as ${id}.`;
export const startedInBackground = (id: string): string => `Started in the background as ${id}.`;
export const fullLog = (path: string): string => `Full log: ${path}`;
export const OUTPUT_SO_FAR = "Output so far:";
export const whileInBackground = (id: string): string =>
  `Use process({ action: "read", id: "${id}" }) to check output or process({ action: "kill", id: "${id}" }) to stop it. This thread will wake when it exits. ${CAN_END_TURN}`;
export const fullOutput = (path: string): string => `Full output: ${path}`;
export const exitedWith = (code: number): string => `Command exited with code ${code}`;

export const PROCESS_DESCRIPTION =
  "Inspect or control background bash commands: list running commands, read recent output, send input to one started with background: true (eof: true closes its input), or kill a running command.";

export const PROCESS_ACTION = "What to do: list running commands, read output tail, write to stdin, or kill a running command.";
export const PROCESS_ID = "Process ID (proc_...), required for read, input, and kill.";
export const processLines = (byDefault: number): string => `How many recent lines to read (default ${byDefault}).`;
export const PROCESS_TEXT = "Text to write to stdin (for action: input). Include a trailing newline when submitting a line.";
export const PROCESS_EOF = "For action: input, close stdin after writing text, so a command reading until the end of its input can finish.";

export const NOTHING_RUNNING = "No background commands are running.";
export const runningRow = (id: string, age: string, threadId: string, command: string): string => `${id} · ${age} · thread ${threadId} · ${command}`;
export const ID_TO_READ = "Give id (proc_...) to read a process's output.";
export const noProcess = (id: string): string => `No process found with ID ${id}.`;
export const NO_OUTPUT_YET = "(no output yet)";
export const RECENT_TAIL = "\n(showing recent output tail)";
export const ID_TO_WRITE = "Give id (proc_...) to write to a process's stdin.";
export const TEXT_OR_EOF = "Give text to write to the process's stdin, or eof: true to close it.";
export const sentInput = (id: string): string => `Sent input to ${id}.`;
export const closedInput = (id: string): string => `Closed the input of ${id}.`;
export const sentAndClosed = (id: string): string => `Sent input to ${id} and closed its input.`;
export const ID_TO_KILL = "Give id (proc_...) to kill a running process.";
export const lastOutput = (output: string): string => `\n\nLast output:\n${output}`;
export const killed = (id: string, tail: string): string => `Killed ${id}.${tail}`;

export const NOWHERE_TO_REPORT = "The session is not one the agent keeps, so background commands have nowhere to report.";
export const FAILED_TO_START = "Failed to start shell command.";
export const noRunningProcess = (id: string): string => `No running process with ID ${id}.`;
export const startedBeforeRestart = (id: string): string => `Process ${id} was started before the agent restarted, so it can't be sent input.`;
export const takesNoInput = (id: string): string =>
  `Process ${id} was started without background: true, so it takes no input. Start it again with background: true to send it input.`;
export const inputClosed = (id: string): string => `Process ${id}'s input is already closed.`;
export const couldNotWrite = (id: string, why: string): string => `Couldn't write to process ${id}: ${why}`;
