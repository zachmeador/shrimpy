import { imageWords, markerWords, type ProcessOutput, type SessionImage, type SessionItem, type ToolStatus, toolStatusWords } from "../../contracts/agent/index.ts";
import type { Message } from "../../contracts/chat/index.ts";
import { oneLine, plain } from "../../lib/plain/index.ts";
import { cutEnd } from "../../lib/text/index.ts";
import type { AgentRead, SessionView } from "../state/index.ts";
import { countLines, lastCharacters, lastLines, shortLine } from "./cut.ts";
import { type FileRow, splitFiles } from "./files.ts";
import { whenOf } from "./time.ts";
import {
  answerNote,
  hiddenCharacters,
  hiddenLines,
  hiddenSteps,
  type InFull,
  moreCharacters,
  PICTURE_OMITTED,
  processOutputNote,
  SHOWN,
  THINKING,
} from "./words.ts";

/** One thing the agent is doing or has done in the turn it is working on now, or, in a session being watched, one thing in it. */
export type Step =
  /** What the session was shown. Only a session being watched has it: the thread says what was said. */
  | {
      kind: "shown";
      label: string;
      /** When it was shown, as a person reads it. */
      when: string;
      text: string;
      /** How much of the start of it is left out, in words, when it was too long to show. */
      earlier: string | undefined;
      /** Each image it was shown with. */
      images: ImageShown[];
    }
  | {
      kind: "thinking";
      label: string;
      text: string;
      /** It is shown whole, as far as the limit allows; brief, it is its last lines, for one line. */
      whole: boolean;
      /** How much of the start of the thinking is left out, in words, when it was too long to show whole. */
      earlier: string | undefined;
    }
  | {
      kind: "text";
      text: string;
      note: string | undefined;
      /** How much of the start of the answer is left out, in words, when a session being watched has more than it shows. */
      earlier: string | undefined;
      /** It is still being written. */
      streaming: boolean;
      /** Pictures attached to the agent's reply in chat, shown under its words in Watch view. */
      pictures: FileRow[];
      /** Other files attached to the agent's reply in chat, shown under its words in Watch view. */
      files: FileRow[];
    }
  | {
      kind: "tool";
      name: string;
      /** True when this is a `bash` call with `background: true`. */
      background: boolean;
      /** The call: on one line when brief, and every argument when whole, which may take many. */
      call: string;
      /** The call and what it printed are shown whole, as far as the limit allows. */
      whole: boolean;
      /** How the call stands. */
      state: ToolStatus;
      /** How the call stands, in words: done, running, failed. */
      status: string;
      /** What it printed: its last lines when brief, and all of it when whole. */
      output: string[];
      /** How much of the start of the output is left out, in words, when there was more. */
      earlier: string | undefined;
      /** Each image the tool gave back. */
      images: ImageShown[];
      notes: string[];
    }
  /** Where a session being watched was reset or compacted. */
  | { kind: "marker"; text: string };

/**
 * An image a session was shown, or a tool gave back: named by its kind, where
 * the session keeps it, for a client that draws it, or null for one not stored
 * yet, and Pi's line when the model that answered after it took no pictures and
 * was shown that in its place.
 */
export interface ImageShown {
  words: string;
  at: { entry: number; index: number } | null;
  omitted: string | undefined;
}

const imageShown = ({ mimeType, entry, index, omitted }: SessionImage): ImageShown => ({
  words: imageWords(mimeType),
  at: entry === null ? null : { entry, index },
  omitted: omitted ? PICTURE_OMITTED : undefined,
});

/** The work in progress behind the open thread: what the agent is doing, not what was said. */
export interface Work {
  steps: Step[];
  /** In words, how many steps of this turn come before the ones shown, when some do. */
  earlier: string | undefined;
}

/** How work is shown: what is in full, how many of a tool's last lines a brief call shows, and the moment it is, for saying when things happened. */
export interface Shown {
  inFull: InFull;
  outputLines: number;
  now: number;
}

