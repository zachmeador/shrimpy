import type { JsonValue } from "@earendil-works/chord/json";
import { defineDoc, defineDocFamily } from "@earendil-works/pi-durable";
import type { RequestStreamOptions } from "../../contracts/agent/index.ts";

/** Maximum number of captured request records kept per session. Older turns still reconstruct from Pi's log. */
export const MAX_CAPTURED_REQUESTS = 100;

/**
 * Exact delta applied by `beforeRequest` hooks on top of `conversation.context({ at: cutoff }).messages`.
 * Uses sparse per-index replacements when message count is unchanged (0 bytes when no hook changed anything,
 * 1 message when `compactionNoteHook` appends its reminder) and falls back to a full list if a hook
 * inserts, removes, or reorders messages.
 */
export type StoredHookDelta =
  | { kind: "replace"; entries: { index: number; message: JsonValue }[] }
  | { kind: "full"; messages: JsonValue[] };

/** Lightweight summary kept in `RequestsIndexDoc` for listing and pagination. */
export type StoredRequestSummary = {
  id: string;
  taskId: number;
  attempt: number;
  at: number;
  cutoff: number;
  compacted: boolean;
  model: { provider: string; id: string };
  thinkingLevel: string;
};

/** Per-conversation index of captured model requests, oldest first, capped at `MAX_CAPTURED_REQUESTS`. */
export const RequestsIndexDoc = defineDoc<{ items: StoredRequestSummary[] }>({
  kind: "shrimpy.requests",
  version: 2,
  scope: "conversation",
  history: "latest",
  fork: "current",
  initial: () => ({ items: [] }),
  // Storage that 3.0.0 made still has these at version 1 after 3.1.0 ran on it, since a document is migrated only when it is read and saved only when it changes.
  migrate(value, fromVersion) {
    if (fromVersion === 1) {
      const raw = (value as { items?: Record<string, unknown>[] }).items ?? [];
      const items: StoredRequestSummary[] = raw.map((item) => {
        const model = item.model as { provider: string; id: string };
        return {
          id: item.id as string,
          taskId: item.taskId as number,
          attempt: item.attempt as number,
          at: item.at as number,
          cutoff: item.cutoff as number,
          compacted: item.compacted as boolean,
          model: { provider: model.provider, id: model.id },
          thinkingLevel: item.thinkingLevel as string,
        };
      });
      return { items };
    }
    throw new Error(`Unsupported shrimpy.requests migration from version ${String(fromVersion)}`);
  },
  checkpointWhen: () => false,
});

/** Small per-request metadata delta paired with `conversation.context({ at: cutoff })` on read. */
export type StoredRequestDetail = {
  id: string;
  taskId: number;
  attempt: number;
  at: number;
  cutoff: number;
  compacted: boolean;
  model: {
    provider: string;
    id: string;
    api: string | null;
    name: string | null;
    contextWindow: number | null;
    maxTokens: number | null;
  };
  modelSource: "session" | "home" | "folder" | "unknown";
  thinkingLevel: string;
  maxTurns: number | null;
  streamOptions: RequestStreamOptions;
  hookDeltas?: StoredHookDelta;
};

/** Per-request captured metadata record, keyed by `<taskId>:<attempt>`. */
export const RequestDetailDoc = defineDocFamily<StoredRequestDetail, StoredRequestDetail>({
  kind: "shrimpy.request",
  version: 2,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  family: true,
  initial: (seed) => seed,
  // Version 1 is still in storage that 3.0.0 made, as in RequestsIndexDoc.
  migrate(value, fromVersion) {
    if (fromVersion === 1) {
      const raw = value as Record<string, unknown>;
      const model = raw.model as StoredRequestDetail["model"];
      const hookDeltas = raw.hookDeltas as StoredHookDelta | undefined;
      return {
        id: raw.id as string,
        taskId: raw.taskId as number,
        attempt: raw.attempt as number,
        at: raw.at as number,
        cutoff: raw.cutoff as number,
        compacted: raw.compacted as boolean,
        model: {
          provider: model.provider,
          id: model.id,
          api: model.api,
          name: model.name,
          contextWindow: model.contextWindow,
          maxTokens: model.maxTokens,
        },
        modelSource: raw.modelSource as StoredRequestDetail["modelSource"],
        thinkingLevel: raw.thinkingLevel as string,
        maxTurns: raw.maxTurns as number | null,
        streamOptions: raw.streamOptions as RequestStreamOptions,
        ...(hookDeltas === undefined ? {} : { hookDeltas }),
      };
    }
    throw new Error(`Unsupported shrimpy.request migration from version ${String(fromVersion)}`);
  },
  checkpointWhen: () => false,
});
