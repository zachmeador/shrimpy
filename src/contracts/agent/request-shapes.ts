import { arr, bool, int, lit, nul, num, obj, oneOf, type Static, str, union } from "@earendil-works/chord";
import { AnswerEndingSchema, ModelIdSchema } from "./shapes.ts";

/** Token counts and dollar cost reported by a model for one request. */
export const RequestUsageSchema = obj({
  input: num(),
  output: num(),
  cacheRead: num(),
  cacheWrite: num(),
  totalTokens: num(),
  cost: num(),
});
export type RequestUsage = Static<typeof RequestUsageSchema>;

export const inputTokens = (usage: Pick<RequestUsage, "input" | "cacheRead" | "cacheWrite">): number =>
  usage.input + usage.cacheRead + usage.cacheWrite;

/** How one model request stands: still in flight, or ended with a provider outcome and usage. */
export const RequestOutcomeSchema = union([
  obj({ kind: lit("in_flight") }),
  obj({
    kind: lit("ended"),
    at: num(),
    how: AnswerEndingSchema,
    detail: union([str(), nul()]),
    usage: union([RequestUsageSchema, nul()]),
  }),
]);
export type RequestOutcome = Static<typeof RequestOutcomeSchema>;

/** One model request in a session's list, newest first. */
export const RequestSummarySchema = obj({
  /** Stable request ID: `<taskId>:<attempt>` for a captured request, or `entry:<id>` for an unrecorded fallback. */
  id: str(),
  /** True when captured before the provider call; false when reconstructed from Pi's log without a captured record. */
  captured: bool(),
  /** When the request began (or when the assistant entry was stamped, for an unrecorded fallback), in epoch ms. */
  at: num(),
  /** 1-based attempt number within the generation task. */
  attempt: int(),
  /** Newest transcript entry ID included in the request's context. */
  cutoff: int(),
  /** Committed assistant entry ID for this attempt, or null while in flight or if none was written. */
  assistantEntry: union([int(), nul()]),
  model: ModelIdSchema,
  /** The level the agent requested, or `unknown` when it wasn't recorded. */
  thinkingLevel: str(),
  /** Whether this request followed a blocking compaction. */
  compacted: bool(),
  outcome: RequestOutcomeSchema,
});
export type RequestSummary = Static<typeof RequestSummarySchema>;

/** One page of requests for a session, newest first, with a cursor for older ones. */
export const RequestPageSchema = obj({
  items: arr(RequestSummarySchema),
  /** Pass as `before` to read older requests, or null at the start of the session. */
  before: union([str(), nul()]),
});
export type RequestPage = Static<typeof RequestPageSchema>;

/** One active system prompt section resolved for the request. */
export const RequestSectionSchema = obj({
  key: str(),
  text: str(),
});
export type RequestSection = Static<typeof RequestSectionSchema>;

/** One tool offered to the model on this request. */
export const RequestToolSchema = obj({
  name: str(),
  description: str(),
  /** JSON-serialized parameter schema offered to the model. */
  parameters: str(),
});
export type RequestTool = Static<typeof RequestToolSchema>;

/** Curated provider stream options in effect for the request. */
export const RequestStreamOptionsSchema = obj({
  transport: union([str(), nul()]),
  timeoutMs: union([num(), nul()]),
  cacheRetention: union([str(), nul()]),
  maxRetries: union([int(), nul()]),
  deferred: bool(),
});
export type RequestStreamOptions = Static<typeof RequestStreamOptionsSchema>;

/** Effective model identity, limits, source, and runtime settings for the request. */
export const RequestModelSettingsSchema = obj({
  provider: str(),
  id: str(),
  api: union([str(), nul()]),
  name: union([str(), nul()]),
  contextWindow: union([int(), nul()]),
  maxTokens: union([int(), nul()]),
  /** Where the model choice came from: a per-session `/model`, the home's `agent.json`, the folder's default, or unknown. */
  modelSource: oneOf("session", "home", "folder", "unknown"),
  thinkingLevel: str(),
  maxTurns: union([int(), nul()]),
  streamOptions: union([RequestStreamOptionsSchema, nul()]),
});
export type RequestModelSettings = Static<typeof RequestModelSettingsSchema>;

/** One content block inside a user, assistant, or tool-result message. */
export const RequestContentBlockSchema = union([
  obj({ type: lit("text"), text: str() }),
  obj({ type: lit("thinking"), thinking: str() }),
  obj({ type: lit("image"), mimeType: str() }),
  obj({ type: lit("toolCall"), id: str(), name: str(), args: str() }),
]);
export type RequestContentBlock = Static<typeof RequestContentBlockSchema>;

/** One section patch carried by a positional system message. */
const SectionPatchSchema = obj({ key: str(), value: union([str(), nul()]) });

/** One message in the effective model context sent to the provider (or stored on a raw entry). */
export const RequestMessageSchema = union([
  obj({
    role: lit("system"),
    timestamp: num(),
    content: str(),
    sections: arr(SectionPatchSchema),
    toolsAdded: arr(str()),
    toolsRemoved: arr(str()),
    modifiedByHook: bool(),
  }),
  obj({
    role: lit("user"),
    timestamp: num(),
    blocks: arr(RequestContentBlockSchema),
    modifiedByHook: bool(),
  }),
  obj({
    role: lit("assistant"),
    timestamp: num(),
    blocks: arr(RequestContentBlockSchema),
    model: union([str(), nul()]),
    stopReason: str(),
    modifiedByHook: bool(),
  }),
  obj({
    role: lit("toolResult"),
    timestamp: num(),
    toolCallId: str(),
    toolName: str(),
    isError: bool(),
    blocks: arr(RequestContentBlockSchema),
    /** True when Pi synthesized a missing_result message because history ended before the call completed. */
    synthesized: bool(),
    modifiedByHook: bool(),
  }),
]);
export type RequestMessage = Static<typeof RequestMessageSchema>;

/** One raw active transcript entry scanned for this request, and how it contributed to the model context. */
export const RequestRawEntrySchema = obj({
  id: int(),
  kind: str(),
  head: union([int(), nul()]),
  editsCount: int(),
  status: oneOf("included", "omitted_by_edit", "replaced_by_edit", "excluded_stop_reason", "display_only"),
  statusDetail: union([str(), nul()]),
  modelMessages: arr(RequestMessageSchema),
  contributedCount: int(),
});
export type RequestRawEntry = Static<typeof RequestRawEntrySchema>;

/** Full reconstructed view of what the model received for one request. */
export const SessionRequestSchema = obj({
  summary: RequestSummarySchema,
  settings: RequestModelSettingsSchema,
  sections: arr(RequestSectionSchema),
  tools: arr(RequestToolSchema),
  rawEntries: arr(RequestRawEntrySchema),
  effectiveMessages: arr(RequestMessageSchema),
});
export type SessionRequest = Static<typeof SessionRequestSchema>;