/** The most steps of one turn shown. A turn that uses many tools shows the latest. */
const MAX_STEPS = 12;
/** What is kept of what streams: the lines a person could see are far fewer, and a line can be megabytes long. */
const THINKING_LINES = 2;
const THINKING_CHARACTERS = 2_000;
const TEXT_LINES = 80;
const TEXT_CHARACTERS = 20_000;
const OUTPUT_CHARACTERS = 8_000;
const CALL_CHARACTERS = 300;
/**
 * The most of any one thing that is shown in full: a call, what a tool printed,
 * or the thinking of one answer. A line can be megabytes long, so what is whole
 * has a limit too, and says how much it left out.
 */
const FULL_CHARACTERS = 100_000;

/**
 * The work in the session's current turn, or none when the session is not
 * working. The turn starts after the last input the session was given: what
 * that said is in the thread. Thinking, the answer so far and the tool calls
 * with their status and output follow, and when the turn settles the reply is
 * a message in the thread and this goes away.
 */
export function workOf(session: SessionView | undefined, shown: Shown): Work | undefined {
  if (session?.status.busy !== true) return undefined;
  const live = session.items.slice(session.items.findLastIndex((item) => item.type === "user") + 1);
  const steps = live.flatMap((item) => stepsOf(item, shown, false));
  const latest = steps.slice(-MAX_STEPS);
  const left = steps.length - latest.length;
  return { steps: latest, earlier: left > 0 ? hiddenSteps(left) : undefined };
}

/** The most items of a session shown at once, which are its newest. */
const MAX_ITEMS = 200;

/** A session being watched: its newest items as steps, oldest first, and whether items come before them. */
export interface Watched {
  steps: Step[];
  earlier: boolean;
}

/**
 * What a session holds, as the agent sees it: what it was shown, its thinking,
 * what it wrote (with any files its reply carried in the thread), each tool
 * call with what it printed, and where it was reset or compacted. Thinking and
 * tool calls are brief unless asked for in full.
 */
export function watchOf(session: SessionView, shown: Shown, replies: readonly Message[] = []): Watched {
  const attached = replyFilesOf(session.items, session.before, replies);
  const start = Math.max(0, session.items.length - MAX_ITEMS);
  const newest = session.items.slice(start);
  return {
    steps: newest.flatMap((item, offset) => stepsOf(item, shown, true, attached.get(start + offset))),
    earlier: session.items.length > newest.length || session.before !== null,
  };
}

interface ReplyFiles {
  pictures: FileRow[];
  files: FileRow[];
}

/**
 * The steps of one item. `transcript` is for a session being watched, which
 * shows everything in it and an answer whole, where the work of a turn leaves
 * out what was said, which the thread has, and shows the latest of an answer.
 */
function stepsOf(item: SessionItem, shown: Shown, transcript: boolean, reply?: ReplyFiles): Step[] {
  switch (item.type) {
    case "user": {
      if (!transcript) return [];
      const { text, cut } = lastCharacters(item.text.trimEnd(), FULL_CHARACTERS);
      const images = item.images.map(imageShown);
      return [
        { kind: "shown", label: SHOWN, when: whenOf(item.at, shown.now), text: plain(text), earlier: cut > 0 ? hiddenCharacters(cut) : undefined, images },
      ];
    }
    case "marker":
      return transcript ? [{ kind: "marker", text: markerWords(item.marker) }] : [];
    case "assistant": {
      const steps: Step[] = [];
      if (item.thinking.trim() !== "") steps.push(thinkingStep(item.thinking.trim(), shown.inFull.thinking));
      const cutOff = answerNote(item.ended?.how);
      const pictures = reply?.pictures ?? [];
      const files = reply?.files ?? [];
      if (item.text.trim() !== "" || cutOff !== undefined || pictures.length > 0 || files.length > 0) {
        steps.push(textStep(item.text.trimEnd(), cutOff, transcript, item.streaming, pictures, files));
      }
      return steps;
    }
    case "tool":
      return [toolStep(item, shown.inFull.toolCalls, shown.outputLines)];
  }
}

