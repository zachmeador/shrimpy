import { ARCHIVED, channelLabel, type SearchHit, titleOf } from "../../contracts/chat/index.ts";
import { nameKey } from "../../contracts/gateway/index.ts";
import { oneLine, plain } from "../../lib/plain/index.ts";
import { snippetAround } from "../../lib/text/index.ts";
import { findChannelThread, type Model } from "../state/index.ts";
import { agentRows } from "./agents.ts";
import { termsOf, typedOf } from "./found.ts";
import type { LevelOptions, Row } from "./level.ts";
import { type Look, lookOf } from "./look.ts";
import { nameFits } from "./names.ts";
import { notesOf } from "./notes.ts";
import { whenOf } from "./time.ts";
import { notSearched, SEARCH_HINT, SEARCHING, searchTally } from "./words.ts";

export interface Hit extends Row {
  kind: "hit";
  hit: SearchHit;
  when: string;
  said: string;
}

export interface SearchLevel {
  query: string;
  terms: string[];
  /** The agents whose names match. They are found at once, while the messages are still being searched. */
  agents: Row[];
  /** The messages that match. */
  hits: Hit[];
  /** What to say of the messages: how many there are, that there are none, or that they are being searched. */
  said: string | undefined;
  notes: string[];
}

const SAID_CHARACTERS = 180;

export function searchLevel(model: Model, options: LevelOptions): SearchLevel | undefined {
  const { search } = model;
  if (search === undefined) return undefined;
  const terms = termsOf(search.query);
  const agents = agentsNamed(agentRows(model), terms);
  const hits = terms.length === 0 ? [] : (search.hits ?? []).map((hit) => hitRow(model, hit, terms, options.now));
  let said: string | undefined;
  if (terms.length === 0) said = SEARCH_HINT;
  else if (search.problem !== undefined) said = notSearched(search.problem);
  else if (search.hits === undefined) said = SEARCHING;
  else said = searchTally(hits.length, agents.length, terms);
  const notes = notesOf(model, { agent: undefined, watching: false, looking: undefined, refused: undefined, notice: false }, options.self);
  return { query: typedOf(search.query), terms, agents, hits, said, notes };
}

/** The agents among `rows` whose names fit every term, those whose name starts with the first one ahead of the others. */
function agentsNamed(rows: readonly Row[], terms: readonly string[]): Row[] {
  const [first] = terms;
  if (first === undefined) return [];
  const begins = (row: Row): boolean => nameKey(row.name).startsWith(first);
  return rows.filter((row) => terms.every((term) => nameFits(nameKey(row.name), term))).sort((a, b) => Number(begins(b)) - Number(begins(a)));
}

function hitRow(model: Model, hit: SearchHit, terms: readonly string[], now: number): Hit {
  const { message } = hit;
  const found = findChannelThread(model, message.threadId);
  const where = found === undefined ? undefined : channelLabel(found.channel, model.me?.id);
  const title = found === undefined ? (hit.threadName ?? message.threadId) : titleOf(found.thread);
  const look: Look | undefined = message.author.kind === "agent" ? lookOf(model, message.author.id) : undefined;
  return {
    id: message.id,
    kind: "hit",
    label: oneLine(message.author.name),
    name: oneLine(message.author.name),
    tags: found?.thread.archived === true ? [ARCHIVED] : [],
    detail: [where, oneLine(title)].filter((part) => part !== undefined).join(" · "),
    working: false,
    unread: 0,
    yours: false,
    look,
    hit,
    when: whenOf(message.sentAt, now),
    said: snippetAround(plain(message.text), terms, SAID_CHARACTERS),
  };
}
