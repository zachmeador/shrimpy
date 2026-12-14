import type { Context } from "@earendil-works/chord/context";
import type { JsonValue } from "@earendil-works/chord/json";
import {
  type ConversationId,
  defineTask,
  GenerationTask,
  type Harness,
  hook,
  hookTask,
  LiveDoc,
  type LiveRun,
  type SubmissionRecord,
  type TaskId,
  type TaskRecord,
  ToolTask,
} from "@earendil-works/pi-durable";
import { type Outstanding, requestIdOf, type Restart, restartedPrompt, updatedPrompt, type VersionChange } from "../inputs/index.ts";
import { ABORTED } from "../host/durable.ts";
import { RestartedEntry, UpdatedEntry } from "../transcript/durable.ts";

const NOTE_TASK = "shrimpy.turn-note";

type Note = { key: string; at: number; change: VersionChange | null };

type Kept = TaskRecord<JsonValue, JsonValue, JsonValue>;

const RUN_KINDS = new Set([GenerationTask.definition.name, ToolTask.definition.name]);

const runOf = (run: LiveRun): string => String(run.first ?? run.taskId);

const versionOf = (record: Kept): string | undefined =>
  "checkpoint" in record.state ? (record.state.checkpoint as { version?: string }).version : undefined;

export function restartNotes(version: string, waitTask: string) {
  const startup = crypto.randomUUID();
  const marks = new Map<TaskId, Restart>();
  const notes = new Map<ConversationId, { run: string; note: Note }>();

  const task = defineTask<Note, { phase: "tell" }, null>({
    name: NOTE_TASK,
    version: 1,
    initial: () => ({ phase: "tell" }),
    phases: {
      tell: async (told, runtime, context) => {
        const session = await runtime.conversation(runtime.conversationId, context);
        await runtime.commit(async (tx) => {
          if (session !== undefined) await session.admit(tx, { type: "write", requestId: told.input.key, entry: noteEntry(told.input) });
          return { status: "terminal", outcome: { status: "completed", result: null } };
        }, context);
      },
    },
    abort: (_told, runtime, context) => runtime.commit(() => ABORTED, context),
  });

  const afterTools = hook(GenerationTask, {
    async afterTools(_answer, _results, api, context) {
      const found = notes.get(api.conversationId);
      if (found === undefined) return undefined;
      notes.delete(api.conversationId);
      const run = (await api.snapshot(LiveDoc, api.conversationId, context))?.run;
      return run !== undefined && runOf(run) === found.run ? { tasks: [hookTask(task, found.note)] } : undefined;
    },
  });

  async function find(harness: Harness, context: Context): Promise<void> {
    const { scheduling, tasks, submissions } = await harness.inspect(context);
    if (scheduling !== "paused") throw new Error("Turns a restart cut short are found before any task runs again.");
    const records = tasks.map(({ record }) => record);
    const at = Date.now();
    for (const conversationId of new Set(records.filter((record) => record.kind === waitTask).map((record) => record.conversationId))) {
      const live = await harness.snapshot(LiveDoc, conversationId, context);
      const run = live?.run;
      if (run === undefined || run.inputs.length === 0) continue;
      const ours = records.filter((record) => record.conversationId === conversationId);
      const waits = ours.filter((record) => record.kind === waitTask && inRun(record, run, submissions));
      const crashed = ours.some((record) => RUN_KINDS.has(record.kind) && (record.restarts ?? 0) > 0);
      const was = waits.map(versionOf).find((said) => said !== undefined && said !== version);
      const restart: Restart | undefined = crashed ? { kind: "crash" } : was !== undefined ? { kind: "update", version } : undefined;
      if (restart === undefined || waits.length === 0) continue;
      for (const record of waits) marks.set(record.id, restart);
      if ((live?.tools ?? []).length === 0) continue;
      const change = restart.kind === "update" && was !== undefined ? { was, now: version } : null;
      notes.set(conversationId, { run: runOf(run), note: { key: `${restart.kind}:${startup}:${runOf(run)}`, at, change } });
    }
  }

  return { task, hook: afterTools, find, markOf: (taskId: TaskId): Restart | undefined => marks.get(taskId) };
}

function inRun(record: Kept, run: LiveRun, submissions: readonly SubmissionRecord[]): boolean {
  const requestId = requestIdOf(record.input as Outstanding);
  const submission = submissions.find((found) => found.conversationId === record.conversationId && found.requestId === requestId);
  return submission !== undefined && run.inputs.includes(submission.id);
}

function noteEntry({ at, change }: Note) {
  const model = [{ role: "user" as const, content: change === null ? restartedPrompt(at) : updatedPrompt(change, at), timestamp: at }];
  return change === null ? { kind: RestartedEntry.kind, model } : { kind: UpdatedEntry.kind, model, data: change };
}
