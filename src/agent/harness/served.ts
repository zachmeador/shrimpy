import {
  type DefaultModel,
  type Effort,
  effortWords,
  HARNESS_DEFAULT,
  type ModelId,
  NO_TRIGGERS_ON_HARNESS,
  noOpenWatch,
  noSessionYet,
  type QueuedInput,
  type SessionStatus,
  type SessionSummary,
  type WatchSummary,
} from "../../contracts/agent/index.ts";
import { follow } from "../../lib/follow/index.ts";
import { refuse } from "../../lib/refusal/index.ts";
import type { Admissions } from "../chat/index.ts";
import { placeShown, promptText, queuedSource, queuedText, settledInput, watchSummary } from "../inputs/index.ts";
import type { Working } from "../turns/index.ts";
import type { Runner, Settings } from "./runner.ts";
import type { HarnessStore } from "./store.ts";
import * as words from "./words.ts";

/** Maximum number of recent session items streamed live to clients. */
const WINDOW = 60;

/** Subscription callback covering store, runner, and config changes. */
type Changes = (changed: () => void) => () => void;

/**
 * `Admissions` and `Working` implementation for external-harness agents:
 * persists incoming chat events and wakes the runner, queues mid-turn messages
 * for the next turn, and handles `/model` and `/effort` commands.
 */
export function harnessAdmissions(store: HarnessStore, runner: Runner, settings: () => Settings, onSettings: Changes): Admissions & Working {
  const modelWords = (): string => settings().model ?? HARNESS_DEFAULT;
  const effortOf = (threadId: string): string => effortWords(store.thread(threadId)?.effort ?? null, settings().effort ?? null, true);
  return {
    cursor: async () => store.feed().cursor,
    async readingStore(chatStore) {
      const feed = store.feed();
      const lost = feed.cursor !== undefined && feed.store !== undefined && feed.store !== chatStore;
      if (lost || feed.store !== chatStore) store.setFeed(lost ? 0 : (feed.cursor ?? 0), chatStore);
      return lost;
    },
    setCursor: async (seq) => store.setFeed(seq),
    async admit(draft, position = draft.event.seq) {
      store.admit(draft, position);
      runner.wake();
    },
    isBusy: async () => false,
    hear: async () => false,
    heardSeqs: async () => [],
    watches: async () => store.watches(),
    async settleWatch(id, result, at, position) {
      const open = store.watches();
      const watch = open.find((each) => each.id === id);
      if (watch === undefined) return store.setFeed(position);
      store.settle(id, { ...settledInput(watch, result, at, open), missed: [] }, position);
      runner.wake();
    },
    looked: async (threadId) => store.thread(threadId)?.looked,
    stopWork: (threadId) => runner.stop(threadId),
    modelOf: () => refuse(words.MODEL_FIXED),
    useModel: () => refuse(words.MODEL_FIXED),
    fixedModel: modelWords,
    effortOf: async (threadId) => effortOf(threadId),
    async useEffort(thread, effort) {
      const before = effortOf(thread.threadId);
      store.setEffort(thread, effort ?? undefined);
      return { before, now: effortOf(thread.threadId) };
    },

    threads: async () => new Map(store.inputs().map((row) => [row.threadId, store.thread(row.threadId)?.channelId ?? ""])),
    running: async () => runner.running(),
    onChange(listener) {
      const stops = [store.onChange(() => listener()), runner.onChange(listener), onSettings(listener)];
      return () => {
        for (const stop of stops) stop();
      };
    },
    untilTold: (signal) => runner.untilTold(signal),
  };
}

