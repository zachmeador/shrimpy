/**
 * What an input is, whichever source it comes from: a chat event, an
 * occurrence of a standing or one-shot trigger, a background `bash` process
 * event, or a settled watch on another agent. It holds their shapes, how each
 * reads to the model and how an input's turn can end, as data and words. It
 * must not know the engine, how an input is stored or run, or how its source
 * is told how the turn ended.
 */
export { endingOf, readFinalText } from "./ending.ts";
export {
  attached,
  attachedOf,
  type Attached,
  type Audience,
  type Backlog,
  type Breadcrumb,
  type Breadcrumbs,
  type ChatInput,
  type Ending,
  type Fired,
  type HeardEvent,
  hasReceipt,
  idOf,
  isChat,
  isOccurrence,
  isProcess,
  isUrgent,
  isWatch,
  MAX_BREADCRUMBS_PER_INPUT,
  type ModelChange,
  type Named,
  type Occurrence,
  type OccurrenceInput,
  type Outstanding,
  type PendingWatch,
  type Place,
  type ProcessEvent,
  type ProcessInput,
  requestIdOf,
  type Restart,
  type Missed,
  type Said,
  type Snapshot,
  threadOf,
  type TurnOutcome,
  type VersionChange,
  type Watch,
  type WatchInput,
  type WatchResult,
  type WatchSettled,
} from "./input.ts";
export { CAN_END_TURN, fitHeard, HEARD_BUDGET, HEARD_PICTURES, heardPrompt, type Picture, promptFor, type PromptPart, promptText, restartedPrompt, standing, unshownPicture, updatedPrompt, written } from "./prompt.ts";
export { type InputProvenance, inputProvenanceOf, type StoredInputOmission } from "./provenance.ts";
