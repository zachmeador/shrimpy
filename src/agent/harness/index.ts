/**
 * External-harness runtime for running agents on Claude Code (`claude`) or
 * Antigravity (`agy`) instead of Pi. Persists feed cursor, per-thread harness
 * session IDs, pending inputs and outcomes, and session transcripts in
 * `state/harness.sqlite`. Each turn invokes the harness with a per-turn MCP
 * server exposing Shrimpy's tools. Must not import Pi.
 */
export { agyDriver } from "./agy.ts";
export { claudeDriver } from "./claude.ts";
export type { Driver } from "./driver.ts";
export { createRunner, type Runner, type Settings } from "./runner.ts";
export { harnessAdmissions, harnessServed } from "./served.ts";
export { type HarnessStore, openHarnessStore } from "./store.ts";
export { serveTools, type ToolsServer } from "./tools.ts";
export { instructions, MODEL_FIXED } from "./words.ts";
