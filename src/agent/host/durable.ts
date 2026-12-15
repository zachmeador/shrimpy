/**
 * The owner of a home: takes the home's lock, then opens its storage and
 * engine, copying storage an older release wrote aside first and refusing
 * storage a newer release wrote, or one too old to migrate, and
 * builds the model runtime from the home's files and the folder's. It tells
 * whoever asks after a commit they care about, reads the engine's
 * tasks of a kind, has what a task ends with when it is done
 * or aborted, and ends one that failed, for the modules that keep tasks there,
 * fits a picture from the home to what a model takes or to a thumbnail,
 * and says what a tool answers and what names a request a tool call makes.
 * It also signs the folder in to a model provider, through Pi's own flows under
 * Shrimpy's name, with whoever runs it asked through a dialogue. Nothing else in Shrimpy opens a
 * home's storage. It must not know about clients, chat or how the agent is
 * reached, or what a person's terminal looks like.
 */
export { onCommits } from "./commits.durable.ts";
export { type Host, HOST_SETTINGS, type HostOptions, openHost } from "./host.durable.ts";
export type { Shell } from "./launcher.ts";
export type { Pictures } from "./pictures.durable.ts";
export { buildModels, type ModelReload, type ModelRuntimeOptions, ModelSetupError, agentStart, usableModels } from "./models.durable.ts";
export {
  type Dialogue,
  type Notice,
  openSignIns,
  type ProviderToSignIn,
  type Question,
  type SignedIn,
  type SignIns,
  type SignInWay,
  type WayToSignIn,
} from "./sign-in.ts";
export { signInFailure, signInFix, type SignInOf, type SignInPlace } from "./sign-in-failure.ts";
export { AGENT_STORAGE, checkStorageVersion, type StorageVersion } from "./storage.ts";
export { ABORTED, COMPLETED, failTask, type TaskScanner, tasksOfKind } from "./tasks.durable.ts";
export { answer, cutsOutput, failure, FULL_OUTPUT, toolRequestId } from "./tools.durable.ts";
