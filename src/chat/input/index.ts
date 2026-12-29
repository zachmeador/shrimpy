/**
 * What callers of the chat server may send, and how much it sends back in one
 * answer: the size limits, and the rules for arguments that the contract
 * doesn't have. It must not know about the store, what a member may see, or how
 * a refusal travels.
 */
export {
  attachmentIds,
  emoji,
  fileName,
  fileSize,
  identifier,
  identifiers,
  label,
  mediaType,
  messageText,
  piece,
  receipt,
  searchQuery,
  textWithFiles,
  wakeLine,
  whole,
} from "./check.ts";
export { fitAnswer, MAX_MEMBERS } from "./limits.ts";
