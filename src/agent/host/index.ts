/**
 * Shared agent process setup independent of runtime engine: home directory
 * locking and placing `shrimpy` on the agent shell's PATH. Pi durable runtime
 * setup lives in `durable.ts`.
 */
export { shellWithShrimpy } from "./launcher.ts";
export { takeOwnerLock } from "./owner-lock.ts";
