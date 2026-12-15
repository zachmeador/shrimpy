import type { Member, MentionTyped } from "../../contracts/chat/index.ts";
import { nameKey } from "../../contracts/gateway/index.ts";
import { oneLine } from "../../lib/plain/index.ts";
import { agentRuns, type Model } from "../state/index.ts";
import { type Look, lookOf } from "./look.ts";
import { NOT_RUNNING } from "./words.ts";

/** An agent that can be mentioned where the person writes: how the mention is written, with its `@`, how the agent looks, whether it runs, and one line on it. */
export interface MentionLine {
  name: string;
  look: Look;
  running: boolean;
  line: string;
}

/** The agents among `members`, in alphabetical order, as the list that `@` opens offers them: each that isn't running says so. */
export function mentionLines(model: Pick<Model, "listing" | "agents">, members: readonly Member[]): MentionLine[] {
  return members
    .filter((member) => member.kind === "agent")
    .map((member) => {
      const running = agentRuns(model, member.id);
      return { name: `@${oneLine(member.name)}`, look: lookOf(model, member.id), running, line: running ? "" : NOT_RUNNING };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** A mention as names are compared: without its `@`, whatever the case. */
const keyOf = (written: string): string => nameKey(written.slice(1));

/** Whether the mention written as `name` is one that `typed` could become: the name starts with it, or a word of the name does. */
export function mentionFits(name: string, typed: string): boolean {
  const key = keyOf(name);
  const start = keyOf(typed);
  return key.startsWith(start) || key.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(start));
}

/**
 * The mentions that `typed`, as `mentionAround` gives it, could become: those
 * whose name it starts, then those with a word it starts. A name typed whole
 * leaves nothing to choose, so there are none.
 */
export function mentionsFitting(typed: string, agents: readonly MentionLine[]): MentionLine[] {
  const start = keyOf(typed);
  const begins = (each: MentionLine): boolean => keyOf(each.name).startsWith(start);
  const fitting = agents.filter((each) => mentionFits(each.name, typed)).sort((a, b) => Number(begins(b)) - Number(begins(a)));
  const [only] = fitting;
  return fitting.length === 1 && only !== undefined && keyOf(only.name) === start ? [] : fitting;
}

/**
 * `text` with `name`, a mention with its `@`, in place of the mention being
 * written, and where the cursor goes: past a space after it, added where the
 * text ends there, or right after it where something else follows, such as a
 * comma.
 */
export function putMention(text: string, typed: MentionTyped, name: string): { text: string; cursor: number } {
  const after = text.slice(typed.end);
  const spaced = after === "" || /^\s/.test(after);
  return { text: `${text.slice(0, typed.start)}${name}${after === "" ? " " : ""}${after}`, cursor: typed.start + name.length + (spaced ? 1 : 0) };
}
