import {
  MAX_ATTACHED_BYTES,
  MAX_ATTACHMENTS,
  MAX_SEARCH_QUERY_LENGTH,
  MAX_SEARCH_TERMS,
  type LeftReceipt,
  PIECE_BYTES,
  type WakeLineInput,
} from "../../contracts/chat/index.ts";
import { fitName, NAME_RULE } from "../../contracts/gateway/index.ts";
import { refuse } from "../../lib/refusal/index.ts";
import { parseSearchTerms, sizeWords } from "../../lib/text/index.ts";
import { MAX_DETAIL, MAX_ID, MAX_LINE, MAX_TEXT } from "./limits.ts";

// Chord has checked every argument's type against the contract before it gets here, so these are only the rules
// the contract doesn't have. Each check refuses with a message that names the argument as `what`.

/** An ID: one word, with no spaces or control characters. */
export function identifier(value: string, what: string): string {
  if (!/^[^\s\p{Cc}]+$/u.test(value) || value.length > MAX_ID) {
    refuse(`${what} must be an ID of 1 to ${MAX_ID} characters with no spaces.`);
  }
  return value;
}

/** A name for display, as every program keeps one: one line, and trimmed. */
export function label(value: string, what: string): string {
  return fitName(value) ?? refuse(`${what} ${NAME_RULE}.`);
}

/** The text of a message, exactly as sent. */
export function messageText(value: string): string {
  if (value.trim() === "") refuse("Message can't be empty.");
  if (value.length > MAX_TEXT) {
    refuse(`Message exceeds ${MAX_TEXT} character limit (${value.length}).`);
  }
  return value;
}

/** The text of a message that carries files, which may have none. */
export function textWithFiles(value: string): string {
  if (value.length > MAX_TEXT) {
    refuse(`Message exceeds ${MAX_TEXT} character limit (${value.length}).`);
  }
  return value;
}

/** The uploads a post names as its files: different IDs, at most `MAX_ATTACHMENTS` of them. */
export function attachmentIds(value: string[] | undefined): string[] {
  if (value === undefined) return [];
  const ids = identifiers(value, "attachments", MAX_ATTACHMENTS, 0);
  if (new Set(ids).size !== ids.length) refuse("attachments names one upload more than once.");
  return ids;
}

/** A file's name as it was sent: one line, trimmed, with no slash, since a reader may save it under that name. */
export function fileName(value: string): string {
  const name = fitName(value);
  if (name === undefined || /[/\\]/.test(name) || name === "." || name === "..") {
    refuse(`A file's name ${NAME_RULE}, with no slash, and not "." or "..".`);
  }
  return name;
}

/** A media type such as `image/png`, in lower case, or `application/octet-stream` when the sender gives none. */
export function mediaType(value: string): string {
  if (value === "") return "application/octet-stream";
  if (value.length > 200 || !/^[\w.+-]+\/[\w.+-]+$/.test(value)) {
    refuse(`A media type must be a type and a subtype, such as "image/png", or empty when it isn't known.`);
  }
  return value.toLowerCase();
}

/** A file's size: 1 byte to `MAX_ATTACHED_BYTES`. */
export function fileSize(value: number): number {
  const size = whole(value, "size", 1);
  if (size > MAX_ATTACHED_BYTES) refuse(`File exceeds ${sizeWords(MAX_ATTACHED_BYTES)} limit (${sizeWords(size)}).`);
  return size;
}

/** A piece of a file's bytes: 1 byte to `PIECE_BYTES`. */
export function piece(value: Uint8Array): Uint8Array {
  if (value.byteLength === 0 || value.byteLength > PIECE_BYTES) {
    refuse(`A piece of a file holds 1 to ${PIECE_BYTES} bytes.`);
  }
  return value;
}

/** A search query, split into lowercase terms (quoted phrases kept together). */
export function searchQuery(value: string): string[] {
  if (value.trim() === "") refuse("A search query needs some text.");
  if (value.length > MAX_SEARCH_QUERY_LENGTH) {
    refuse(`A search query holds at most ${MAX_SEARCH_QUERY_LENGTH} characters, and this one has ${value.length}.`);
  }
  const terms = parseSearchTerms(value);
  if (terms.length === 0) refuse("A search query needs some text.");
  if (terms.length > MAX_SEARCH_TERMS) {
    refuse(`A search query takes at most ${MAX_SEARCH_TERMS} terms, and this one has ${terms.length}.`);
  }
  return terms;
}

