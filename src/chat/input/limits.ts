import { MAX_MESSAGE_LENGTH, MAX_RECEIPT_DETAIL_LENGTH, MAX_WAKE_LINE_LENGTH } from "../../contracts/chat/index.ts";
import { PART_BYTES } from "../../lib/link/index.ts";

/** Characters in one message. */
export const MAX_TEXT = MAX_MESSAGE_LENGTH;

/** Characters in the detail of a receipt. */
export const MAX_DETAIL = MAX_RECEIPT_DETAIL_LENGTH;

/** Characters a wake line holds of a prompt, command, or output. */
export const MAX_LINE = MAX_WAKE_LINE_LENGTH;

/** Messages or events in one page of `read` or `feed`. Larger requests get a page this size. */
export const MAX_PAGE = 200;

/** Default and maximum hits returned by `Chat.search`. */
export const DEFAULT_SEARCH_LIMIT = 20;
export const MAX_SEARCH_LIMIT = 50;

/** Members one call can name, when it makes a room or adds to one. */
export const MAX_MEMBERS = 200;

/** Characters in an ID that a caller makes up: a member, a request. */
export const MAX_ID = 200;

/**
 * Return as many `items` (messages or events) as fit within `budget` bytes
 * (defaulting to `PART_BYTES`), counting from the `newest` or `oldest` end
 * and always keeping at least one item. A single max-length message fits well
 * under `PART_BYTES` even with JSON escaping; truncation only applies to pages
 * of very large items.
 */
export function fitAnswer<T>(items: T[], keep: "newest" | "oldest", budget: number = PART_BYTES): T[] {
  const fromKeptEnd = keep === "newest" ? items.toReversed() : items;
  let bytes = 0;
  let count = 0;
  for (const item of fromKeptEnd) {
    bytes += Buffer.byteLength(JSON.stringify(item));
    if (count > 0 && bytes > budget) break;
    count += 1;
  }
  return keep === "newest" ? items.slice(items.length - count) : items.slice(0, count);
}