/** Build the client-facing `ServedParts` adapters for an external-harness agent (sessions and watches from `HarnessStore`; refusals for Pi-only features). */
export function harnessServed(store: HarnessStore, runner: Runner, settings: () => Settings, onSettings: Changes) {
  const changes: Changes = (changed) => {
    const stops = [store.onChange(() => changed()), runner.onChange(changed), onSettings(changed)];
    return () => {
      for (const stop of stops) stop();
    };
  };
  const modelOf = (): ModelId | null => {
    const { harness, model } = settings();
    return model === undefined ? null : { provider: harness.kind, id: model };
  };
  const summaries = (): SessionSummary[] => {
    const running = runner.running();
    return store.threads().map((thread) => ({ threadId: thread.threadId, channelId: thread.channelId, place: placeShown(thread.place), working: running.has(thread.threadId) }));
  };
  const statusOf = (threadId: string): SessionStatus | null => {
    const thread = store.thread(threadId);
    if (thread === undefined) return null;
    const last = store.items(threadId, undefined, 1).items.at(-1);
    const activity: SessionStatus["activity"] = !runner.running().has(threadId)
      ? { kind: "idle" }
      : last?.type === "assistant" && last.streaming
        ? { kind: "answering" }
        : last?.type === "tool" && last.status === "running"
          ? { kind: "tool", name: last.name }
          : { kind: "working" };
    const queued: QueuedInput[] = store.waiting(threadId).map(({ input }) => ({ when: "next_turn", text: queuedText(input, promptText(input)), source: queuedSource(input) }));
    return { activity, queued, model: modelOf(), ownModel: false, usage: thread.usage, failure: thread.failure };
  };
  const nothing = follow<never[]>({ read: () => [], watch: () => () => undefined });

  return {
    sessions: {
      listed: follow({ read: summaries, watch: changes }),
      shown: (address: string) => ({
        from: [
          follow({
            read: () => ({ made: store.thread(address) !== undefined, window: store.items(address, undefined, WINDOW), status: statusOf(address) }),
            watch: changes,
          }),
        ],
        to: ([shown]: readonly [{ made: boolean; window: ReturnType<HarnessStore["items"]>; status: SessionStatus | null }]) => shown,
      }),
      effortOf: (address: string) => follow({ read: (): Effort | null => store.thread(address)?.effort ?? null, watch: changes }),
      async read(address: string, before: number, limit: number) {
        if (store.thread(address) === undefined) refuse(noSessionYet(address));
        return store.items(address, before, limit);
      },
      image: () => refuse(words.NO_IMAGES),
      steer: () => refuse(words.NO_STEER),
      wait: () => refuse(words.NO_STEER),
      stop: (address: string) => runner.stop(address),
      models: async () => [],
      defaultModel: follow({
        read: (): DefaultModel | null => {
          const model = modelOf();
          return model === null ? null : { ...model, fromHome: true };
        },
        watch: onSettings,
      }),
      defaultEffort: follow({ read: (): Effort | null => settings().effort ?? null, watch: onSettings }),
    },
    requests: { list: () => refuse(words.NO_REQUESTS), inspect: () => refuse(words.NO_REQUESTS) },
    triggers: {
      listed: nothing,
      onceListed: nothing,
      show: () => refuse(NO_TRIGGERS_ON_HARNESS),
      fire: () => refuse(NO_TRIGGERS_ON_HARNESS),
      cancelOnce: () => refuse(NO_TRIGGERS_ON_HARNESS),
    },
    processes: { listed: nothing, output: () => refuse(words.NO_PROCESSES), kill: () => refuse(words.NO_PROCESSES) },
    watches: {
      listed: follow({ read: (): WatchSummary[] => store.watches().map(watchSummary), watch: changes }),
      async cancel(id: string) {
        if (!store.dropWatch(id)) refuse(noOpenWatch(id));
      },
    },
    home: {
      folder: () => refuse(words.NO_HOME),
      context: () => refuse(words.NO_HOME),
      file: () => refuse(words.NO_HOME),
      files: () => refuse(words.NO_HOME),
      find: () => refuse(words.NO_HOME),
      thumbnail: () => refuse(words.NO_HOME),
    },
  };
}
