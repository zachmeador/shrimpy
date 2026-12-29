import type { Member, MentionTyped } from "../../contracts/chat/index.ts";
import { nameKey } from "../../contracts/gateway/index.ts";
import { oneLine } from "../../lib/plain/index.ts";
import { agentRuns, type Model } from "../state/index.ts";
import { type Look, lookOf } from "./look.ts";
import { NOT_RUNNING } from "./words.ts";

/** Autocomplete entry for a mentionable agent (`@name`, avatar look, online state, and status subtitle). */
export interface MentionLine {
  name: string;
  look: Look;
  running: boolean;
  line: string;
}

/** Build sorted mention autocomplete items for all agents in `members`, marking offline agents. */
export function mentionLines(model: Pick<Model, "listing" | "agents">, members: readonly Member[]): MentionLine[] {
  return members
    .filter((member) => member.kind === "agent")
    .map((member) => {
      const running = agentRuns(model, member.id);
      return { name: `@${oneLine(member.name)}`, look: lookOf(model, member.id), running, line: running ? "" : NOT_RUNNING };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Normalized mention key without leading `@` (case-insensitive). */
const keyOf = (written: string): string => nameKey(written.slice(1));

/** True if `name` starts with `typed` or contains a word starting with `typed`. */
export function mentionFits(name: string, typed: string): boolean {
  const key = keyOf(name);
  const start = keyOf(typed);
  return key.startsWith(start) || key.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(start));
}

/**
 * Filter and rank mention candidates for `typed` (prefix matches first, then
 * word-boundary matches). Returns empty when `typed` is already a unique exact match.
 */
export function mentionsFitting(typed: string, agents: readonly MentionLine[]): MentionLine[] {
  const start = keyOf(typed);
  const begins = (each: MentionLine): boolean => keyOf(each.name).startsWith(start);
  const fitting = agents.filter((each) => mentionFits(each.name, typed)).sort((a, b) => Number(begins(b)) - Number(begins(a)));
  const [only] = fitting;
  return fitting.length === 1 && only !== undefined && keyOf(only.name) === start ? [] : fitting;
}

/** Replace the in-progress mention `typed` with `name` and return the updated text and cursor offset. */
export function putMention(text: string, typed: MentionTyped, name: string): { text: string; cursor: number } {
  const after = text.slice(typed.end);
  const spaced = after === "" || /^\s/.test(after);
  return { text: `${text.slice(0, typed.start)}${name}${after === "" ? " " : ""}${after}`, cursor: typed.start + name.length + (spaced ? 1 : 0) };
}