function textStep(
  text: string,
  note: string | undefined,
  whole: boolean,
  streaming: boolean,
  pictures: FileRow[] = [],
  files: FileRow[] = [],
): Step {
  if (!whole) return { kind: "text", text: plain(lastLines(text, TEXT_LINES, TEXT_CHARACTERS)), note, earlier: undefined, streaming, pictures, files };
  const kept = lastCharacters(text, FULL_CHARACTERS);
  return { kind: "text", text: plain(kept.text), note, earlier: kept.cut > 0 ? hiddenCharacters(kept.cut) : undefined, streaming, pictures, files };
}

function thinkingStep(thinking: string, whole: boolean): Step {
  if (!whole) {
    return { kind: "thinking", label: THINKING, text: plain(lastLines(thinking, THINKING_LINES, THINKING_CHARACTERS)), earlier: undefined, whole };
  }
  const { text, cut } = lastCharacters(thinking, FULL_CHARACTERS);
  return { kind: "thinking", label: THINKING, text: plain(text), earlier: cut > 0 ? hiddenCharacters(cut) : undefined, whole };
}

function toolStep(item: Extract<SessionItem, { type: "tool" }>, whole: boolean, outputLines: number): Step {
  const printed = item.output.trimEnd();
  let lines: string[];
  let earlier: string | undefined;
  if (whole) {
    const { text, cut } = lastCharacters(printed, FULL_CHARACTERS);
    lines = plain(text).split("\n");
    earlier = cut > 0 ? hiddenCharacters(cut) : undefined;
  } else {
    lines = plain(lastLines(printed, outputLines, OUTPUT_CHARACTERS)).split("\n").slice(-outputLines);
    const total = countLines(printed);
    earlier = total > lines.length ? hiddenLines(total - lines.length) : undefined;
  }
  return {
    kind: "tool",
    name: oneLine(item.name),
    background: isBackgroundBash(item.name, item.args),
    call: whole ? wholeCallOf(item.name, item.args) : callOf(item.name, item.args),
    whole,
    state: item.status,
    status: toolStatusWords(item.status),
    output: lines.length === 1 && lines[0] === "" ? [] : lines,
    earlier,
    images: item.images.map(imageShown),
    notes: item.notes.map(oneLine),
  };
}

export type OutputShown = string[] | { note: string };

export function outputShown(read: AgentRead<ProcessOutput> | undefined, agent: string, self: string): OutputShown | undefined {
  if (read === undefined) return undefined;
  if ("problem" in read) return { note: processOutputNote(agent, read.problem, self) };
  const text = plain(read.value.output).trimEnd();
  return text === "" ? [] : text.split("\n");
}

function isBackgroundBash(name: string, args: string): boolean {
  if (name !== "bash") return false;
  try {
    const parsed = JSON.parse(args) as { background?: unknown } | null;
    return parsed?.background === true;
  } catch {
    return false;
  }
}

/** A tool call on one line: the command for the shell, the arguments for any other. */
function callOf(name: string, args: string): string {
  let call = args === "{}" ? "" : args;
  try {
    const parsed = JSON.parse(args) as { command?: unknown } | null;
    if (name === "bash" && typeof parsed?.command === "string") call = `$ ${parsed.command}`;
  } catch {
    // Arguments that are not JSON are shown as they are.
  }
  return shortLine(call, CALL_CHARACTERS);
}

/**
 * A tool call with every argument, over as many lines as it takes: the command
 * for the shell, with the arguments that go with it, and the arguments for any
 * other tool, one to a line.
 */
function wholeCallOf(name: string, args: string): string {
  let call = args === "{}" ? "" : args;
  try {
    const parsed = JSON.parse(args) as unknown;
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      const { command, ...rest } = parsed as Record<string, unknown>;
      const others = Object.keys(rest).length === 0 ? "" : JSON.stringify(rest, null, 2);
      if (name === "bash" && typeof command === "string") call = others === "" ? `$ ${command}` : `$ ${command}\n${others}`;
      else call = Object.keys(parsed).length === 0 ? "" : JSON.stringify(parsed, null, 2);
    }
  } catch {
    // Arguments that are not JSON are shown as they are.
  }
  const text = cutEnd(call, FULL_CHARACTERS);
  const more = call.length - text.length;
  return plain(more > 0 ? `${text}\n${moreCharacters(more)}` : text).trimEnd();
}

