import type { AgentEnv, Effort, HarnessConfig, HarnessKind } from "../../contracts/agent/index.ts";
import { asError } from "../../lib/errors/index.ts";
import { newId } from "../../lib/ids/index.ts";
import { createListeners, untilAborted, untilHeard } from "../../lib/listeners/index.ts";
import { pause } from "../../lib/retry/index.ts";
import { type Elsewhere, isChat, promptText, type TurnOutcome } from "../inputs/index.ts";
import { chatPause, type Delivery } from "../turns/index.ts";
import { type Driver, type Ended, endLeftover, type Seen } from "./driver.ts";
import type { HarnessStore, InputRow } from "./store.ts";
import type { ToolsServer } from "./tools.ts";
import * as words from "./words.ts";

/** Current external-harness configuration loaded from `agent.json`. */
export interface Settings {
  readonly harness: HarnessConfig;
  /** Fixed harness model ID, or undefined to use the harness default. */
  readonly model: string | undefined;
  /** Default reasoning effort for threads without an override, or undefined to use the harness default. */
  readonly effort: Effort | undefined;
  /** Variables added to the harness's environment. */
  readonly env: AgentEnv;
}

export interface RunnerOptions {
  name: string;
  store: HarnessStore;
  drivers: Readonly<Record<HarnessKind, Driver>>;
  tools: ToolsServer;
  delivery: Delivery;
  settings(): Settings;
  /** Environment passed to harness processes (inherits process env with `shrimpy` on PATH). */
  env: NodeJS.ProcessEnv;
  /** Extra directories accessible to the harness. `folders[0]` is also embedded in the supervisor command line to identify leftover processes after a crash. */
  folders: readonly [string, ...string[]];
  /** Fetch recent thread messages before `before` to seed a fresh harness session when the previous one was lost. Throws if unreadable. */
  catchUp(threadId: string, before: number | undefined, signal: AbortSignal): Promise<string>;
  onError(error: Error): void;
}

/**
 * Executes turns for an external-harness agent: serialized per thread and
 * concurrent across threads. Each turn batches all queued inputs for a thread
 * into one harness invocation; inputs arriving mid-turn queue for the next
 * turn. Outcomes are persisted until reported to their sources so restarts
 * deliver pending receipts and mark interrupted turns as failed. Each turn
 * reads the latest `agent.json` settings on start.
 */
export interface Runner {
  /** Start turns for all threads that have queued inputs and no active turn. */
  wake(): void;
  /** Map of threadId to channelId for currently running turns. */
  running(): ReadonlyMap<string, string>;
  /** Abort the active turn for `threadId` (if any) and cancel queued inputs. */
  stop(threadId: string): Promise<void>;
  /** Resolve once all active turns finish, or when `signal` aborts. */
  settle(signal: AbortSignal): Promise<void>;
  /** Resolve once all completed turn outcomes have been reported, or when `signal` aborts. */
  untilTold(signal: AbortSignal): Promise<void>;
  /** Abort all active turns, stop reporting outcomes, and shut down. */
  close(): Promise<void>;
  onChange(listener: () => void): () => void;
}

const STOPPED: TurnOutcome = { kind: "stopped" };

