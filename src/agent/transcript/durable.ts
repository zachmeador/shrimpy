/**
 * What the engine's transcript of a session holds, in Shrimpy's own terms, for
 * every module that shows, searches or follows a session: how an answer ended,
 * from its stop reason, and a tool result's text without the `<harness>` block
 * the engine ends it with. It must not know what any of them makes of it: what
 * a client is shown, what the `history` tool answers or what a request's view
 * lists.
 */
export { withoutHarness } from "./content.ts";
export { answerEnding } from "./ending.ts";