/** One part of a wake line: text of at most `MAX_LINE` characters, which may be empty. */
function linePart(value: string, what: string): string {
  if (value.length > MAX_LINE) refuse(`${what} must be text of at most ${MAX_LINE} characters.`);
  return value;
}

/**
 * A wake line: trigger, process, or answer. Its fields are written out in one
 * order, since a retry is told from a different request by the line's JSON.
 */
export function wakeLine(value: WakeLineInput): WakeLineInput {
  switch (value.kind) {
    case "trigger":
      return {
        kind: "trigger",
        name: value.name === null ? null : label(value.name, "The trigger's name"),
        firedAt: whole(value.firedAt, "firedAt", 0),
        prompt: linePart(value.prompt, "The trigger's prompt"),
        output: value.output === null ? null : linePart(value.output, "What the trigger's check printed"),
      };
    case "process": {
      const command = linePart(value.command, "The command");
      if (command.trim() === "") refuse("The command must not be empty.");
      if (value.code !== null && !Number.isSafeInteger(value.code)) refuse("code must be a whole number or null.");
      return {
        kind: "process",
        id: identifier(value.id, "The process ID"),
        command,
        state: value.state,
        code: value.code,
        afterMs: whole(value.afterMs, "afterMs", 0),
        at: whole(value.at, "at", 0),
        output: value.output === null ? null : linePart(value.output, "The process output"),
      };
    }
    case "answer":
      return {
        kind: "answer",
        from: identifier(value.from, "from"),
        thread: identifier(value.thread, "thread"),
        status: value.status,
        at: whole(value.at, "at", 0),
      };
  }
}

// Built from a string because TypeScript's target does not know the `v` flag; the runtime does.
const ONE_EMOJI = new RegExp("^\\p{RGI_Emoji}$", "v");

/**
 * A reaction: one emoji. The same emoji is always the same reaction, so one
 * written without its variation selector, such as a bare heart, is kept in
 * the form with it.
 */
export function emoji(value: string, what: string): string {
  if (ONE_EMOJI.test(value)) return value;
  if (ONE_EMOJI.test(`${value}️`)) return `${value}️`;
  return refuse(`${what} must be one emoji.`);
}

/** A whole number that JavaScript holds exactly, `least` or more. */
export function whole(value: number, what: string, least: number): number {
  if (!Number.isSafeInteger(value) || value < least) {
    refuse(`${what} must be a whole number, ${least} or more.`);
  }
  return value;
}

/** A list of IDs, `least` to `most` long, one at least unless said otherwise. */
export function identifiers(value: string[], what: string, most: number, least = 1): string[] {
  if (value.length < least || value.length > most) {
    refuse(`${what} must be a list of ${least} to ${most} IDs.`);
  }
  return value.map((item) => identifier(item, `${what} item`));
}

/**
 * What an agent says it did with messages: a status, and the reply or reason
 * that goes with it. Only an answered receipt has a reply. A failed one always
 * has a detail, and a skipped or answered one may; the others carry null in
 * both.
 */
export function receipt({ status, reply, detail }: LeftReceipt, what: string): LeftReceipt {
  if (status === "answered" && reply === null) {
    refuse("An answered receipt needs a reply: the ID of the message that answers it.");
  }
  if (status !== "answered" && reply !== null) {
    refuse(`Only an answered receipt has a reply, and this one is ${status}.`);
  }
  if ((status === "silent" || status === "stopped") && detail !== null) {
    refuse(`Only a failed, skipped or answered receipt has a detail, and this one is ${status}.`);
  }
  if (status === "failed" && detail === null) {
    refuse("A failed receipt needs a detail: a short reason a person can read.");
  }
  return {
    status,
    reply: reply === null ? null : identifier(reply, `${what}.reply`),
    detail: detail === null ? null : reason(detail, `${what}.detail`),
  };
}

/** A receipt's reason, as text a person can read. */
function reason(value: string, what: string): string {
  if (value.trim() === "") refuse(`${what} must be some text, or null.`);
  if (value.length > MAX_DETAIL) {
    refuse(`${what} holds at most ${MAX_DETAIL} characters, and this one has ${value.length}.`);
  }
  return value;
}