export async function createRunner(options: RunnerOptions): Promise<Runner> {
  const { store } = options;
  const turns = new Map<string, { channelId: string; controller: AbortController; done: Promise<void> }>();
  const changes = createListeners<undefined>((error) => options.onError(error));
  const closing = new AbortController();
  const telling = new Set<Promise<void>>();
  const lastTold = new Map<string, Promise<void>>();
  const report = (error: unknown): void => options.onError(asError(error));

  /** Deliver a turn outcome to its input source, serialized per thread so receipt ordering stays intact. */
  const tell = (row: InputRow, outcome: TurnOutcome): void => {
    const before = lastTold.get(row.threadId) ?? Promise.resolve();
    const told = (async () => {
      await before;
      for (let tries = 0; !closing.signal.aborted; tries += 1) {
        if ((await options.delivery.tell(row.input, outcome, closing.signal)) === "told") {
          store.told(row.id);
          return;
        }
        await pause(chatPause(tries), closing.signal);
      }
    })()
      .catch((error: unknown) => {
        if (!closing.signal.aborted) report(error);
      })
      .finally(() => {
        telling.delete(told);
        if (lastTold.get(row.threadId) === told) lastTold.delete(row.threadId);
      });
    telling.add(told);
    lastTold.set(row.threadId, told);
  };

  const elsewhere = (threadId: string): Elsewhere[] =>
    [...turns.keys()].filter((each) => each !== threadId).map((each) => ({ threadId: each, name: store.thread(each)?.place?.thread.name ?? null }));

  /**
   * Invoke the harness driver for a turn in `session` (or a new session). The
   * session ID is only persisted after the harness receives the prompt, so a
   * failure before that leaves the thread ready to retry catch-up on the next turn.
   */
  const ask = async (threadId: string, session: string | undefined, now: Settings, prompt: string, turnId: string, signal: AbortSignal, forReply: string[]): Promise<Ended> => {
    if (signal.aborted) return { kind: "stopped" };
    const thread = store.thread(threadId);
    const tools = options.tools.open({ threadId, channelId: thread?.channelId ?? "", turn: turnId, cwd: now.harness.cwd, forReply, signal });
    let made: string | undefined;
    const seen = (event: Seen): void => {
      if (event.kind === "process") store.setProcess(threadId, event.pid);
      else if (event.kind === "session") made = event.id;
      else if (event.kind === "prompted") {
        if (made !== undefined) store.setSession(threadId, { id: made, on: now.harness.kind });
        store.shown(turnId);
      }
      else if (event.kind === "usage") store.addUsage(threadId, event.usage);
      else store.putItem(threadId, `${turnId}:${event.key}`, event.item);
    };
    try {
      return await options.drivers[now.harness.kind].run(
        {
          session,
          prompt,
          cwd: now.harness.cwd,
          model: now.model,
          effort: thread?.effort ?? now.effort,
          permissions: now.harness.permissions,
          folders: options.folders,
          tools: { command: tools.command, args: tools.args },
          instructions: words.instructions(options.name, now.harness.cwd),
          env: { ...options.env, ...now.env },
        },
        seen,
        signal,
      );
    } finally {
      tools.close();
      store.setProcess(threadId, undefined);
    }
  };

  const runTurn = async (threadId: string, controller: AbortController): Promise<void> => {
    const turnId = newId("turn");
    const inputs = store.start(threadId, turnId);
    if (inputs.length === 0) return;
    const now = options.settings();
    const others = elsewhere(threadId);
    const prompt = inputs.map((row, index) => promptText(row.input, undefined, index === 0 ? others : undefined)).join("\n\n");
    store.putItem(threadId, `${turnId}:user`, { type: "user", at: Date.now(), text: prompt, images: [] });
    const forReply: string[] = [];
    let ended: Ended;
    try {
      const session = store.thread(threadId)?.session;
      ended = session !== undefined && session.on !== now.harness.kind ? { kind: "gone" } : await ask(threadId, session?.id, now, prompt, turnId, controller.signal, forReply);
      if (ended.kind === "gone") {
        store.putItem(threadId, `${turnId}:reset`, { type: "marker", at: Date.now(), marker: "reset" });
        const first = Math.min(...inputs.flatMap(({ input }) => (isChat(input) ? [input.event.seq, ...input.earlier.map((event) => event.seq)] : [])));
        const earlier = await options.catchUp(threadId, Number.isFinite(first) ? first : undefined, controller.signal);
        const caughtUp = earlier === "" ? prompt : `${words.CATCH_UP}\n\n${earlier}\n\n${prompt}`;
        store.putItem(threadId, `${turnId}:caught-up`, { type: "user", at: Date.now(), text: caughtUp, images: [] });
        ended = await ask(threadId, undefined, now, caughtUp, turnId, controller.signal, forReply);
        if (ended.kind === "gone") ended = { kind: "failed", reason: words.STOPPED_MIDWAY };
      }
    } catch (error) {
      ended = controller.signal.aborted ? { kind: "stopped" } : { kind: "failed", reason: asError(error).message };
    }
    if (ended.kind === "stopped" && closing.signal.aborted) ended = { kind: "failed", reason: words.STOPPED_MIDWAY };
    const outcome: TurnOutcome =
      ended.kind === "answered"
        ? { kind: "answered", answer: turnId, text: ended.text, ...(forReply.length === 0 ? {} : { attachments: forReply }) }
        : ended.kind === "failed"
          ? { kind: "failed", reason: ended.reason }
          : STOPPED;
    if (outcome.kind === "failed") store.setFailure(threadId, { reason: "other", detail: outcome.reason });
    if (outcome.kind !== "answered") keepUnseen(store.inputs().filter((row) => row.turn === turnId));
    store.ended(turnId, outcome);
    for (const row of inputs) tell(row, outcome);
  };

  /** Preserve inputs from a turn that failed before the harness saw the prompt so they are included in the next turn. */
  const keepUnseen = (rows: readonly InputRow[]): void => {
    const [first] = rows;
    if (first !== undefined && !first.shown) store.keep(first.threadId, rows.map(({ input }) => input));
  };

  const begin = (threadId: string): void => {
    if (turns.has(threadId) || closing.signal.aborted) return;
    const channelId = store.thread(threadId)?.channelId;
    if (channelId === undefined || store.waiting(threadId).length === 0) return;
    const controller = new AbortController();
    const done = (async () => {
      try {
        while (!controller.signal.aborted && !closing.signal.aborted && store.waiting(threadId).length > 0) await runTurn(threadId, controller);
      } catch (error) {
        report(error);
      } finally {
        turns.delete(threadId);
        changes.notify(undefined);
        if (controller.signal.aborted) begin(threadId);
      }
    })();
    turns.set(threadId, { channelId, controller, done });
    changes.notify(undefined);
  };

  for (const { threadId, pid } of store.threads()) {
    if (pid === undefined) continue;
    await endLeftover(pid, options.folders[0]);
    store.setProcess(threadId, undefined);
  }
  const interrupted = new Map<string, InputRow[]>();
  for (const row of store.interrupted()) if (row.turn !== undefined) interrupted.set(row.turn, [...(interrupted.get(row.turn) ?? []), row]);
  for (const [turn, rows] of interrupted) {
    keepUnseen(rows);
    store.ended(turn, { kind: "failed", reason: words.STOPPED_MIDWAY });
  }
  for (const row of store.telling()) if (row.outcome !== undefined) tell(row, row.outcome);

  return {
    wake() {
      for (const { threadId } of store.threads()) begin(threadId);
    },

    running: () => new Map([...turns].map(([threadId, turn]) => [threadId, turn.channelId])),

    async stop(threadId) {
      for (const row of store.takeBack(threadId)) tell(row, { kind: "skipped" });
      const turn = turns.get(threadId);
      if (turn === undefined) return;
      turn.controller.abort();
      await turn.done;
    },

    async settle(signal) {
      await Promise.race([Promise.all([...turns.values()].map((turn) => turn.done)), untilAborted(signal)]);
    },

    async untilTold(signal) {
      const owing = (): boolean => store.telling().length > 0;
      while (owing() && !signal.aborted) {
        await untilHeard((heard) => store.onChange(() => heard(undefined)), signal).catch(() => undefined);
      }
    },

    async close() {
      closing.abort();
      for (const turn of turns.values()) turn.controller.abort();
      await Promise.all([...turns.values()].map((turn) => turn.done));
      await Promise.allSettled([...telling]);
    },

    onChange: (listener) => changes.add(listener),
  };
}
