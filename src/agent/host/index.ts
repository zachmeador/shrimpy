/**
 * Shared agent process setup independent of runtime engine: placing `shrimpy`
 * on the agent shell's PATH. Pi durable runtime setup lives in `durable.ts`.
 */
export { shellWithShrimpy } from "./launcher.ts";
