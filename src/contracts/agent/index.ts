/**
 * The agent's contract: what any client may ask of a running agent, as Chord
 * objects at `agent({ id })`. `Agent` is the agent as a whole, with its
 * sessions, its triggers, its default model, how it looks and its home's files to look at;
 * `Session` is one session, a window over its
 * history and control over its work; `AgentPresence` is the agent being there,
 * which the gateway holds. Every reference is live, so a client follows by
 * holding, and nothing polls. A client reaches an agent by its member ID
 * through the gateway, stamped with who it is, or by the agent's home path on
 * the home's own socket (at `HOME_AGENT`), where it is `home`. It carries Shrimpy's own shapes and values, which
 * the agent builds, and must not know the engine's record types, its codes or
 * any program's internals. The one sentence for each reason a turn ends without
 * an answer is here too, so that the agent's receipts and every client say it
 * the same way, and so are the words for what a session is doing, where it is
 * and how what is in it stands, which every client says the same way, the
 * words for a trigger, which the `triggers` command and a page say the same
 * way, and what to do when the gateway doesn't know a home's token, which the agent and
 * a command in its shell both say. How a turn's final text reads is here too, so
 * that a client finds the reply the agent posted from it: the words left once
 * reasoning a model's server left in it is taken out, and whether they are a
 * reply or `END`. It also has the parts of a home's files that
 * the agent and the `shrimpy` command share and that open no file: the rule for an agent's name, how a model is
 * written, what wakes the agent in a room, how a trigger's schedule and a delay
 * are written, and the front matter a home's Markdown files start with. And it
 * makes an agent's sigil and picks its pigment from the random numbers it is
 * handed, which `shrimpy agent init` does for a new home and a client does from
 * a member's ID for an agent whose home says nothing of them.
 * This door is safe for browsers; `node.ts` adds the parts that need Node.
 */
export { Agent, AgentV5, MAX_IMAGE_BYTES, MAX_PREVIEW_BYTES, MAX_TEXT_BYTES } from "./agent.ts";
export { type AgentEnv, agentNameProblem, checkAgentName, type HarnessSetting, modelChoiceIn, parseModelChoice, sameModel } from "./agent-config.ts";
export { AGENT_RUNTIME_DIR, type AgentEndpoint, endpointFile, HOME_AGENT } from "./endpoint.ts";
export { failureWords, signInDetail } from "./failures.ts";
export { type HarnessConfig, type HarnessKind, HARNESSES, harnessAgentName, isHarness, PERMISSIONS, type Permissions } from "./harness.ts";
export { partsWithoutLeakedReasoning, type Reading, readFinalText, withoutLeakedReasoning } from "./final-text.ts";
export { frontmatter, frontmatterBlock, NO_FRONTMATTER } from "./frontmatter.ts";
export {
  AGENT_HOME_VARIABLE,
  AGENT_SHELL_VARIABLE,
  hasJoined,
  type JoiningMembership,
  type Membership,
  membershipFile,
  type Removal,
  removedAdvice,
  removedAtStart,
  unknownTokenAdvice,
} from "./membership.ts";
export { AgentPresence } from "./presence.ts";
export { delayMs, delayText, describeSchedule, normalizeDelay, sameSchedule } from "./schedule.ts";
export { MAX_READ, MAX_REQUESTS, Session, SessionV4 } from "./session.ts";
export {
  inputTokens,
  type RequestContentBlock,
  type RequestMessage,
  type RequestModelSettings,
  type RequestOutcome,
  type RequestPage,
  type RequestRawEntry,
  type RequestSection,
  type RequestStreamOptions,
  type RequestSummary,
  type RequestTool,
  type RequestUsage,
  type SessionRequest,
} from "./request-shapes.ts";
export { HARNESS_SIGILS, lookFromId, makeSigil, parseSigil, pickPigment, type Pigment, PIGMENTS } from "./sigil.ts";
export {
  DEFAULT_WAKE_POLICY,
  defaultWake,
  HARNESS_WAKE_POLICY,
  isWakePolicy,
  WAKE_POLICIES,
  type WakePolicy,
  type WakeSettings,
} from "./wake.ts";
export {
  activityWords,
  effortWords,
  endingWords,
  HARNESS_DEFAULT,
  harnessModelWords,
  imageWords,
  lastWords,
  markerWords,
  modelWords,
  NO_TRIGGERS_ON_HARNESS,
  READS_ITS_CONFIG,
  noOpenWatch,
  noSessionYet,
  notRunWords,
  onceTriggerPrompt,
  placeLabel,
  placeWords,
  runningTriggerFields,
  threadName,
  toolStatusWords,
  type TriggerDefined,
  triggerFields,
  triggerHeading,
  triggerState,
  usageWords,
  YOUR_DM,
} from "./words.ts";
export {
  type AgentModel,
  type AnswerEnding,
  type Check,
  type DefaultModel,
  type Effort,
  EFFORTS,
  type Harness,
  isEffort,
  type HomeContext,
  type HomeEntry,
  type HomeFile,
  type HomeFound,
  type HomeIndex,
  type HomePicture,
  type ModelId,
  type Occurrence,
  type OnceTrigger,
  type ProcessOutput,
  type ProcessSummary,
  type QueuedInput,
  type Reloaded,
  type SessionActivity,
  type SessionImage,
  type SessionPicture,
  type SessionItem,
  type SessionPage,
  type SessionPlace,
  type SessionStatus,
  type SessionSummary,
  type Settlement,
  type Submitted,
  type ThreadPlace,
  type ToolStatus,
  type TriggerDetail,
  type TriggerSchedule,
  type TriggerSummary,
  type TurnFailure,
  type WatchSummary,
} from "./shapes.ts";
