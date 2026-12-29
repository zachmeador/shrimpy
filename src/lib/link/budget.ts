/**
 * Byte budget for application payload in a single RPC response or Chord object
 * state: half of Chord's 16 MiB untrusted message frame limit, leaving headroom
 * for framing overhead.
 */
export const PART_BYTES = 8 * 1024 * 1024;