const END_WRAPPERS = "\\s\"'“”‘’`*";
const END_LINE = new RegExp(`^[${END_WRAPPERS}]*END[${END_WRAPPERS}]*\\.?[${END_WRAPPERS}]*$`);

/** Normalize an assistant answer's text the way chat delivery posts it (stripping a trailing END line and blank edges). */
function postedReplyText(text: string): string {
  const lines = text.split(/\r?\n/);
  while (lines.length > 0 && lines[lines.length - 1]?.trim() === "") lines.pop();
  const last = lines.pop();
  if (last === undefined) return "";
  const body = END_LINE.test(last) ? lines.join("\n") : text;
  return body.replace(/^(?:[ \t]*\r?\n)+/, "").trimEnd();
}

function fileBasename(given: string): string {
  const trimmed = given.replace(/[\\/]+$/, "");
  const slash = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return slash === -1 ? trimmed : trimmed.slice(slash + 1);
}

function attachNamesOf(args: string): string[] {
  try {
    const parsed = JSON.parse(args) as { paths?: unknown } | null;
    if (!Array.isArray(parsed?.paths)) return [];
    return parsed.paths.flatMap((each) => (typeof each === "string" ? [fileBasename(each)] : []));
  } catch {
    return [];
  }
}

function sameAttachmentNames(message: Message, expected: readonly string[]): boolean {
  return message.attachments.length === expected.length && message.attachments.every((each, index) => each.name === expected[index]);
}

function replyTextMatches(assistantText: string, messageText: string): boolean {
  const posted = postedReplyText(assistantText);
  const actual = messageText.trimEnd();
  if (posted === actual) return true;
  // Long replies are split across multiple messages, with attachments on the final part.
  return actual !== "" && posted.endsWith(actual);
}

/**
 * Match finished assistant replies in a session to the chat messages they
 * posted with attachments, keyed by item index in `items`. Uses succeeded
 * `attach` calls in each turn (matching exact attachment order and reply text,
 * falling back to attachment names if the reply was edited), and matches by
 * non-empty reply text when the turn started before the session window.
 */
function replyFilesOf(items: readonly SessionItem[], before: number | null, replies: readonly Message[]): Map<number, ReplyFiles> {
  const matched = new Map<number, ReplyFiles>();
  if (replies.length === 0) return matched;
  let attached: string[] = [];
  let turnStartVisible = before === null;
  let cursor = 0;

  const find = (predicate: (message: Message) => boolean): number => {
    for (let at = cursor; at < replies.length; at += 1) {
      if (predicate(replies[at]!)) return at;
    }
    return -1;
  };

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]!;
    if (item.type === "marker") {
      attached = [];
      turnStartVisible = true;
      continue;
    }
    if (item.type === "tool") {
      if (item.name === "attach" && item.status === "done") attached.push(...attachNamesOf(item.args));
      continue;
    }
    if (item.type !== "assistant" || item.streaming || item.ended === null || item.ended.how === "called_tools") continue;

    const expected = attached;
    const truncatedBefore = !turnStartVisible;
    attached = [];
    turnStartVisible = true;
    if (item.ended.how !== "finished" && item.ended.how !== "too_long") continue;

    let found = -1;
    if (expected.length > 0) {
      found = find((message) => sameAttachmentNames(message, expected) && replyTextMatches(item.text, message.text));
      if (found === -1) found = find((message) => sameAttachmentNames(message, expected));
    } else if (truncatedBefore) {
      found = find((message) => message.text.trim() !== "" && replyTextMatches(item.text, message.text));
    }
    if (found !== -1) {
      matched.set(index, splitFiles(replies[found]!.attachments));
      cursor = found + 1;
    }
  }
  return matched;
}
