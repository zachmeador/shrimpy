import type { AssistantMessage, Message } from "@earendil-works/pi-ai";
import type { EntryRecord } from "@earendil-works/pi-durable";
import { oneLine } from "../../lib/plain/index.ts";
import { cutEnd, cutStart, matchesTerms, snippetAround } from "../../lib/text/index.ts";
import { localTime } from "../../lib/time/index.ts";
import { type ReadEntry, textOf, toolCallsNotRun } from "../transcript/durable.ts";
import * as words from "./words.ts";

/** Maximum characters of a tool call's arguments that a search looks in. */
const MAX_SEARCHED_ARGS_CHARS = 400;
/** Maximum characters a read shows of the entry it opens. */
const MAX_OPENED_CHARS = 10_000;
/** Maximum characters shown before the matched words when a hit's ref starts partway into its entry. */
const LEAD_CHARS = 2_000;
/** Maximum characters shown of what a person or the agent said, in an entry that isn't the opened one. */
const MAX_SAID_CHARS = 1_500;
/** Maximum characters shown of a tool call's arguments, or of a tool's output, in an entry that isn't the opened one. */
const MAX_TOOL_CHARS = 300;
/** Maximum bytes of entries in one read. They and the lines around them fit in the 50 KiB a tool can show the model. */
const MAX_READ_BYTES = 44 * 1024;

/** A session entry that `history` can show. */
export interface Readable {
  readonly entry: EntryRecord;
  readonly read: ReadEntry;
}

/** The entry a read was asked to open, and the character of its text to start from. */
export interface OpenedEntry {
  readonly entryId: number;
  readonly from: number;
}

/** What a search says about an entry that matches. */
interface MatchedEntry {
  readonly kind: string;
  readonly at: number | undefined;
  /** Where a read of the entry starts, so that it shows the matched words, or 0 when it shows the whole entry. */
  readonly from: number;
  readonly snippet: string;
}

/** Entries as a read shows them. */
interface ShownEntries {
  readonly text: string;
  readonly oldestId: number | undefined;
  /** Whether older entries than `oldestId` were left out because they didn't fit. */
  readonly leftOutEarlier: boolean;
  /** The oldest of the newer entries that were left out because they didn't fit, if any were. */
  readonly leftOutLaterId: number | undefined;
  /** Whether an entry that isn't the opened one is cut short. */
  readonly shortened: boolean;
}

const USER_MESSAGE_LABELS = { user: words.INPUT, heard: words.HEARD, updated: words.UPDATE, restarted: words.RESTART } as const;

/** What a search says about an entry when it has every term in `terms`, or undefined when it doesn't. */
export function matchIn(readable: Readable, terms: readonly string[]): MatchedEntry | undefined {
  const { read } = readable;
  const searched = searchedText(readable);
  if (searched === undefined || !matchesTerms(searched, terms)) return undefined;
  const whole = wholeText(readable);
  const from = startNear(whole, terms);
  const kind = read.kind === "tool_result" ? words.toolKind(read.message.toolName) : kindWords(read);
  return { kind, at: timeOf(read), from, snippet: snippetAround(from === 0 ? searched : whole.slice(from), terms) };
}

/** The text of an entry that a search looks in. Calls of `history` and their results are left out, so that a search never finds earlier searches. */
function searchedText(readable: Readable): string | undefined {
  const { read } = readable;
  switch (read.kind) {
    case "compaction":
    case "reset":
      return undefined;
    case "assistant": {
      const { replies, calls } = saidAndCalled(read.message, (args) => cutEnd(args, MAX_SEARCHED_ARGS_CHARS), "history");
      return [...replies, ...calls].join("\n");
    }
    case "tool_result":
      return read.message.toolName === "history" ? undefined : wholeText(readable);
    default:
      return wholeText(readable);
  }
}

/** Where to start showing `text` so that the shown part has the most of `terms`, at the place they are closest together, or 0 when all of it is shown. */
function startNear(text: string, terms: readonly string[]): number {
  if (text.length <= MAX_OPENED_CHARS) return 0;
  const lower = text.toLowerCase();
  const places: { term: string; end: number }[] = [];
  for (const term of terms) {
    for (let at = lower.indexOf(term); at !== -1; at = lower.indexOf(term, at + 1)) places.push({ term, end: at + term.length });
  }
  places.sort((a, b) => a.end - b.end);
  const latest = new Map<string, number>();
  let best = { terms: 0, start: 0, length: 0 };
  for (const { term, end } of places) {
    latest.set(term, end - term.length);
    const near = [...latest.values()].filter((start) => end - start <= MAX_OPENED_CHARS);
    const start = Math.min(...near);
    if (near.length > best.terms || (near.length === best.terms && end - start < best.length)) best = { terms: near.length, start, length: end - start };
  }
  const lead = Math.min(LEAD_CHARS, MAX_OPENED_CHARS - best.length);
  return Math.min(Math.max(best.start - lead, 0), text.length - MAX_OPENED_CHARS);
}

/**
 * Entries, oldest first, as a read shows them: `opened` whole or close to it, and the others in short. When they don't
 * all fit, those furthest from `opened` are left out, or the oldest ones without it.
 */
