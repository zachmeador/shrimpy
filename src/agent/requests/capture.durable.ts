import type { Context } from "@earendil-works/chord/context";
import type { JsonValue } from "@earendil-works/chord/json";
import type { Message } from "@earendil-works/pi-ai";
import {
  AgentDoc,
  defineExtension,
  type Extension,
  type GenerationCheckpoint,
  GenerationTask,
  type Harness,
  hook,
  type HookApi,
  type ModelRef,
  type TaskId,
  type TaskRecord,
} from "@earendil-works/pi-durable";
import {
  copyOf,
  MAX_CAPTURED_REQUESTS,
  RequestDetailDoc,
  RequestsIndexDoc,
  type StoredRequestDetail,
  type StoredRequestSummary,
} from "../records/durable.ts";
import { type HomeModel, isOwnModel } from "../sessions/durable.ts";
import { diffHookMessages } from "./messages.durable.ts";

export interface CaptureOptions {
  readonly homeModel: () => HomeModel;
}

/**
 * Extension that captures per-request metadata via `GenerationTask`'s
 * `beforeRequest` hook.
 *
 * Install this extension LAST so `beforeRequest` sees the final `messages`
 * after every other `beforeRequest` hook (such as `compactionNoteHook`) has
 * run. Because Pi's `HookApi` only exposes reads and task memos (which clear
 * once a task finishes), capture commits through the closed-over `harness`.
 * Capture is intentionally best-effort: Pi catches non-abort hook errors,
 * surfaces them via `onReport`, and still sends the provider request so a
 * diagnostic bug never blocks an agent from answering.
 */
export function createRequestExtension(harness: Harness, options: CaptureOptions): Extension {
  const captureHook = hook(GenerationTask, {
    async beforeRequest({ messages }, api, ctx) {
      await captureBeforeRequest(harness, options, messages, api, ctx);
      return undefined;
    },
  });
  return defineExtension({ name: "requests", hooks: [captureHook] });
}

async function captureBeforeRequest(
  harness: Harness,
  options: CaptureOptions,
  messages: readonly Message[],
  api: HookApi,
  ctx: Context,
): Promise<void> {
  const task = await harness.getTask(api.taskId, ctx);
  if (task === undefined || task.state.status !== "running") return;
  const checkpoint = task.state.checkpoint as GenerationCheckpoint;
  if (checkpoint.phase !== "request") return;

  const { attempt, compacted, model: ref, thinkingLevel, streamOptions, cutoff } = checkpoint;
  const conversation = await harness.conversation(api.conversationId, ctx);
  if (conversation === undefined) return;

  const [view, agent, agentDoc] = await Promise.all([
    conversation.context(ctx, { at: cutoff }),
    conversation.agent(ctx),
    api.snapshot(AgentDoc, api.conversationId, ctx),
  ]);

  const resolved = api.models.getModel(ref.provider, ref.modelId);
  const contextWindow = resolved !== undefined && resolved.contextWindow > 0 ? resolved.contextWindow : null;
  const maxTokens = resolved !== undefined && resolved.maxTokens > 0 ? resolved.maxTokens : null;

  const hookDeltas = diffHookMessages(view.messages, messages);
  const modelSource = resolveModelSource(agentDoc?.model, options.homeModel());

  const id = requestIdKey(api.taskId, attempt);
  const now = Date.now();
  const detail: StoredRequestDetail = {
    id,
    taskId: Number(api.taskId),
    attempt,
    at: now,
    cutoff: Number(cutoff),
    compacted: compacted !== undefined,
    model: {
      provider: ref.provider,
      id: ref.modelId,
      api: resolved?.api ?? null,
      name: resolved?.name ?? null,
      contextWindow,
      maxTokens,
    },
    modelSource,
    thinkingLevel,
    maxTurns: agent.maxTurns ?? null,
    streamOptions: {
      transport: streamOptions.transport ?? null,
      timeoutMs: streamOptions.timeoutMs ?? null,
      cacheRetention: streamOptions.cacheRetention ?? null,
      maxRetries: streamOptions.maxRetries ?? null,
      deferred: streamOptions.deferred !== undefined && streamOptions.deferred !== false,
    },
    ...(hookDeltas === undefined ? {} : { hookDeltas }),
  };

  const summary: StoredRequestSummary = {
    id,
    taskId: detail.taskId,
    attempt,
    at: now,
    cutoff: detail.cutoff,
    compacted: detail.compacted,
    model: { provider: ref.provider, id: ref.modelId },
    thinkingLevel,
  };

  await harness.commit(async (tx) => {
    const stored = await tx.doc(RequestDetailDoc, api.conversationId, id, copyOf(detail));
    Object.assign(stored, copyOf(detail));
    if (detail.hookDeltas === undefined) delete stored.hookDeltas;

    const indexDoc = await tx.doc(RequestsIndexDoc, api.conversationId);
    const existing = indexDoc.items.findIndex((item) => item.id === id);
    if (existing === -1) indexDoc.items.push(summary);
    else indexDoc.items[existing] = summary;

    if (indexDoc.items.length > MAX_CAPTURED_REQUESTS) {
      const evicted = indexDoc.items.splice(0, indexDoc.items.length - MAX_CAPTURED_REQUESTS);
      for (const old of evicted) {
        if (old.id !== id) await tx.retireDoc(RequestDetailDoc, api.conversationId, old.id);
      }
    }
  }, ctx);
}

function resolveModelSource(
  agentModel: ModelRef | undefined,
  home: HomeModel,
): "session" | "home" | "folder" | "unknown" {
  if (isOwnModel(agentModel, home.model)) return "session";
  return home.fromHome ? "home" : "folder";
}

export const requestIdKey = (taskId: TaskId | number, attempt: number): string => `${String(Number(taskId))}:${String(attempt)}`;

export function attemptInFlight(task: TaskRecord<JsonValue, JsonValue, unknown> | undefined): number | undefined {
  if (task === undefined || task.state.status === "completing" || task.state.status === "terminal") return undefined;
  const checkpoint = task.state.checkpoint as GenerationCheckpoint;
  return checkpoint.phase === "request" || checkpoint.phase === "poll" ? checkpoint.attempt : undefined;
}
