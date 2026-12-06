/**
 * The sentences of the chat tools that another tool says word for word, so
 * that an agent is told one thing one way. The tools themselves are behind
 * `durable.ts`. It must not know the engine, or how a tool runs.
 */
export { noEarlierMessagesIn, requestRefused, THIS_THREAD, UNREACHABLE } from "./words.ts";