export function showEntries(entries: readonly Readable[], opened: OpenedEntry | undefined, refOf: (entryId: number) => string): ShownEntries {
  const shown = entries.map((readable) => {
    const { entry, read } = readable;
    const ref = refOf(entry.id);
    const at = timeOf(read);
    const lead = `[${ref}]${at === undefined ? "" : ` ${localTime(at)}`} · `;
    if (entry.id === opened?.entryId) {
      return { text: `${lead}${headed(`${kindWords(read)}${words.MATCH}`, openedText(readable, opened.from, ref))}`, shortened: false };
    }
    const short = shortText(readable);
    return { text: `${lead}${short.text}`, shortened: short.shortened };
  });
  const openedAt = entries.findIndex(({ entry }) => entry.id === opened?.entryId);
  const [first, end] = fitting(shown.map(({ text }) => Buffer.byteLength(text) + 2), openedAt === -1 ? entries.length - 1 : openedAt);
  const fits = shown.slice(first, end);
  return {
    text: fits.map(({ text }) => text).join("\n\n"),
    oldestId: entries[first]?.entry.id,
    leftOutEarlier: first > 0,
    leftOutLaterId: entries[end]?.entry.id,
    shortened: fits.some(({ shortened }) => shortened),
  };
}

/** The first and one past the last of the entries that fit in `MAX_READ_BYTES`, by their `sizes`: the one at `start`, and those nearest to it. */
function fitting(sizes: readonly number[], start: number): [first: number, end: number] {
  let first = start;
  let end = start + 1;
  let left = MAX_READ_BYTES - (sizes[start] ?? 0);
  for (let grew = true; grew; ) {
    grew = false;
    const before = sizes[first - 1];
    if (before !== undefined && before <= left) {
      first -= 1;
      left -= before;
      grew = true;
    }
    const after = sizes[end];
    if (after !== undefined && after <= left) {
      end += 1;
      left -= after;
      grew = true;
    }
  }
  return [first, end];
}

/** The text of the entry a read opens, from the character `from`, with the calls that show what is before and after it. */
function openedText(readable: Readable, from: number, ref: string): string {
  const whole = wholeText(readable);
  const rest = from < whole.length ? cutStart(whole, whole.length - from) : whole;
  const shown = cutEnd(rest, MAX_OPENED_CHARS);
  const before = whole.length - rest.length;
  const after = rest.length - shown.length;
  return [
    ...(before === 0 ? [] : [words.textBefore(before, ref)]),
    shown,
    ...(after === 0 ? [] : [words.textAfter(after, `${ref}+${String(before + shown.length)}`)]),
  ].join("\n");
}

/** An entry in short, under its kind unless its first line says that itself, as a tool call's does. */
function shortText(readable: Readable): { text: string; shortened: boolean } {
  const { read } = readable;
  const whole = wholeText(readable);
  if (read.kind === "assistant") {
    const { replies, calls } = saidAndCalled(read.message, (args) => cutMiddle(args, MAX_TOOL_CHARS));
    const said = cutMiddle(replies.join("\n"), MAX_SAID_CHARS);
    const short = [...(said === "" ? [] : [said]), ...calls].join("\n");
    return { text: said === "" && calls.length > 0 ? short : headed(kindWords(read), short), shortened: short !== whole };
  }
  if (read.kind === "tool_result" && read.message.toolName === "history" && !read.message.isError) {
    return { text: words.earlierHistory(whole), shortened: true };
  }
  const short = cutMiddle(whole, read.kind === "tool_result" ? MAX_TOOL_CHARS : MAX_SAID_CHARS);
  return { text: headed(kindWords(read), short), shortened: short !== whole };
}

const headed = (kind: string, text: string): string => (text === "" ? kind : `${kind}\n${text}`);

/** `text` with its middle left out when it is longer than `limit`: an input ends with the message that woke the agent, and a command's output with how it went. */
function cutMiddle(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const start = cutEnd(text, limit / 2);
  const end = cutStart(text, limit / 2);
  return words.middleCut(start, text.length - start.length - end.length, end);
}

/** The whole text of an entry. What a ref such as `e87+5200` counts is a character of it. */
function wholeText({ entry, read }: Readable): string {
  switch (read.kind) {
    case "compaction":
      return words.compacted(entry.head);
    case "reset":
      return words.SESSION_RESET;
    case "assistant": {
      const { replies, calls } = saidAndCalled(read.message, (args) => args);
      return [...replies, ...calls].join("\n");
    }
    case "tool_result":
      return contentText(read.output);
    default:
      return contentText(read.message.content);
  }
}

function kindWords(read: ReadEntry): string {
  switch (read.kind) {
    case "compaction":
      return words.COMPACTION;
    case "reset":
      return words.RESET;
    case "assistant":
      return saidAndCalled(read.message, () => "").replies.length > 0 ? words.ASSISTANT : words.TOOL_CALL;
    case "tool_result":
      return words.toolResultKind(read.message.toolName, read.message.isError);
    default:
      return USER_MESSAGE_LABELS[read.kind];
  }
}

const timeOf = (read: ReadEntry): number | undefined => ("message" in read ? read.message.timestamp : read.at);

const contentText = (content: Message["content"]): string => textOf(content, { between: "\n", image: words.IMAGE }).trim();

/** What the agent said in an answer, and a line for each tool it called except `without`, with the arguments as `write` writes them. */
function saidAndCalled(message: AssistantMessage, write: (args: string) => string, without?: string): { replies: string[]; calls: string[] } {
  const notRun = toolCallsNotRun(message.stopReason);
  const replies: string[] = [];
  const calls: string[] = [];
  for (const block of message.content) {
    if (block.type === "text" && block.text.trim() !== "") replies.push(block.text.trim());
    else if (block.type === "toolCall" && block.name !== without) {
      const made = `${block.name}(${write(oneLine(JSON.stringify(block.arguments)))})`;
      calls.push(notRun === undefined ? words.call(made) : words.callNotRun(made, notRun));
    }
  }
  return { replies, calls };
}
