import { ARCHIVED, channelLabel, type SearchHit, titleOf } from "../../contracts/chat/index.ts";
import { oneLine, plain } from "../../lib/plain/index.ts";
import { snippetAround } from "../../lib/text/index.ts";
import { findChannelThread, type Model } from "../state/index.ts";
import { termsOf, typedOf } from "./found.ts";
import type { LevelOptions, Row } from "./level.ts";
import { type Look, lookOf } from "./look.ts";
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
  hits: Hit[];
  said: string | undefined;
  notes: string[];
}

const SAID_CHARACTERS = 180;

export function searchLevel(model: Model, options: LevelOptions): SearchLevel | undefined {
  const { search } = model;
  if (search === undefined) return undefined;
  const terms = termsOf(search.query);
  const hits = terms.length === 0 ? [] : (search.hits ?? []).map((hit) => hitRow(model, hit, terms, options.now));
  let said: string | undefined;
  if (terms.length === 0) said = SEARCH_HINT;
  else if (search.problem !== undefined) said = notSearched(search.problem);
  else if (search.hits === undefined) said = SEARCHING;
  else said = searchTally(hits.length, terms);
  const notes = notesOf(model, { agent: undefined, watching: false, looking: undefined, refused: undefined, notice: false }, options.self);
  return { query: typedOf(search.query), terms, hits, said, notes };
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
